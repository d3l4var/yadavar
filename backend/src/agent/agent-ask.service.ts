import { Injectable, Logger } from '@nestjs/common';
import { AgentRunService } from './agent-run.service';
import { ToolRouterService } from './tool-router.service';
import { ToolError, type ToolContext } from './tool-contract';
import { analyzeTurn, type TurnHistoryEntry } from './converse/turn-shape';
import { RuleBasedPlanner, type Plan, type Planner } from './planner';
import { extractActivity, mergeActivity, missingFor, type ActivityShape, type MissingDetail } from './activity/activity-shape';
import { LlmPlannerService, PLANNER_MODEL_NAME } from './llm/llm-planner';
import { AgentProposalsService } from './agent-proposals.service';
import { LlmGateService } from './llm/llm-gate.service';
import { COUNSEL_WORDS } from './intent';
import { CounselOrchestrator } from './knowledge/counsel-orchestrator';

/**
 * A3.1 — one agent turn, now with a reference resolver and a supportive mode.
 *
 * The order is the same as the router's, one level up:
 *
 *   1. the planner decides which tools a question needs (bounded to four — a
 *      question that needs more than four reads is not a question, it is a report),
 *   2. the router runs them, so scopes, input validation and the ledger apply
 *      exactly as they do for a direct call,
 *   3. a tool failure is *reported*, not swallowed: the answer is built from what
 *      succeeded and the response says what could not be read. An answer that
 *      quietly omits half the data is worse than one that admits it.
 *
 * Two things are new in A3.1:
 *
 *   * **A reference is resolved, never guessed.** "کار گزارش رو به پنجشنبه ببر"
 *     names a record by words, so the turn reads the tasks and matches them. One
 *     match becomes a proposal; several become a question listing them; no match is
 *     said plainly. There is no path from a fuzzy match to a write.
 *   * **A feeling is answered with facts.** COUNSEL reads the day and the open work
 *     and names what the user actually finished, because generic comfort from a
 *     planner is the one thing this product must not fake.
 *
 * There is still no write path here: a write is a proposal, and the user decides.
 */

export const MAX_CALLS_PER_TURN = 4;

/** «بی‌خیال» / «cancel» while a draft is pending: drop the draft instead of nagging. */
const DRAFT_CANCEL =
  /^(?:بی[\s\u200c]?خیال(?:ش|شو|بشو)?|ولش(?: کن)?|لغو(?:ش)?(?: کن)?|انصراف|نه(?: ممنون)?|cancel|never\s*mind|forget\s+it|drop\s+it|nvm)[.!؟?]*$/i;

const MAX_QUESTION = 500;

interface TaskRow {
  id: string;
  title: string;
  status: string;
  due_date: string | null;
}

/** Persian text is compared without the characters that are written two ways. */
export function normalizeFa(value: string): string {
  return value
    // ZWNJ is a typographic joiner, not a word boundary: turning it into a space
    // splits «جابه‌جایی» into two tokens, which inflates every match score.
    .replace(/\u200c/g, '')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[أإآ]/g, 'ا')
    .replace(/[ًٌٍَُِّْ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * How well a phrase names a title: the share of the phrase's words that appear in
 * it. One shared word out of four is a coincidence, not a match.
 */
export function matchScore(reference: string, title: string): number {
  const ref = normalizeFa(reference)
    .split(' ')
    .filter((token) => token.length > 1);
  if (ref.length === 0) return 0;
  const haystack = normalizeFa(title);
  const hits = ref.filter((token) => haystack.includes(token)).length;
  return hits / ref.length;
}

export const MATCH_THRESHOLD = 0.6;

/**
 * A deterministic rendering of a read result. The provider never sees this data, so
 * the sentence has to be built here — which is also why it is a template and not a
 * summary: a template cannot invent a fact.
 */
export function formatRead(
  tool: string,
  data: unknown,
  persian: boolean,
): { answer: string; citations: Array<{ type: 'task' | 'event' | 'note'; id: string; title: string }> } {
  const citations: Array<{ type: 'task' | 'event' | 'note'; id: string; title: string }> = [];

  if (tool === 'tasks.list') {
    const tasks = (data as { tasks?: Array<{ id: string; title: string; status: string }> }).tasks ?? [];
    const open = tasks.filter((task) => task.status !== 'COMPLETED' && task.status !== 'CANCELLED');
    open.slice(0, 5).forEach((task) => citations.push({ type: 'task', id: task.id, title: task.title }));
    return {
      answer: open.length
        ? persian
          ? `${open.length} کار باز: ${open.slice(0, 5).map((task) => `«${task.title}»`).join('، ')}.`
          : `${open.length} open task(s): ${open.slice(0, 5).map((task) => `"${task.title}"`).join(', ')}.`
        : persian
          ? 'کار بازی نداری.'
          : 'No open tasks.',
      citations,
    };
  }

  if (tool === 'calendar.entries') {
    const entries = (data as { entries?: Array<{ id: string; title: string; start_at: string }> }).entries ?? [];
    entries.slice(0, 5).forEach((entry) => citations.push({ type: 'event', id: entry.id, title: entry.title }));
    return {
      answer: entries.length
        ? persian
          ? `${entries.length} بلوک: ${entries.slice(0, 5).map((entry) => `«${entry.title}»`).join('، ')}.`
          : `${entries.length} block(s): ${entries.slice(0, 5).map((entry) => `"${entry.title}"`).join(', ')}.`
        : persian
          ? 'در این بازه چیزی نیست.'
          : 'Nothing in that range.',
      citations,
    };
  }

  if (tool === 'notes.list' || tool === 'notes.search') {
    const notes = (data as { notes?: Array<{ id: string; title: string | null; excerpt: string }> }).notes ?? [];
    notes.slice(0, 5).forEach((note) =>
      citations.push({ type: 'note', id: note.id, title: note.title ?? note.excerpt.slice(0, 40) }),
    );
    return {
      answer: notes.length
        ? persian
          ? `${notes.length} یادداشت پیدا شد: ${notes.slice(0, 5).map((note) => `«${note.title ?? note.excerpt.slice(0, 40)}»`).join('، ')}.`
          : `${notes.length} note(s): ${notes.slice(0, 5).map((note) => `"${note.title ?? note.excerpt.slice(0, 40)}"`).join(', ')}.`
        : persian
          ? 'یادداشتی پیدا نشد (یادداشت‌های خصوصی در جستجو نمی‌آیند).'
          : 'No note matched (private notes are excluded).',
      citations,
    };
  }

  if (tool === 'labels.list') {
    const labels = (data as { labels?: Array<{ name: string }> }).labels ?? [];
    return {
      answer: labels.length
        ? persian
          ? `${labels.length} برچسب: ${labels.slice(0, 8).map((label) => `«${label.name}»`).join('، ')}.`
          : `${labels.length} label(s): ${labels.slice(0, 8).map((label) => `"${label.name}"`).join(', ')}.`
        : persian
          ? 'برچسبی نداری.'
          : 'No labels.',
      citations,
    };
  }

  return { answer: persian ? 'خواندم، ولی نمایش این مورد را ندارم.' : 'Read it, but I cannot display this one.', citations };
}

@Injectable()
export class AgentAskService {
  private readonly logger = new Logger(AgentAskService.name);

  private readonly planner: Planner = new RuleBasedPlanner();

  constructor(
    private readonly router: ToolRouterService,
    private readonly runs: AgentRunService,
    private readonly proposals: AgentProposalsService,
    private readonly llm: LlmGateService,
    /**
     * KAP-5 — the KB-augmented counsel path. It keeps the template above as its own
     * fallback, so a provider outage, a missing consent or a rejected response costs
     * the user a slightly duller sentence, never an error.
     */
    private readonly counselOrchestrator: CounselOrchestrator,
    /**
     * A4 — the LLM planner. Optional on purpose: the unit suites build this service
     * with five arguments to pin the rule-based paths, and those paths must behave
     * exactly as before when no planner is wired in.
     */
    private readonly llmPlanner?: LlmPlannerService,
  ) {}

  async ask(
    user: { userId: string; scopes: string[] },
    question: string,
    locale?: 'fa' | 'en',
    /**
     * A3.2 — the previous turn's entity, supplied by the client. It is a *hint for
     * resolving a pronoun* ("این رو تبدیل کن"), not stored state: the server keeps no
     * conversation text, so there is no retention question to answer.
     */
    context?: { last_entity?: { type: 'task' | 'note' | 'event'; id: string; title?: string } },
    /**
     * Converse — the client's recent turns (max 6), used only to read the shape
     * of this turn (`analyzeTurn`); never sent to a provider, never stored.
     */
    history?: TurnHistoryEntry[],
    /**
     * Activity details — the client carries the draft of an unfinished one-line
     * request across turns (stateless server), and its UTC offset for «فردا ساعت ۵».
     */
    activity?: { draft?: ActivityShape | null; utcOffsetMinutes?: number; now?: Date },
  ) {
    const trimmed = (question ?? '').trim().slice(0, MAX_QUESTION);
    // `activity.now` pins the clock in tests; the API never sends it.
    const now = activity?.now ?? new Date();
    const persian = locale ? locale === 'fa' : /[\u0600-\u06FF]/.test(trimmed);

    // A4 — the planner order for a consented user: the provider plans the turn, and
    // the rule planner is the fallback when the provider is unavailable, too slow or
    // returns an unusable plan. What the provider sees is still only the question and
    // the tool catalog — never data — so the answers below remain deterministic
    // templates over real results. For a user without consent, nothing changes:
    // rules first, and the A3.5 tool-choice fallback only for what rules cannot read.
    let plan = this.planner.plan(trimmed, now);
    let plannerUsed = this.planner.name;
    let fallback: { tool: string; input: Record<string, unknown> } | null = null;

    if (this.llmPlanner) {
      const llm = await this.llmPlanner.plan(user, trimmed, now, { locale, context });
      if (llm.plan) {
        plan = llm.plan;
        plannerUsed = PLANNER_MODEL_NAME;
      } else if (llm.reason !== 'provider_error') {
        // 'not_allowed' (no consent / no provider) or 'invalid' (the provider spoke
        // but the plan broke the contract): the A3.5 tool-choice fallback still
        // applies — for 'invalid' the provider is up and a tighter choice may work.
        fallback = plan.intent === 'UNSUPPORTED' && plan.refusal ? await this.tryLlm(user, trimmed) : null;
      } else {
        // The provider already failed once. Re-asking it for a tool choice would
        // stack a second timeout on the user's request for nothing — keep the
        // local plan or refusal instead.
        this.logger.warn(`llm planner unavailable (${llm.reason}); the rule-based plan stands`);
      }
    } else {
      // Legacy wiring (unit suites build this service without a planner): the
      // A3.5 flow, unchanged.
      fallback = plan.intent === 'UNSUPPORTED' && plan.refusal ? await this.tryLlm(user, trimmed) : null;
    }

    // Activity details — a one-line request («فردا ساعت ۵ عصر جلسه با علی در دفتر»)
    // is read into کار / فعالیت / زمان / مکان before the planner gets a word: while a
    // main detail is missing the chat asks for it and the draft rides along with the
    // next turn; once complete the proposal carries the details. Only for the rule
    // planner: a provider plan is already structured, and a draft is always ours.
    // «بی‌خیال» while a draft is pending: the user is done with it. Say so and drop
    // it — otherwise the pending question would be asked again on every turn.
    if (activity?.draft && DRAFT_CANCEL.test(trimmed)) {
      const ctx = await this.runs.begin(user.userId, user.scopes, undefined, 'agent.ask:ACTIVITY');
      await this.runs.finish(ctx.runId, 'COMPLETED');
      return {
        run_id: ctx.runId,
        correlation_id: ctx.correlationId,
        planner: plannerUsed,
        intent: 'ACTIVITY',
        answer: persian ? 'باشه، بی‌خیالش شدم.' : 'Okay, dropped it.',
        turn: analyzeTurn(trimmed, history),
        citations: [],
        sources: [],
        answer_engine: null,
        deterministic: true,
        proposal: null,
        tool_calls: [] as Array<{ tool: string; reason: string; status: 'OK' | 'FAILED'; error: string | null }>,
        activity: null,
        activity_draft: null,
      };
    }

    const activityShape =
      plannerUsed === this.planner.name ? this.activityTurn(trimmed, now, plan, activity) : null;
    if (activityShape) {
      const ctx = await this.runs.begin(user.userId, user.scopes, undefined, 'agent.ask:ACTIVITY');
      const missing = missingFor(activityShape);
      // The place never blocks the chat: an event with a time is proposed, and the
      // place it still lacks is recorded as a follow-up gap the bell asks for later.
      const blocking = missing.filter((field) => field !== 'where');
      let activityProposal: { id: string; summary: string; expires_at: Date; tool: string } | null = null;
      let activityAnswer: string;
      if (blocking.length) {
        activityAnswer = this.askForDetail(blocking[0], activityShape.kind, persian);
      } else {
        const tool = activityShape.kind === 'event' ? 'events.create' : activityShape.kind === 'note' ? 'notes.create' : 'tasks.create';
        try {
          const created = await this.proposals.propose(user.userId, user.scopes, tool, this.activityInput(activityShape));
          activityProposal = { id: created.id, summary: created.summary, expires_at: created.expires_at, tool: created.tool };
          activityAnswer = persian
            ? `${this.activitySummary(activityShape, true)}\n\nجزئیات کامل است؛ پیشنهاد ساخت آمادهٔ تأیید توست.`
            : `${this.activitySummary(activityShape, false)}\n\nThe details are complete; the creation proposal is ready for your approval.`;
        } catch (error) {
          const code = error instanceof ToolError ? error.code : 'TOOL_FAILED';
          activityAnswer = persian
            ? `پیشنهاد ساخته نشد (${code}).`
            : `The proposal could not be created (${code}).`;
        }
      }
      await this.runs.finish(ctx.runId, 'COMPLETED');
      // Keep the planner's own create intent when it had one (PROPOSE_TASK /
      // CREATE_EVENT / CREATE_NOTE): clients branch on it. ACTIVITY is the label
      // for what the rule planner did not recognise as a create at all.
      const createIntent =
        plan.intent === 'PROPOSE_TASK' || plan.intent === 'CREATE_EVENT' || plan.intent === 'CREATE_NOTE';
      return {
        run_id: ctx.runId,
        correlation_id: ctx.correlationId,
        planner: plannerUsed,
        intent: createIntent ? plan.intent : 'ACTIVITY',
        answer: activityAnswer,
        turn: analyzeTurn(trimmed, history),
        citations: [],
        sources: [],
        answer_engine: null,
        deterministic: true,
        proposal: activityProposal,
        tool_calls: [] as Array<{ tool: string; reason: string; status: 'OK' | 'FAILED'; error: string | null }>,
        /** What the sentence carried, in the four details (کار/فعالیت/زمان/مکان). */
        activity: activityShape,
        /** Present while a main detail is missing: the client sends it back with the next turn. */
        activity_draft: blocking.length ? activityShape : null,
      };
    }

    // The ledger records the *intent*, not the sentence. Storing the question text would
    // make `agent_runs` a second copy of what the user typed — the one thing the ledger's
    // whole design (digests, no payloads) exists to avoid.
    const ctx = await this.runs.begin(user.userId, user.scopes, undefined, `agent.ask:${plan.intent}`);

    const results: Array<{ tool: string; data: unknown; error?: string }> = [];
    const calls = plan.calls.slice(0, MAX_CALLS_PER_TURN);

    for (const call of calls) {
      try {
        const result = await this.router.invoke(call.tool, call.input, ctx);
        results.push({ tool: call.tool, data: result.data });
      } catch (error) {
        // A refusal (scope, unknown tool) is recorded by the router; a failure is
        // surfaced in the answer instead of aborting the turn.
        const code = error instanceof ToolError ? error.code : 'TOOL_FAILED';
        results.push({ tool: call.tool, data: null, error: code });
      }
    }

    const tasks =
      (results.find((entry) => entry.tool === 'tasks.list' && !entry.error)?.data as { tasks?: TaskRow[] } | undefined)?.tasks ?? [];
    const notes =
      (results.find((entry) => entry.tool === 'notes.list' && !entry.error)?.data as
        | { notes?: Array<{ id: string; title: string | null; excerpt: string }> }
        | undefined)?.notes ?? [];
    const events =
      (results.find((entry) => entry.tool === 'calendar.entries' && !entry.error)?.data as
        | { entries?: Array<{ id: string; title: string; start_at: string; end_at: string }> }
        | undefined)?.entries ?? [];
    const entries =
      (results.find((entry) => entry.tool === 'calendar.entries' && !entry.error)?.data as
        | { entries?: Array<{ id: string; title: string; start_at: string }> }
        | undefined)?.entries ?? [];

    let proposal: { id: string; summary: string; expires_at: Date; tool: string } | null = null;
    let answerText: string | null = null;
    let citations: Array<{ type: 'task' | 'event' | 'note'; id: string; title: string }> = [];
    /** KAP-5 — the KB entries behind a counsel answer. Empty unless the provider answered. */
    let kbSources: Array<{ id: string; title: string; source_ref: string | null }> = [];
    /** KAP-5 — who wrote the counsel answer. Says "template" when the provider did not. */
    let answerEngine: 'llm' | 'template' | null = null;

    if (plan.intent === 'UPDATE_TASK' || plan.intent === 'DELETE_TASK') {
      const resolved = plan.target?.pronoun ? this.fromContext(context, 'task', tasks) : this.resolve(plan.target?.reference ?? '', tasks);
      const outcome = await this.decideWrite(user, plan.intent, resolved, plan.target?.due_date, persian);
      answerText = outcome.answer;
      citations = outcome.citations;
      proposal = outcome.proposal;
    } else if (plan.intent === 'UPDATE_NOTE' || plan.intent === 'DELETE_NOTE' || plan.intent === 'CONVERT_NOTE') {
      const resolved = plan.target?.pronoun
        ? this.fromContext(context, 'note', notes)
        : this.resolveNotes(plan.target?.reference ?? '', notes);
      const outcome = await this.decideNote(user, plan.intent, resolved, plan.target, persian);
      answerText = outcome.answer;
      citations = outcome.citations;
      proposal = outcome.proposal;
    } else if (plan.intent === 'UPDATE_EVENT' || plan.intent === 'DELETE_EVENT') {
      const resolved = plan.target?.pronoun
        ? this.fromContext(context, 'event', events.map((entry) => ({ id: entry.id, title: entry.title })))
        : this.resolveEvents(plan.target?.reference ?? '', events);
      const outcome = await this.decideEvent(user, plan.intent, resolved, plan.target, persian);
      answerText = outcome.answer;
      citations = outcome.citations;
      proposal = outcome.proposal;
    } else if (plan.intent === 'COUNSEL') {
      const emotion = COUNSEL_WORDS.find((word) => trimmed.toLowerCase().includes(word)) ?? '';
      const outcome = await this.counselOrchestrator.counsel({
        userId: user.userId,
        runId: ctx.runId,
        emotion,
        question: trimmed,
        tasks,
        entries,
        persian,
      });
      answerText = outcome.answer;
      citations = outcome.citations;
      kbSources = outcome.sources;
      answerEngine = outcome.engine;
    } else if (plan.proposal) {
      // A2 — a suggested write becomes a proposal, never an execution. The planner
      // can only *ask*; the proposal is what the user decides on.
      try {
        const created = await this.proposals.propose(user.userId, user.scopes, plan.proposal.tool, plan.proposal.input);
        proposal = { id: created.id, summary: created.summary, expires_at: created.expires_at, tool: created.tool };
      } catch (error) {
        const code = error instanceof ToolError ? error.code : 'TOOL_FAILED';
        results.push({ tool: plan.proposal.tool, data: null, error: code });
      }
    }

    if (fallback) {
      const outcome = await this.applyFallback(user, fallback, ctx, persian);
      answerText = outcome.answer;
      citations = outcome.citations;
      proposal = outcome.proposal;
    }

    const answer = this.planner.answer({ question: trimmed, plan, results, now, locale });
    const text =
      answerText ?? (proposal ? `${answer.answer}\n\n${persian ? 'پیشنهاد' : 'Proposed'}: ${proposal.summary}` : answer.answer);

    await this.runs.finish(ctx.runId, 'COMPLETED');

    return {
      run_id: ctx.runId,
      correlation_id: ctx.correlationId,
      planner: fallback ? `rule-based+${(await this.llm.modelFor(user.userId)) ?? 'llm'}` : plannerUsed,
      intent: plan.intent,
      answer: text,
      /** Converse — the shape of the question: one/many requests, a continuation, or a chat turn. */
      turn: analyzeTurn(trimmed, history),
      citations: citations.length ? citations : answer.citations,
      /** KAP-5 — what the answer was built from. Empty when the template answered. */
      sources: kbSources,
      /** KAP-5 — `llm` or `template`; null for intents that are not counsel. */
      answer_engine: answerEngine,
      deterministic: answer.deterministic,
      /** Present only when the planner suggested a write; nothing has changed yet. */
      proposal,
      /** What the agent read, so the UI can show it rather than ask for trust. */
      tool_calls: calls.map((call, index) => ({
        tool: call.tool,
        reason: call.reason,
        status: results[index]?.error ? 'FAILED' : 'OK',
        error: results[index]?.error ?? null,
      })),
      activity: null,
      activity_draft: null,
    };
  }

  // ---------- activity details (کار / فعالیت / زمان / مکان) ------------------

  /** The merged shape when this turn is an activity request, else null. */
  private activityTurn(
    text: string,
    now: Date,
    plan: Plan,
    activity?: { draft?: ActivityShape | null; utcOffsetMinutes?: number },
  ): ActivityShape | null {
    // No offset from the client (old callers, tests): the server's own clock is the
    // reference frame, never a hard-coded city.
    const shape = extractActivity(text, {
      now,
      utcOffsetMinutes: activity?.utcOffsetMinutes ?? -now.getTimezoneOffset(),
    });
    // A draft is only continued when the planner could not read the new sentence as
    // something of its own (a query, an update, a new request). Otherwise a pending
    // question would hijack every following turn.
    const rawDraft = activity?.draft;
    const draft =
      rawDraft && typeof rawDraft === 'object' && typeof rawDraft.title === 'string' && rawDraft.title.trim()
        ? {
            kind: rawDraft.kind,
            title: rawDraft.title.slice(0, 120),
            activity: rawDraft.activity ?? null,
            when:
              rawDraft.when &&
              !Number.isNaN(Date.parse(rawDraft.when.start)) &&
              !Number.isNaN(Date.parse(rawDraft.when.end))
                ? rawDraft.when
                : null,
            where: typeof rawDraft.where === 'string' ? rawDraft.where.slice(0, 200) : null,
            duration_minutes: typeof rawDraft.duration_minutes === 'number' ? rawDraft.duration_minutes : null,
            missing: [] as ActivityShape['missing'],
          }
        : null;
    if (draft && plan.intent === 'UNSUPPORTED') {
      return mergeActivity(draft, shape, text);
    }
    // An explicit note request («یادداشت کن: …») is a create even when the classifier
    // reads the bare word «یادداشت» as a search; a plain mention is left to the planner.
    if (shape.kind === 'note' && /(?:یادداشت کن|یادداشت بردار|بنویس|ثبت کن|note\s*:|jot|write down)/i.test(text)) {
      return shape;
    }
    const createIntent = plan.intent === 'PROPOSE_TASK' || plan.intent === 'CREATE_EVENT' || plan.intent === 'CREATE_NOTE';
    const hasClock = shape.when !== null && !shape.when.all_day;
    const cue =
      shape.activity !== null && (shape.when !== null || shape.where !== null) || hasClock;
    if (createIntent) {
      if (cue || shape.activity !== null) return shape;
      return null;
    }
    if (plan.intent === 'UNSUPPORTED' && (cue || shape.activity !== null)) return shape;
    return null;
  }

  /** The one short question for the first missing main detail. */
  private askForDetail(field: MissingDetail, kind: 'task' | 'event' | 'note', persian: boolean): string {
    switch (field) {
      case 'when':
        if (kind === 'event') return persian ? 'این رویداد چه زمانی برگزار شود؟' : 'When is it?';
        return persian ? 'این کار چه زمانی انجام شود؟' : 'When should it happen?';
      case 'activity':
        return persian
          ? 'چه نوع کاری است؟ (جلسه، تماس، خرید، تمرکز، ورزش، شخصی)'
          : 'What kind of activity is it? (meeting, call, errand, focus, exercise, personal)';
      case 'where':
        return persian ? 'کجا برگزار می‌شود؟' : 'Where does it take place?';
      default:
        return persian ? 'عنوانش چه باشد؟' : 'What should it be called?';
    }
  }

  /** The proposal input for a complete shape, one shape per entity kind. */
  private activityInput(shape: ActivityShape): Record<string, unknown> {
    if (shape.kind === 'event') {
      const when = shape.when!;
      return {
        title: shape.title.slice(0, 200),
        start_at: when.start,
        end_at: when.end,
        ...(when.all_day ? { all_day: true } : {}),
        ...(shape.where ? { location: shape.where.slice(0, 200) } : {}),
      };
    }
    if (shape.kind === 'note') {
      return { content: shape.title.slice(0, 20_000) };
    }
    const minutes = shape.duration_minutes;
    return {
      title: shape.title.slice(0, 200),
      ...(shape.when ? { due_date: shape.when.start } : {}),
      ...(minutes && minutes >= 5 ? { estimated_duration_minutes: Math.min(480, minutes) } : {}),
      ...(shape.where ? { context: shape.where.slice(0, 100) } : {}),
    };
  }

  /** The four details as one line, so the user sees what the assistant understood. */
  private activitySummary(shape: ActivityShape, persian: boolean): string {
    const parts: string[] = [];
    const label = (fa: string, en: string) => (persian ? fa : en);
    parts.push(`${label('کار', 'Work')}: ${shape.title}`);
    if (shape.activity) parts.push(`${label('فعالیت', 'Activity')}: ${shape.activity}`);
    if (shape.when) {
      parts.push(
        `${label('زمان', 'When')}: ${shape.when.date}${shape.when.all_day ? label(' (تمام‌روز)', ' (all day)') : ''}`,
      );
    }
    if (shape.where) parts.push(`${label('مکان', 'Where')}: ${shape.where}`);
    if (shape.duration_minutes) {
      parts.push(`${label('مدت', 'Duration')}: ${shape.duration_minutes} ${label('دقیقه', 'min')}`);
    }
    return parts.join(' · ');
  }


  /** The provider's choice, or null when it is unavailable, refused, or not consented. */
  private async tryLlm(
    user: { userId: string; scopes: string[] },
    question: string,
  ): Promise<{ tool: string; input: Record<string, unknown> } | null> {
    if (!(await this.llm.configuredFor(user.userId))) return null;
    if (!(await this.llm.allowed(user.userId))) {
      this.logger.debug('external provider skipped: no consent');
      return null;
    }

    try {
      // Only names and descriptions go out — never data.
      const tools = this.router.list(user.scopes).map((tool) => ({ name: tool.name, description: tool.description }));
      const choice = await this.llm.chooseToolFor(user.userId, question, tools);
      return choice ?? null;
    } catch (error) {
      // A provider failure is not an answer: keep the local refusal, which is honest.
      // The reason is logged because "the assistant did not understand" and "the
      // provider timed out" look identical to the user and mean different things.
      this.logger.warn(`external provider gave no answer: ${(error as Error).message}`);
      return null;
    }
  }

  /**
   * The provider can only *choose* a tool. A read is executed and formatted here; a
   * write becomes a proposal like every other write, because the model must not be
   * able to act on its own.
   */
  private async applyFallback(
    user: { userId: string; scopes: string[] },
    choice: { tool: string; input: Record<string, unknown> },
    ctx: ToolContext,
    persian: boolean,
  ): Promise<{
    answer: string;
    citations: Array<{ type: 'task' | 'event' | 'note'; id: string; title: string }>;
    proposal: { id: string; summary: string; expires_at: Date; tool: string } | null;
  }> {
    const definition = this.router.list(user.scopes, 'write').find((tool) => tool.name === choice.tool);

    if (definition) {
      try {
        const created = await this.proposals.propose(user.userId, user.scopes, choice.tool, choice.input);
        return {
          answer: persian
            ? 'این را از پرسشت ساختم؛ تا تأیید نکنی چیزی تغییر نمی‌کند.'
            : 'Prepared from your sentence; nothing changes until you approve.',
          citations: [],
          proposal: { id: created.id, summary: created.summary, expires_at: created.expires_at, tool: created.tool },
        };
      } catch {
        return { answer: persian ? 'نتوانستم پیشنهاد بسازم.' : 'Could not prepare the change.', citations: [], proposal: null };
      }
    }

    try {
      const result = await this.router.invoke(choice.tool, choice.input, ctx);
      const formatted = formatRead(choice.tool, result.data, persian);
      return { answer: formatted.answer, citations: formatted.citations, proposal: null };
    } catch {
      return { answer: persian ? 'خواندنش ممکن نشد.' : 'Could not read that.', citations: [], proposal: null };
    }
  }

  /** The best matches for a phrase, highest score first. */
  private resolve(reference: string, tasks: TaskRow[]): Array<{ task: TaskRow; score: number }> {
    if (!reference) return [];
    return tasks
      .map((task) => ({ task, score: matchScore(reference, task.title) }))
      .filter((entry) => entry.score >= MATCH_THRESHOLD)
      .sort((a, b) => b.score - a.score);
  }

  /**
   * One match becomes a proposal; several become a question; none is said plainly.
   * The threshold is deliberately high: proposing a change to the wrong task is
   * worse than asking which one.
   */
  private async decideWrite(
    user: { userId: string; scopes: string[] },
    intent: 'UPDATE_TASK' | 'DELETE_TASK',
    matches: Array<{ task: TaskRow; score: number }>,
    dueDate: string | undefined,
    persian: boolean,
  ): Promise<{
    answer: string;
    citations: Array<{ type: 'task'; id: string; title: string }>;
    proposal: { id: string; summary: string; expires_at: Date; tool: string } | null;
  }> {
    if (matches.length === 0) {
      return {
        answer: persian ? 'کاری با این عنوان پیدا نکردم؛ چیزی تغییر نکرد.' : 'No task matched that; nothing changed.',
        citations: [],
        proposal: null,
      };
    }

    if (matches.length > 1) {
      const top = matches.slice(0, 3);
      const list = top.map((entry, index) => `${index + 1}. «${entry.task.title}»`).join('\n');
      return {
        answer: persian
          ? `چند کار با این عنوان هست:\n${list}\nکدام را منظورت بود؟ عنوانش را دقیق‌تر بنویس.`
          : `Several tasks match:\n${list}\nWhich one did you mean? Be more specific.`,
        citations: top.map((entry) => ({ type: 'task' as const, id: entry.task.id, title: entry.task.title })),
        proposal: null,
      };
    }

    const target = matches[0].task;
    const tool = intent === 'DELETE_TASK' ? 'tasks.delete' : 'tasks.update';
    // `task_title` is display-only: the proposal's sentence must name the task, or
    // the user is approving an eight-character id.
    const input =
      intent === 'DELETE_TASK'
        ? { task_id: target.id, task_title: target.title }
        : { task_id: target.id, task_title: target.title, due_date: dueDate };

    try {
      const created = await this.proposals.propose(user.userId, user.scopes, tool, input);
      return {
        answer: persian
          ? 'این را آماده کردم؛ تا تأیید نکنی چیزی تغییر نمی‌کند.'
          : 'Prepared; nothing changes until you approve.',
        citations: [{ type: 'task', id: target.id, title: target.title }],
        proposal: { id: created.id, summary: created.summary, expires_at: created.expires_at, tool: created.tool },
      };
    } catch (error) {
      const code = error instanceof ToolError ? error.code : 'TOOL_FAILED';
      return {
        answer: persian ? `نتوانستم پیشنهاد بسازم (${code}).` : `Could not prepare the change (${code}).`,
        citations: [],
        proposal: null,
      };
    }
  }


  /** The previous turn's entity, when it is the kind this intent needs. */
  private fromContext(
    context: { last_entity?: { type: string; id: string; title?: string } } | undefined,
    kind: 'task' | 'note' | 'event',
    pool: Array<{ id: string; title: string | null }>,
  ): Array<{ task: TaskRow; score: number }> {
    const last = context?.last_entity;
    if (!last || last.type !== kind) return [];
    // Prefer the row we actually read (it carries the current title); fall back to the
    // hint itself so a pronoun still works when the list did not include it.
    const row = pool.find((entry) => entry.id === last.id);
    return [
      {
        task: {
          id: last.id,
          title: row?.title ?? last.title ?? '',
          status: 'READY',
          due_date: null,
        },
        score: 1,
      },
    ];
  }

  private resolveNotes(reference: string, notes: Array<{ id: string; title: string | null; excerpt: string }>): Array<{ task: TaskRow; score: number }> {
    if (!reference) return [];
    return notes
      .map((note) => ({
        task: { id: note.id, title: note.title ?? note.excerpt.slice(0, 80), status: 'NOTE', due_date: null },
        score: matchScore(reference, `${note.title ?? ''} ${note.excerpt}`),
      }))
      .filter((entry) => entry.score >= MATCH_THRESHOLD)
      .sort((a, b) => b.score - a.score);
  }

  /**
   * Notes follow the same rule as tasks: one match becomes a proposal, several become
   * a question, none is said plainly. A rename needs the new value, and a sentence
   * that does not quote one gets a question instead of a guess.
   */
  private async decideNote(
    user: { userId: string; scopes: string[] },
    intent: 'UPDATE_NOTE' | 'DELETE_NOTE' | 'CONVERT_NOTE',
    matches: Array<{ task: TaskRow; score: number }>,
    target: { new_value?: string } | undefined,
    persian: boolean,
  ): Promise<{
    answer: string;
    citations: Array<{ type: 'note'; id: string; title: string }>;
    proposal: { id: string; summary: string; expires_at: Date; tool: string } | null;
  }> {
    if (matches.length === 0) {
      return {
        answer: persian ? 'یادداشتی با این عنوان پیدا نکردم؛ چیزی تغییر نکرد.' : 'No note matched that; nothing changed.',
        citations: [],
        proposal: null,
      };
    }
    if (matches.length > 1) {
      const top = matches.slice(0, 3);
      return {
        answer: persian
          ? `چند یادداشت با این عنوان هست:\n${top.map((entry, index) => `${index + 1}. «${entry.task.title}»`).join('\n')}\nکدام را منظورت بود؟`
          : `Several notes match:\n${top.map((entry, index) => `${index + 1}. "${entry.task.title}"`).join('\n')}\nWhich one?`,
        citations: top.map((entry) => ({ type: 'note' as const, id: entry.task.id, title: entry.task.title })),
        proposal: null,
      };
    }

    const note = matches[0].task;
    if (intent === 'UPDATE_NOTE' && !target?.new_value) {
      return {
        answer: persian
          ? 'چه چیزی را عوض کنم و به چه؟ مقدار تازه را در گیومه بنویس، مثلاً: عنوانش را به «گزارش هفتگی» تغییر بده.'
          : 'Change what, to what? Put the new value in quotes, e.g. rename it to "weekly report".',
        citations: [{ type: 'note', id: note.id, title: note.title }],
        proposal: null,
      };
    }

    const tool =
      intent === 'DELETE_NOTE' ? 'notes.delete' : intent === 'CONVERT_NOTE' ? 'notes.convert_to_task' : 'notes.update';
    const input =
      intent === 'DELETE_NOTE'
        ? { note_id: note.id, note_title: note.title }
        : intent === 'CONVERT_NOTE'
          ? { note_id: note.id, note_title: note.title }
          : { note_id: note.id, note_title: note.title, title: target?.new_value };

    try {
      const created = await this.proposals.propose(user.userId, user.scopes, tool, input);
      return {
        answer: persian ? 'این را آماده کردم؛ تا تأیید نکنی چیزی تغییر نمی‌کند.' : 'Prepared; nothing changes until you approve.',
        citations: [{ type: 'note', id: note.id, title: note.title }],
        proposal: { id: created.id, summary: created.summary, expires_at: created.expires_at, tool: created.tool },
      };
    } catch (error) {
      const code = error instanceof ToolError ? error.code : 'TOOL_FAILED';
      return {
        answer: persian ? `نتوانستم پیشنهاد بسازم (${code}).` : `Could not prepare the change (${code}).`,
        citations: [],
        proposal: null,
      };
    }
  }


  private resolveEvents(
    reference: string,
    events: Array<{ id: string; title: string; start_at: string; end_at: string }>,
  ): Array<{ task: TaskRow; score: number }> {
    if (!reference) return [];
    return events
      .map((entry) => ({
        task: { id: entry.id, title: entry.title, status: 'EVENT', due_date: entry.start_at },
        score: matchScore(reference, entry.title),
      }))
      .filter((entry) => entry.score >= MATCH_THRESHOLD)
      .sort((a, b) => b.score - a.score);
  }

  /**
   * Events follow the same rule as tasks and notes. A reschedule needs a time; a
   * rename needs a quoted value. Neither is invented.
   */
  private async decideEvent(
    user: { userId: string; scopes: string[] },
    intent: 'UPDATE_EVENT' | 'DELETE_EVENT',
    matches: Array<{ task: TaskRow; score: number }>,
    target: { new_value?: string; due_date?: string; time?: { hour: number; minute: number } } | undefined,
    persian: boolean,
  ): Promise<{
    answer: string;
    citations: Array<{ type: 'event'; id: string; title: string }>;
    proposal: { id: string; summary: string; expires_at: Date; tool: string } | null;
  }> {
    if (matches.length === 0) {
      return {
        answer: persian ? 'رویدادی با این عنوان پیدا نکردم؛ چیزی تغییر نکرد.' : 'No event matched that; nothing changed.',
        citations: [],
        proposal: null,
      };
    }
    if (matches.length > 1) {
      const top = matches.slice(0, 3);
      return {
        answer: persian
          ? `چند رویداد با این عنوان هست:\n${top.map((entry, index) => `${index + 1}. «${entry.task.title}»`).join('\n')}\nکدام را منظورت بود؟`
          : `Several events match:\n${top.map((entry, index) => `${index + 1}. "${entry.task.title}"`).join('\n')}\nWhich one?`,
        citations: top.map((entry) => ({ type: 'event' as const, id: entry.task.id, title: entry.task.title })),
        proposal: null,
      };
    }

    const event = matches[0].task;

    if (intent === 'DELETE_EVENT') {
      try {
        const created = await this.proposals.propose(user.userId, user.scopes, 'events.delete', {
          entry_id: event.id,
          entry_title: event.title,
        });
        return {
          answer: persian ? 'این را آماده کردم؛ تا تأیید نکنی چیزی تغییر نمی‌کند.' : 'Prepared; nothing changes until you approve.',
          citations: [{ type: 'event', id: event.id, title: event.title }],
          proposal: { id: created.id, summary: created.summary, expires_at: created.expires_at, tool: created.tool },
        };
      } catch (error) {
        const code = error instanceof ToolError ? error.code : 'TOOL_FAILED';
        return { answer: persian ? `نتوانستم پیشنهاد بسازم (${code}).` : `Could not prepare the change (${code}).`, citations: [], proposal: null };
      }
    }

    // A reschedule needs a date; the time is optional (the event keeps its hour).
    if (!target?.due_date) {
      return {
        answer: persian ? 'به چه روزی منتقلش کنم؟' : 'Which day should it move to?',
        citations: [{ type: 'event', id: event.id, title: event.title }],
        proposal: null,
      };
    }

    const currentStart = new Date(event.due_date ?? target.due_date);
    const nextStart = new Date(target.due_date);
    nextStart.setHours(target.time?.hour ?? currentStart.getHours(), target.time?.minute ?? currentStart.getMinutes(), 0, 0);
    const durationMs = 60 * 60_000;
    const nextEnd = new Date(nextStart.getTime() + durationMs);

    try {
      const created = await this.proposals.propose(user.userId, user.scopes, 'events.update', {
        entry_id: event.id,
        entry_title: event.title,
        start_at: nextStart.toISOString(),
        end_at: nextEnd.toISOString(),
      });
      return {
        answer: persian ? 'این را آماده کردم؛ تا تأیید نکنی چیزی تغییر نمی‌کند.' : 'Prepared; nothing changes until you approve.',
        citations: [{ type: 'event', id: event.id, title: event.title }],
        proposal: { id: created.id, summary: created.summary, expires_at: created.expires_at, tool: created.tool },
      };
    } catch (error) {
      const code = error instanceof ToolError ? error.code : 'TOOL_FAILED';
      return { answer: persian ? `نتوانستم پیشنهاد بسازم (${code}).` : `Could not prepare the change (${code}).`, citations: [], proposal: null };
    }
  }

  /**
   * Support, not therapy. It names what the data says the user did, offers one small
   * next step, and never diagnoses, never advises on medication, and never claims to
   * treat anything — the product is a planner, and pretending otherwise would be a
   * lie told to someone who is already having a bad day.
   *
   * KAP-5 moved the body into `knowledge/counsel-orchestrator.ts` (`localCounsel`) so
   * the template and the KB-augmented path share one definition: the LLM answer falls
   * back to exactly this text, and two copies would drift.
   */
}