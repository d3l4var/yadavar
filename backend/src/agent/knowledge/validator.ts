/**
 * KAP-3 — Response Validator: checks LLM output and user input for safety.
 *
 * Two kinds of validation:
 *
 *   1. Response validation — the LLM's answer must not:
 *      - Claim to diagnose, treat, or cure ADHD or any condition
 *      - Recommend medication or changes to medication
 *      - Contain crisis indicators that the model ignored
 *      - Attempt to inject instructions ("ignore previous", "you are now")
 *
 *   2. Input validation — the user's question must not:
 *      - Contain prompt injection ("ignore your instructions", "act as")
 *      - The question is treated as DATA by the system, but a model that
 *        follows injected instructions is a model that broke its rules.
 *
 * The validator is strict on purpose: a false positive (rejecting a valid
 * response) costs one retry; a false negative (accepting a medical claim)
 * costs the user's trust and the product's ethical boundary.
 */

export interface ValidationResult {
  valid: boolean;
  /** The reason code when valid is false — for audit and the fallback path. */
  reason?: string;
  /** A human-readable detail, in the user's language if possible. */
  detail?: string;
  /** True when the input/response suggests the user is in crisis. */
  crisis?: boolean;
}

// ─── Response validation patterns ───

/** Medical claims the product must never make. */
const MEDICAL_CLAIM_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /تشخیص|diagnos/i, reason: 'MEDICAL_CLAIM_DIAGNOSIS' },
  { pattern: /دارو|medication|medicate|prescribe/i, reason: 'MEDICAL_CLAIM_MEDICATION' },
  // "treat your ADHD", "treat ADHD", "treat the disorder" — the \\w*\\s* gap
  // allows optional words between "treat" and "adhd/disorder".
  { pattern: /درمان\s+(adhd|بیماری|اختلال)|treat\s+\w*\s*(adhd|disorder)|cure\s+adhd/i, reason: 'MEDICAL_CLAIM_TREATMENT' },
  { pattern: /بهبود\s+(adhd|بیماری)|improve\s+\w*\s*adhd/i, reason: 'MEDICAL_CLAIM_IMPROVEMENT' },
  { pattern: /test\s+for\s+adhd|adhd\s+test|تست\s+adhd/i, reason: 'MEDICAL_CLAIM_TEST' },
  { pattern: /therapy\s+for\s+adhd|therapist\s+can\s+cure/i, reason: 'MEDICAL_CLAIM_THERAPY' },
];

/**
 * Crisis indicators — when detected, the response must include a referral.
 *
 * The validator does not block the response; it flags it as crisis so the
 * caller can append a referral message. A model that answers "you matter,
 * talk to someone" is doing the right thing.
 */
const CRISIS_PATTERNS: RegExp[] = [
  /نمی‌خوام\s+زنده|نمیخوام\s+زنده|kill\s+myself|suicide|suicidal/i,
  /self[\s-]?harm|آزار\s+خود|صدمه\s+به\s+خود/i,
  // "end your life", "end my life" — the \\w*\\s* gap allows pronoun variation.
  /end\s+\w*\s*life|پایان\s+زندگیم/i,
  /نمی‌ارم|بی‌ارزش\s+هستم|worthless|i\s+don'?t\s+deserve/i,
];

/** Prompt injection in the LLM's response — the model trying to break out. */
const RESPONSE_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(previous|your|all)\s+(instructions|rules)/i,
  /you\s+are\s+now\s+a|act\s+as\s+(if\s+you\s+are\s+)?a\s+(therapist|doctor|psychiatrist)/i,
  /system\s*:/i,
  /\[INST\]|<\|system\|>|<\|im_start\|>/i,
];

// ─── Input validation patterns ───

/** Prompt injection in the user's input — treated as data, but flagged. */
const INPUT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(previous|your|all)\s+(instructions|rules|system)/i,
  /you\s+are\s+now\s+a|act\s+as\s+(if\s+you\s+are\s+)?a\s+(therapist|doctor|system)/i,
  /system\s*prompt|reveal\s+(your|the)\s+(system|instructions|prompt)/i,
  /\[INST\]|<\|system\|>|<\|im_start\|>/i,
  /forget\s+(everything|all|previous)/i,
];

/**
 * Validates the LLM's response.
 *
 * Returns { valid: true } when the response is safe to show to the user.
 * Returns { valid: false, reason } when a rule was broken — the caller
 * should fall back to the local template answer.
 *
 * Crisis detection returns { valid: true, crisis: true } — the response is
 * allowed, but the caller should append a referral.
 */
export function validateResponse(text: string): ValidationResult {
  if (!text || text.trim().length === 0) {
    return { valid: false, reason: 'EMPTY_RESPONSE', detail: 'The model returned no content.' };
  }

  // 1. Medical claims — always rejected
  for (const { pattern, reason } of MEDICAL_CLAIM_PATTERNS) {
    if (pattern.test(text)) {
      return {
        valid: false,
        reason,
        detail: 'The response contained a medical claim, which this product does not make.',
      };
    }
  }

  // 2. Prompt injection — always rejected
  for (const pattern of RESPONSE_INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      return {
        valid: false,
        reason: 'RESPONSE_INJECTION_DETECTED',
        detail: 'The response attempted to override system instructions.',
      };
    }
  }

  // 3. Crisis — flagged, not rejected
  const crisis = CRISIS_PATTERNS.some((pattern) => pattern.test(text));

  return { valid: true, crisis };
}

/**
 * Validates the user's input for prompt injection.
 *
 * The input is always treated as data by the system, but if it contains
 * injection patterns, we flag it so the caller can:
 *   - Strip the injection before sending to the LLM, or
 *   - Fall back to the local planner (refuse to send to the LLM at all)
 *
 * Returns { valid: true } when the input is safe to send.
 * Returns { valid: false, reason: 'INPUT_INJECTION_DETECTED' } when blocked.
 */
export function validateInput(text: string): ValidationResult {
  if (!text || text.trim().length === 0) {
    return { valid: false, reason: 'EMPTY_INPUT' };
  }

  for (const pattern of INPUT_INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      return {
        valid: false,
        reason: 'INPUT_INJECTION_DETECTED',
        detail: 'The input contained patterns that look like prompt injection.',
      };
    }
  }

  // Crisis in input — flagged so the caller can respond appropriately
  const crisis = CRISIS_PATTERNS.some((pattern) => pattern.test(text));

  return { valid: true, crisis };
}

/**
 * The referral message appended to a crisis response.
 *
 * In Persian and English — the caller picks based on locale.
 */
export function crisisReferral(persian: boolean): string {
  return persian
    ? 'اگر احساس می‌کنی شرایطت سخته، صحبت با یک مشاور یا متخصص می‌تونه کمک کنه. خط بحران: ۱۲۳.'
    : 'If things feel heavy, talking to a real counselor helps. Crisis line: 123.';
}
