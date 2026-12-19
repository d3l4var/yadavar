/**
 * AX-1 — Plan Builder (ADR-A01 §2.1, §5.2)
 *
 * Pure functions that build the system and user prompts for the LLM plan
 * generation call. The prompt carries tool *names and shapes* only — never
 * user data (no task titles, no note content, no ids). This is the privacy
 * boundary of AX-1, stated in code (ADR-A01 §5.2).
 *
 * The builder does NOT call the LLM — it returns strings. The service wires
 * it to LlmGateService.generateResponse(), and falls back to a template if
 * the provider is off, times out, or returns invalid JSON (ADR-A01 §2.3).
 */
import type { PlanBody } from './plan-contract';

/** A tool as the builder sees it — the shape the registry already exposes. */
export interface ToolSummary {
  name: string;
  description: string;
  kind: 'read' | 'write';
  /** Zod JSON schema or a human-readable shape like {title:'string'}. */
  input_schema: unknown;
}

/** What the builder produces — the two halves of a chat completion. */
export interface PlanPrompt {
  system: string;
  user: string;
}

/**
 * The system prompt — the rules the model must follow.
 *
 * Three invariants the prompt enforces:
 *   1. return ONLY JSON: { steps: [...] } — no prose, no markdown.
 *   2. max 5 steps, each with a dotted tool name (matches ToolRegistry).
 *   3. input_shape carries TYPE names ('string', 'number'), never values.
 *
 * The locale controls the `why` field language; the system prompt itself
 * is English so the model parses it reliably regardless of the user's language.
 */
export function systemPrompt(persian: boolean): string {
  const whyLang = persian ? 'Persian (Farsi)' : 'English';
  return [
    'You are a planning assistant for an ADHD-focused task and calendar app.',
    'The user will describe what they want to do. You produce a PLAN: a list of steps,',
    'each calling one tool. You DO NOT execute anything — you only propose.',
    '',
    'Rules:',
    '1. Return ONLY a JSON object: { "steps": [ { "tool": "...", "input_shape": {...}, "input": {...}, "why": "...", "kind": "read"|"write" } ] }',
    '2. Maximum 5 steps. Minimum 1 step.',
    '3. tool must be a dotted lowercase name like "tasks.list" or "notes.create".',
    '4. input_shape maps parameter names to TYPE strings: { "title": "string", "duration": "number" }.',
    '   NEVER put actual values in input_shape — only the type the parameter expects.',
    '4b. input carries the concrete VALUES the user\'s request supplied for those parameters',
    '    (e.g. { "title": "خرید نان" }). Omit a parameter you cannot fill from the request —',
    '    never invent an id, a date or a title the user did not say.',
    '5. why is a single sentence in ' + whyLang + ' explaining what this step does.',
    '6. kind is "read" for tools that only fetch data, "write" for tools that create/update/delete.',
    '7. needs_data is true if this step will read or modify the user\'s own data.',
    '',
    'Privacy: you receive only tool names and parameter shapes. You never see the user\'s',
    'tasks, notes, or calendar entries. Do not ask for them. Do not invent them.',
    '',
    'Output JSON only. No markdown, no explanation before or after.',
  ].join('\n');
}

/**
 * The user prompt — the question plus the tool catalogue.
 *
 * The tool catalogue is a compact JSON list: name, kind, description, and the
 * input schema (which is already a Zod schema or a shape object). The model
 * picks from this list; it does not see the handlers or the user's data.
 */
export function userPrompt(message: string, tools: ToolSummary[]): string {
  const catalogue = tools.map((t) => ({
    name: t.name,
    kind: t.kind,
    description: t.description.slice(0, 120),
    input: t.input_schema,
  }));

  return [
    'User request:',
    message,
    '',
    'Available tools (pick from these):',
    JSON.stringify(catalogue, null, 2),
    '',
    'Produce a plan as JSON. Remember: input_shape has TYPE strings; input has the VALUES from the request.',
  ].join('\n');
}

/**
 * Build the full prompt from the user's message and the available tools.
 */
export function buildPlanPrompt(message: string, tools: ToolSummary[], persian: boolean): PlanPrompt {
  return {
    system: systemPrompt(persian),
    user: userPrompt(message, tools),
  };
}

/**
 * The template fallback — what the service returns when the provider is
 * off, times out, or returns invalid JSON (ADR-A01 §2.3).
 *
 * This is NOT a real plan: it tells the user the assistant could not plan
 * automatically, and suggests they break the task into smaller steps. The
 * service returns this as a plan with zero steps and status PENDING is
 * NOT set — the caller returns a template response instead.
 */
export function templateFallbackAnswer(persian: boolean): string {
  if (persian) {
    return 'نتونستم به‌طور خودکار یک برنامه بسازم. می‌تونی درخواستت به بخش‌های کوچک‌تر تقسیم کنی — مثلاً اول بپرس «وظیفه‌های فردا رو نشون بده»، بعد برای هرکدوم جداگانه بلاک بساز.';
  }
  return 'I could not generate a plan automatically. Try breaking your request into smaller steps — for example, first ask "show me tomorrow\'s tasks", then create a block for each one separately.';
}

/**
 * A short answer the service can return alongside the plan, describing
 * what the plan does in one or two sentences. Built from the plan body
 * so it never drifts from what was actually proposed.
 */
export function planSummary(plan: PlanBody, persian: boolean): string {
  const count = plan.steps.length;
  const reads = plan.steps.filter((s) => s.kind === 'read').length;
  const writes = count - reads;

  if (persian) {
    const parts: string[] = [`${count} مرحله`];
    if (reads) parts.push(`${reads} خواندن`);
    if (writes) parts.push(`${writes} نوشتن`);
    return `برنامه پیشنهادی: ${parts.join('، ')}. برای تأیید یا رد، کارت زیر را ببین.`;
  }
  const parts: string[] = [`${count} step${count > 1 ? 's' : ''}`];
  if (reads) parts.push(`${reads} read${reads > 1 ? 's' : ''}`);
  if (writes) parts.push(`${writes} write${writes > 1 ? 's' : ''}`);
  return `Proposed plan: ${parts.join(', ')}. Review the card below to approve or reject.`;
}
