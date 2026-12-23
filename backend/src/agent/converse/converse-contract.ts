/**
 * A4 — the converse contract: one chat turn, orchestrated by the external model.
 *
 * A3 shipped two separate worlds that never met:
 *
 *   * `/agent/ask` — the rule-based planner, deterministic templates, one LLM
 *     fallback that can pick a single tool and nothing more;
 *   * `/agent/plans` (AX-1) — an LLM-built multi-step plan behind a consent most
 *     users never saw, reachable from no screen.
 *
 * A converse turn closes that gap: with consent, ONE model call reads the
 * conversation and the tool catalogue and returns a *decision* — answer the
 * question, run tools, ask a clarifying question, or lay out a multi-step plan.
 * The server then does what the decision says, through the same router, the same
 * proposal flow and the same ledger as every other path. Without consent the turn
 * degrades to the exact `/agent/ask` behaviour that ships today — same planner,
 * same templates — so the feature is additive, never a fork.
 *
 * What this file is: the pure half of the converse flow. Schemas, prompt
 * builders, step partitioning and the answer validator — no I/O, no NestJS, no
 * clock. `converse.service.ts` wires them to the router and the provider.
 *
 * Privacy boundaries, stated once:
 *   * call 1 (decide) sends the question, the client-held recent turns and the
 *     tool catalogue (names, descriptions, input shapes). It never sends data.
 *   * call 2 (compose) sends the *results* of the read tools the turn actually
 *     ran — the same class of facts KAP-5 counsel already sends behind the same
 *     consent — so the reply can name what the user actually has instead of a
 *     generic template. Write tools never send anything: writes are proposals.
 */

import { z } from 'zod';
import { ActivityDraftSchema } from '../activity/draft-schema';

// --- Request -----------------------------------------------------------------

export const HistoryTurnSchema = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string().trim().min(1).max(400),
});

export const ConverseRequestSchema = z.object({
  message: z.string().trim().min(2).max(500),
  locale: z.enum(['fa', 'en']).optional(),
  /** Client-held recent turns. The server stores none of it. */
  history: z.array(HistoryTurnSchema).max(6).optional(),
  context: z
    .object({
      last_entity: z
        .object({
          type: z.enum(['task', 'note', 'event']),
          id: z.string().uuid(),
          title: z.string().max(500).optional(),
        })
        .optional(),
    })
    .optional(),
  /** Activity details — the draft of an unfinished one-line request (client-held). */
  activity_draft: ActivityDraftSchema.optional(),
  /** The client's UTC offset in minutes (Tehran = 210), for «فردا ساعت ۵». */
  utc_offset_minutes: z.number().int().min(-720).max(840).optional(),
});

export type HistoryTurn = z.infer<typeof HistoryTurnSchema>;
export type ConverseRequest = z.infer<typeof ConverseRequestSchema>;

// --- LLM decision (call 1) ---------------------------------------------------

export const ConverseModeSchema = z.enum(['ANSWER', 'TOOLS', 'CLARIFY', 'PLAN']);
export type ConverseMode = z.infer<typeof ConverseModeSchema>;

export const ConverseStepSchema = z.object({
  tool: z
    .string()
    .trim()
    .min(3)
    .max(80)
    .regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/, 'tool must be dotted lowercase'),
  input: z.record(z.string(), z.unknown()).optional(),
  why: z.string().max(200).optional(),
});

export type ConverseStep = z.infer<typeof ConverseStepSchema>;

/**
 * The whole of what the provider may return. Anything else is a refusal the
 * service answers with the local fallback — a malformed decision never reaches
 * a tool.
 */
export const ConverseDecisionSchema = z.object({
  mode: ConverseModeSchema,
  /** The text for ANSWER / CLARIFY modes. Ignored otherwise. */
  reply: z.string().max(1_200).optional(),
  /** The tool sequence for TOOLS / PLAN modes. */
  steps: z.array(ConverseStepSchema).max(5).optional(),
});

export type ConverseDecision = z.infer<typeof ConverseDecisionSchema>;

// --- Step partitioning (pure) ------------------------------------------------

/** Steps a TOOLS turn may carry. */
export const MAX_STEPS_PER_TURN = 5;
/** A TOOLS turn becomes at most three proposals; more belongs in PLAN mode. */
export const MAX_WRITES_PER_TURN = 3;

/**
 * Splits a model-produced step list into what may run now.
 *
 * A tool the registry does not know is a hallucination — it is *dropped*, not
 * executed, and the count is reported so the turn can say a step was skipped
 * instead of silently pretending it ran. A write past the cap is skipped too:
 * a chat turn that wants six writes is a report, and PLAN mode is where a
 * longer sequence belongs.
 */
export function partitionSteps(
  steps: ConverseStep[],
  kinds: ReadonlyMap<string, 'read' | 'write'>,
): { reads: ConverseStep[]; writes: ConverseStep[]; dropped: number } {
  const known = steps.filter((step) => kinds.has(step.tool));
  const dropped = steps.length - known.length;
  const capped = known.slice(0, MAX_STEPS_PER_TURN);
  const reads = capped.filter((step) => kinds.get(step.tool) === 'read');
  const writes = capped.filter((step) => kinds.get(step.tool) === 'write').slice(0, MAX_WRITES_PER_TURN);
  return { reads, writes, dropped };
}

/**
 * Trims the client-held history the prompt will carry: at most
 * `MAX_HISTORY_TURNS` entries, each text-capped. The client sends it; the
 * server never widens it, and nothing is stored.
 */
export const MAX_HISTORY_TURNS = 6;
export const MAX_HISTORY_TEXT = 300;

export function sanitizeHistory(history: HistoryTurn[] | undefined): HistoryTurn[] {
  if (!history?.length) return [];
  return history.slice(-MAX_HISTORY_TURNS).map((turn) => ({
    role: turn.role,
    text: turn.text.slice(0, MAX_HISTORY_TEXT),
  }));
}

// --- Prompts -----------------------------------------------------------------

export interface CatalogueTool {
  name: string;
  kind: 'read' | 'write';
  description: string;
  /** Zod JSON schema of the input — shapes, never data. */
  input_schema: unknown;
}

export interface ConversePrompt {
  system: string;
  user: string;
}

const SYSTEM_RULES = [
  'You are the Yadavar assistant inside a planner app for adults with ADHD.',
  'Decide what ONE chat turn should do, and answer in the user\'s language.',
  '',
  'Return ONLY a JSON object with this shape:',
  '{"mode":"ANSWER|TOOLS|CLARIFY|PLAN","reply":"...","steps":[{"tool":"...","input":{...},"why":"..."}]}',
  '',
  'Modes:',
  '- ANSWER: the question needs no tool. Put the reply in "reply". Use it for',
  '  greetings, feelings, follow-ups about what was already said, and anything',
  '  about planning habits. Never invent facts about the user\'s data.',
  '- TOOLS: the question needs the user\'s own data or a concrete change.',
  '  steps = the tool calls, in order. Reads answer questions; writes are',
  '  executed as PROPOSALS the user must approve — the input must be complete',
  '  and honest (title, date when the user said one).',
  '- CLARIFY: the request is ambiguous in a way the catalogue cannot resolve.',
  '  "reply" is ONE short question with a concrete example.',
  '- PLAN: the request is a multi-step change (several related writes, or a',
  '  read followed by writes). steps = up to 5 steps; reads may come first.',
  '  The server stores the plan for one batched approval with undo.',
  '',
  'Rules:',
  '- tool must be a dotted name from the catalogue. Never invent one.',
  '- Fill "input" only with values the user actually gave. Never invent an id,',
  '  a date or a title. If a needed value is missing, use CLARIFY instead.',
  '- Dates must be ISO 8601 instants computed from "now" (given in the prompt).',
  '- Keep "reply" under 4 sentences. Plain text, no markdown headings.',
  '- If the user is upset or tired, answer with support first, facts second.',
].join('\n');

/**
 * Call 1 — the decision prompt. Carries the question, the recent turns and the
 * catalogue; never a row of user data.
 */
export function buildDecisionPrompt(
  message: string,
  history: HistoryTurn[],
  tools: CatalogueTool[],
  now: Date,
  lastEntity?: { type: string; id: string; title?: string },
): ConversePrompt {
  const catalogue = tools.map((tool) => ({
    name: tool.name,
    kind: tool.kind,
    description: tool.description.slice(0, 110),
    input: tool.input_schema,
  }));

  const turns = history.map((turn) => `${turn.role === 'user' ? 'user' : 'assistant'}: ${turn.text}`);
  const context = lastEntity
    ? `Previous turn was about the ${lastEntity.type} "${lastEntity.title ?? lastEntity.id}". A pronoun likely refers to it.`
    : 'No previous entity.';

  const user = [
    `Now: ${now.toISOString()}`,
    context,
    '',
    turns.length ? `Recent turns:\n${turns.join('\n')}` : 'No recent turns.',
    '',
    `User message: ${message}`,
    '',
    'Tool catalogue:',
    JSON.stringify(catalogue),
    '',
    'Decide the mode and return the JSON object.',
  ].join('\n');

  return { system: SYSTEM_RULES, user };
}

/**
 * Call 2 — the grounded compose prompt. The data block is the JSON of what the
 * turn's read tools actually returned (already narrowed by the tools' own
 * output schemas). The instruction is deliberately strict: the reply may only
 * restate the data block, because an invented task title in a supportive
 * sentence is still an invented fact.
 */
export function buildComposePrompt(
  message: string,
  results: Array<{ tool: string; data: unknown }>,
  persian: boolean,
): ConversePrompt {
  const system = persian
    ? 'دستیار برنامه‌ریزی برای بزرگسالان مبتلا به ADHD. فقط از روی بلوک داده پاسخ بده؛ هیچ نام، تاریخ یا عددی از خودت نساز. پاسخ دو تا سه جملهٔ فارسی ساده باشد، بدون مارک‌داون و بدون شمردن id.'
    : 'You are a planning assistant for adults with ADHD. Answer ONLY from the data block; never invent a name, a date or a number. Two or three plain sentences, no markdown, no ids.';

  const user = [
    persian ? `پیام کاربر: ${message}` : `User message: ${message}`,
    '',
    persian ? 'بلوک داده (نتیجهٔ ابزارها):' : 'Data block (tool results):',
    JSON.stringify(results.map((result) => ({ tool: result.tool, data: result.data }))),
    '',
    persian ? 'پاسخ فارسی:' : 'Answer:',
  ].join('\n');

  return { system, user };
}

// --- Answer validation (pure) ------------------------------------------------

export const MAX_ANSWER = 1_200;

/**
 * The composed reply is prose the provider wrote. Three checks keep it safe to
 * show: bounded length, no code fences (the provider was told plain text, and a
 * fence means it answered with a payload instead), and non-empty. Anything else
 * falls back to the deterministic template — a slightly duller sentence, never
 * an invented one.
 */
export function validateComposedAnswer(text: string | null | undefined): string | null {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (trimmed.length < 2 || trimmed.length > MAX_ANSWER) return null;
  if (trimmed.includes('```') || trimmed.includes('{"mode"')) return null;
  return trimmed;
}

/**
 * The deterministic sentence a TOOLS turn falls back to when the compose call
 * is unavailable or late. Built from what actually happened, so it is true even
 * when the model is not.
 */
export function templateTurnAnswer(
  readSummaries: string[],
  proposals: Array<{ summary: string }>,
  persian: boolean,
): string {
  const parts: string[] = [];
  if (readSummaries.length) parts.push(...readSummaries);
  if (proposals.length) {
    parts.push(
      persian
        ? `${proposals.length} تغییر آمادهٔ تأیید است؛ تا تأیید نکنی چیزی تغییر نمی‌کند.`
        : `${proposals.length} change(s) await approval; nothing changes until you approve.`,
    );
  }
  if (!parts.length) {
    parts.push(persian ? 'چیزی برای نشان دادن پیدا نکردم.' : 'Nothing to show.');
  }
  return parts.join('\n');
}
