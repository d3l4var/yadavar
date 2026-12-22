import { Injectable, Logger } from '@nestjs/common';
import { LlmGateService } from './llm-gate.service';
import type { Plan } from '../planner';
import { ToolRouterService } from '../tool-router.service';

/**
 * A4 — the LLM planner: the sentence becomes a *whole plan*, not a tool choice.
 *
 * Until now the external provider only answered one narrow question — "which tool
 * fits this sentence?" — after the rule-based planner had already given up. A4 moves
 * the planning itself to the provider for users who consented: one call turns the
 * sentence into the same `Plan` shape the rule planner produces (intent, read calls,
 * a proposal, a target), so everything downstream — the router, the proposal flow,
 * the template answers — runs unchanged. The rule-based planner stays as the
 * fallback: a provider timeout, a malformed answer or a plan that violates the
 * contract falls back to it, never to silence.
 *
 * The privacy line does not move. What leaves the server is the question and the
 * tool catalog — names, one-line descriptions, input field names. No tasks, no
 * blocks, no ids, no results. Which is also why the answers stay deterministic
 * templates: the provider never sees the data it would have to summarise.
 *
 * The safety line does not move either. A write can only appear as `proposal` (the
 * ask service turns it into an `agent_proposals` row the user approves) or as an
 * `intent` + `target` pair (the ask service resolves the record and proposes). A
 * write tool inside `calls` invalidates the whole plan — fail closed to the rules.
 */

/** The planner name reported in the ask response when this service planned the turn. */
export const PLANNER_MODEL_NAME = 'llm-v1';

/** Same bound the ask service enforces on execution; the plan never asks for more. */
const MAX_PLAN_CALLS = 4;

/** A plan claiming more than eight reads is not a plan, it is abuse of the prompt. */
const MAX_MODEL_CALLS = 8;

const INTENTS: Plan['intent'][] = [
  'TODAY',
  'NEXT',
  'SEARCH_NOTES',
  'OVERVIEW',
  'PROPOSE_TASK',
  'UPDATE_TASK',
  'DELETE_TASK',
  'CREATE_NOTE',
  'UPDATE_NOTE',
  'DELETE_NOTE',
  'CONVERT_NOTE',
  'PLAN_WEEK',
  'CREATE_EVENT',
  'UPDATE_EVENT',
  'DELETE_EVENT',
  'COUNSEL',
  'UNSUPPORTED',
];

/** The intents whose write goes through `plan.proposal` (a fresh record). */
const PROPOSAL_INTENTS = new Set<Plan['intent']>(['PROPOSE_TASK', 'CREATE_EVENT', 'CREATE_NOTE', 'PLAN_WEEK']);

/** The intents whose write targets an existing record via `plan.target`. */
const TARGET_INTENTS = new Set<Plan['intent']>([
  'UPDATE_TASK',
  'DELETE_TASK',
  'UPDATE_NOTE',
  'DELETE_NOTE',
  'CONVERT_NOTE',
  'UPDATE_EVENT',
  'DELETE_EVENT',
]);

/** One line per intent — enough for the model to pick, cheap enough to stay fast. */
const INTENT_HINTS: Record<Plan['intent'], string> = {
  TODAY: 'read today: calendar.entries (today 00:00→24:00 ISO) + tasks.list',
  NEXT: 'what first? tasks.list + calendar.entries for today',
  SEARCH_NOTES: 'search notes: notes.search {query} — query without the question words',
  OVERVIEW: 'status/week summary: tasks.list + calendar.entries + labels.list',
  PROPOSE_TASK: 'new task: proposal {tool:"tasks.create", input:{title}} — title from the sentence',
  UPDATE_TASK: 'change/re-date an existing task: calls tasks.list + target {reference|pronoun, due_date?}',
  DELETE_TASK: 'delete an existing task: calls tasks.list + target {reference|pronoun}',
  CREATE_NOTE: 'new note: proposal {tool:"notes.create", input:{content}}',
  UPDATE_NOTE: 'rename a note: calls notes.list + target {reference|pronoun, new_value}',
  DELETE_NOTE: 'delete a note: calls notes.list + target {reference|pronoun}',
  CONVERT_NOTE: 'note → task: calls notes.list + target {reference|pronoun}',
  PLAN_WEEK: 'plan ahead: proposal {tool:"planning.generate", input:{days_ahead:7}}',
  CREATE_EVENT: 'new event: proposal {tool:"events.create", input:{title,start_at,end_at}} — ISO times; refuse without a date',
  UPDATE_EVENT: 'reschedule: calls calendar.entries (wide range) + target {reference|pronoun, due_date, time?}',
  DELETE_EVENT: 'delete an event: calls calendar.entries + target {reference|pronoun}',
  COUNSEL: 'feeling/overwhelm: calls tasks.list + calendar.entries; supportive, never diagnoses',
  UNSUPPORTED: 'out of scope: write a short refusal in the user\'s language',
};

const PLANNER_SYSTEM_PROMPT = `You are the planner of a personal productivity app (calendar, tasks, notes).
Turn the user's sentence into a plan. Answer with JSON only — no prose, no markdown.
Keys:
- "intent": one of the catalog intents (exact spelling).
- "calls": 0-4 read tools that gather what the answer needs: {"tool","input","reason"}. Catalog names only; a write tool here is forbidden.
- "proposal": only for PROPOSE_TASK/CREATE_EVENT/CREATE_NOTE/PLAN_WEEK — {"tool","input"} with the matching write tool.
- "target": only for UPDATE_*/DELETE_*/CONVERT_NOTE — {"reference","pronoun","due_date","new_value","time":{"hour","minute"}}; omit what does not apply; add one list call so the record can be found.
- "refusal": when out of scope or a required detail is missing — intent UNSUPPORTED and a short refusal in the user's language.
Dates: resolve "today"/"tomorrow"/weekday names against "now"; emit ISO 8601. Input values are strings, numbers or booleans.
You cannot see the user's data. Do not invent ids.`;

/** A read-call input whose known date fields cannot be parsed poisons the plan. */
const DATE_FIELDS = new Set(['start_date', 'end_date', 'due_date', 'start_at', 'end_at']);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const asTrimmedString = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim().slice(0, max) : undefined;

const isIsoDate = (value: unknown): boolean =>
  typeof value === 'string' && !Number.isNaN(new Date(value).getTime());

/** Field names only — descriptions are stripped, so the catalog stays cheap in tokens. */
const compactInput = (schema: unknown): Record<string, string> => {
  const props = (schema as { properties?: Record<string, { type?: unknown }> })?.properties ?? {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(props)) {
    out[key] = typeof value?.type === 'string' ? value.type : 'any';
  }
  return out;
};

const requiredOf = (schema: unknown): string[] => {
  const required = (schema as { required?: unknown })?.required;
  return Array.isArray(required) ? required.filter((key): key is string => typeof key === 'string') : [];
};

export type LlmPlannerFailure = 'not_allowed' | 'provider_error' | 'invalid';

export type LlmPlannerResult =
  | { plan: Plan; reason: null }
  | { plan: null; reason: LlmPlannerFailure };

export interface LlmPlannerContext {
  /** A3.2 — the previous turn's entity, so a pronoun can resolve. A hint only. */
  last_entity?: { type: 'task' | 'note' | 'event'; id: string; title?: string };
}

@Injectable()
export class LlmPlannerService {
  private readonly logger = new Logger(LlmPlannerService.name);

  constructor(
    private readonly gate: LlmGateService,
    private readonly router: ToolRouterService,
  ) {}

  /**
   * One provider call → one validated `Plan`, or a failure reason the caller can act
   * on. Never throws: every failure becomes a reason, and the ask service falls back
   * to the rule planner.
   */
  async plan(
    user: { userId: string; scopes: string[] },
    question: string,
    now: Date,
    opts: { locale?: 'fa' | 'en'; context?: LlmPlannerContext } = {},
  ): Promise<LlmPlannerResult> {
    if (!(await this.gate.configuredFor(user.userId))) return { plan: null, reason: 'not_allowed' };
    if (!(await this.gate.allowed(user.userId))) {
      this.logger.debug('llm planner skipped: no consent');
      return { plan: null, reason: 'not_allowed' };
    }

    // Only names, one-line descriptions and field names leave the server.
    const catalog = this.router.list(user.scopes).map((tool) => ({
      name: tool.name,
      kind: tool.kind,
      description: tool.description.slice(0, 80),
      input: compactInput(tool.input_schema),
      required: requiredOf(tool.input_schema),
    }));

    const payload = {
      now: now.toISOString(),
      locale: opts.locale ?? 'fa',
      question,
      ...(opts.context?.last_entity ? { context: { last_entity: opts.context.last_entity } } : {}),
      catalog,
      intents: INTENT_HINTS,
    };

    let raw: unknown;
    try {
      raw = await this.gate.completeJsonFor(user.userId, PLANNER_SYSTEM_PROMPT, JSON.stringify(payload), { maxTokens: 600 });
    } catch (error) {
      const code = LlmGateService.isLlmError(error) ? error.code : 'UNKNOWN';
      this.logger.warn(`llm planner provider failure: ${code} — ${(error as Error).message}`);
      return { plan: null, reason: 'provider_error' };
    }

    const plan = this.validate(raw, question, now, user.scopes, opts.locale);
    if (!plan) {
      this.logger.warn('llm planner returned an unusable plan; falling back to rules');
      return { plan: null, reason: 'invalid' };
    }
    return { plan, reason: null };
  }

  /**
   * The contract check. Anything that does not satisfy it — unknown tool, a write in
   * `calls`, a proposal for the wrong intent, an unparsable date — rejects the whole
   * plan instead of being silently dropped, because a half-validated plan is how a
   * model's mistake becomes a user's surprise.
   */
  private validate(raw: unknown, question: string, now: Date, scopes: string[], locale?: 'fa' | 'en'): Plan | null {
    if (!isPlainObject(raw)) return null;

    const intent = raw.intent as Plan['intent'];
    if (typeof intent !== 'string' || !INTENTS.includes(intent)) return null;

    const catalog = new Map(this.router.list(scopes).map((tool) => [tool.name, tool]));

    const modelCalls = Array.isArray(raw.calls) ? raw.calls : [];
    if (modelCalls.length > MAX_MODEL_CALLS) return null;

    const defaultReason = locale === 'en' ? 'Read the data needed to answer.' : 'خواندن داده‌های لازم برای پاسخ.';
    const calls: Plan['calls'] = [];
    for (const entry of modelCalls) {
      if (!isPlainObject(entry)) return null;
      const name = entry.tool;
      if (typeof name !== 'string') return null;
      const tool = catalog.get(name);
      if (!tool || tool.kind !== 'read') return null;
      const input = entry.input ?? {};
      if (!isPlainObject(input)) return null;
      for (const [key, value] of Object.entries(input)) {
        if (DATE_FIELDS.has(key) && !isIsoDate(value)) return null;
      }
      const reason = asTrimmedString(entry.reason, 160) ?? defaultReason;
      calls.push({ tool: name, input, reason });
    }

    // A write can only be proposed. A write tool in `calls` poisons the plan.
    let proposal: Plan['proposal'];
    if (raw.proposal !== undefined && raw.proposal !== null) {
      if (!isPlainObject(raw.proposal)) return null;
      if (!PROPOSAL_INTENTS.has(intent)) return null;
      const name = raw.proposal.tool;
      if (typeof name !== 'string') return null;
      const tool = catalog.get(name);
      if (!tool || tool.kind !== 'write') return null;
      const input = raw.proposal.input;
      if (!isPlainObject(input)) return null;
      for (const [key, value] of Object.entries(input)) {
        if (DATE_FIELDS.has(key) && !isIsoDate(value)) return null;
      }
      proposal = {
        tool: name,
        input,
        reason: asTrimmedString(raw.proposal.reason, 160) ?? 'از پرسش تو ساخته شد؛ تا تأیید نکنی چیزی تغییر نمی‌کند',
      };
    }

    // Creates must carry a proposal — otherwise the ask service would answer "I
    // suggested it" with nothing to approve, which is a lie. Updates must name a
    // target, or the resolver would search for nothing.
    if (PROPOSAL_INTENTS.has(intent) && !proposal) return null;
    if (TARGET_INTENTS.has(intent)) {
      const target = isPlainObject(raw.target) ? raw.target : {};
      const hasReference = asTrimmedString(target.reference, 200) !== undefined;
      const hasPronoun = target.pronoun === true;
      if (!hasReference && !hasPronoun) return null;
    }

    const refusal = asTrimmedString(raw.refusal, 300);
    if (refusal) {
      return { intent: 'UNSUPPORTED', calls: [], refusal };
    }

    let target: Plan['target'];
    if (isPlainObject(raw.target)) {
      const reference = asTrimmedString(raw.target.reference, 200);
      const newValue = asTrimmedString(raw.target.new_value, 200);
      const pronoun = raw.target.pronoun === true;
      const time = (() => {
        if (!isPlainObject(raw.target.time)) return undefined;
        const hour = Number.isInteger(raw.target.time.hour) && (raw.target.time.hour as number) >= 0 && (raw.target.time.hour as number) <= 23 ? (raw.target.time.hour as number) : undefined;
        const minute = Number.isInteger(raw.target.time.minute) && (raw.target.time.minute as number) >= 0 && (raw.target.time.minute as number) <= 59 ? (raw.target.time.minute as number) : undefined;
        return hour === undefined && minute === undefined ? undefined : { hour, minute };
      })();
      const dueDate = isIsoDate(raw.target.due_date) ? (raw.target.due_date as string) : undefined;
      if (reference || pronoun || newValue || dueDate || (time && (time.hour !== undefined || time.minute !== undefined))) {
        target = {
          ...(reference ? { reference } : {}),
          ...(pronoun ? { pronoun: true } : {}),
          ...(newValue ? { new_value: newValue } : {}),
          ...(dueDate ? { due_date: dueDate } : {}),
          ...(time && time.hour !== undefined ? { time: { hour: time.hour, minute: time.minute ?? 0 } } : {}),
        };
      }
    }

    return {
      intent,
      calls: calls.slice(0, MAX_PLAN_CALLS),
      ...(proposal ? { proposal } : {}),
      ...(target ? { target } : {}),
    };
  }
}
