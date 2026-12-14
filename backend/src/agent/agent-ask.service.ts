import { Injectable } from '@nestjs/common';
import { AgentRunService } from './agent-run.service';
import { ToolRouterService } from './tool-router.service';
import { ToolError } from './tool-contract';
import { RuleBasedPlanner, type Planner } from './planner';
import { AgentProposalsService } from './agent-proposals.service';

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

@Injectable()
export class AgentAskService {
  private readonly planner: Planner = new RuleBasedPlanner();

  constructor(
    private readonly router: ToolRouterService,
    private readonly runs: AgentRunService,
    private readonly proposals: AgentProposalsService,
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
  ) {
    const trimmed = (question ?? '').trim().slice(0, MAX_QUESTION);
    const now = new Date();
    const plan = this.planner.plan(trimmed, now);
    const persian = locale ? locale === 'fa' : /[\u0600-\u06FF]/.test(trimmed);

    const ctx = await this.runs.begin(user.userId, user.scopes, undefined, `ask: ${trimmed.slice(0, 120)}`);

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
      const outcome = this.counsel(tasks, entries, persian);
      answerText = outcome.answer;
      citations = outcome.citations;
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

    const answer = this.planner.answer({ question: trimmed, plan, results, now, locale });
    const text =
      answerText ?? (proposal ? `${answer.answer}\n\n${persian ? 'پیشنهاد' : 'Proposed'}: ${proposal.summary}` : answer.answer);

    await this.runs.finish(ctx.runId, 'COMPLETED');

    return {
      run_id: ctx.runId,
      correlation_id: ctx.correlationId,
      planner: this.planner.name,
      intent: plan.intent,
      answer: text,
      citations: citations.length ? citations : answer.citations,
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
    };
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
   */
  private counsel(
    tasks: TaskRow[],
    entries: Array<{ id: string; title: string; start_at: string }>,
    persian: boolean,
  ): { answer: string; citations: Array<{ type: 'task' | 'event'; id: string; title: string }> } {
    const done = tasks.filter((task) => task.status === 'COMPLETED');
    const open = tasks.filter((task) => task.status !== 'COMPLETED' && task.status !== 'CANCELLED');
    const citations: Array<{ type: 'task' | 'event'; id: string; title: string }> = [];

    const parts: string[] = [];
    if (done.length) {
      const named = done.slice(0, 3);
      parts.push(
        persian
          ? `این‌ها را تمام کرده‌ای: ${named.map((task) => `«${task.title}»`).join('، ')}.`
          : `You finished these: ${named.map((task) => `"${task.title}"`).join(', ')}.`,
      );
      named.forEach((task) => citations.push({ type: 'task', id: task.id, title: task.title }));
    }
    if (entries.length) {
      parts.push(persian ? `امروز ${entries.length} بلوک داشتی.` : `You had ${entries.length} block(s) today.`);
    }
    if (open.length) {
      const first = open[0];
      parts.push(
        persian
          ? `اگر انرژی هست، فقط اولی را بردار: «${first.title}». اگر نیست، اشکالی ندارد — فردا هم هست.`
          : `If there is energy, take only the first: "${first.title}". If not, that is fine — tomorrow exists.`,
      );
      citations.push({ type: 'task', id: first.id, title: first.title });
    } else {
      parts.push(persian ? 'کار بازی نداری.' : 'Nothing open.');
    }

    parts.push(
      persian
        ? 'من برنامه‌ریزم، نه درمانگر؛ اگر حال سختی داری، صحبت با یک مشاور واقعی کمک بیشتری می‌کند.'
        : 'I am a planner, not a therapist; if this feels heavy, talking to a real counsellor helps more.',
    );

    return { answer: parts.join(' '), citations };
  }
}