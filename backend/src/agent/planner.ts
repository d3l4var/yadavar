/**
 * A1 — the planner.
 *
 * A1 is a *read-only copilot*: it answers questions about the user's own data and
 * never proposes a change. The planner is the piece that decides which tools a
 * question needs; the router decides whether it may run them.
 *
 * The shipped planner is rule-based and local — no network, no key, no text
 * leaving the server, which is the same promise the P2.6 provider boundary makes.
 * It handles a deliberately small set of question shapes (what is today, what is
 * next, find a note) and says so plainly when a question is outside them, instead
 * of inventing an answer. An external model would implement the same interface and
 * sit behind the same gate; nothing downstream would change.
 *
 * Pure: no I/O, no clock — `now` is passed in.
 */

import { classifyIntent } from './intent';

export interface PlannedCall {
  tool: string;
  input: Record<string, unknown>;
  /** Why this tool — shown to the user in the "what did it read" panel. */
  reason: string;
}

export interface Plan {
  intent:
    | 'TODAY'
    | 'NEXT'
    | 'SEARCH_NOTES'
    | 'OVERVIEW'
    | 'PROPOSE_TASK'
    | 'UPDATE_TASK'
    | 'DELETE_TASK'
    | 'CREATE_NOTE'
    | 'UPDATE_NOTE'
    | 'DELETE_NOTE'
    | 'CONVERT_NOTE'
    | 'PLAN_WEEK'
    | 'CREATE_EVENT'
    | 'UPDATE_EVENT'
    | 'DELETE_EVENT'
    | 'COUNSEL'
    | 'UNSUPPORTED';
  calls: PlannedCall[];
  /** Set when the planner already knows it cannot answer. */
  refusal?: string;
  /**
   * A2 — a write the planner *suggests*. It is never executed here: the service
   * turns it into a proposal, and the user decides. The planner has no path to a
   * handler, which is what keeps "the model cannot act on its own" true.
   */
  proposal?: { tool: string; input: Record<string, unknown>; reason: string };
  /**
   * A3.1 — what the sentence named, when the action needs an existing record. The
   * ask service resolves it against `tasks.list`; the planner never guesses an id.
   */
  target?: {
    reference?: string;
    due_date?: string;
    pronoun?: boolean;
    new_value?: string;
    time?: { hour: number; minute: number };
  };
}

export interface AnswerInput {
  question: string;
  plan: Plan;
  results: Array<{ tool: string; data: unknown; error?: string }>;
  now: Date;
  locale?: 'fa' | 'en';
}

export interface Answer {
  answer: string;
  /** Ids the answer actually refers to, so the UI can link instead of quoting. */
  citations: Array<{ type: 'task' | 'event' | 'note'; id: string; title: string }>;
  /** True when the answer is a template over real data, not a model's prose. */
  deterministic: boolean;
}

export interface Planner {
  readonly name: string;
  plan(question: string, now: Date): Plan;
  answer(input: AnswerInput): Answer;
}

const PERSIAN = /[\u0600-\u06FF]/;
const has = (text: string, words: string[]) => words.some((word) => text.includes(word));

const TODAY_WORDS = ['امروز', 'برنامهٔ امروز', 'برنامه امروز', 'today', "today's"];
const NEXT_WORDS = ['بعدی', 'بعدش', 'اول چه', 'چی کار کنم', 'چه کاری', 'next', 'what should i do', 'first'];
const NOTE_WORDS = ['یادداشت', 'نوت', 'note', 'notes'];
const OVERVIEW_WORDS = ['هفته', 'week', 'خلاصه', 'summary', 'وضعیت', 'status'];
const PROPOSE_WORDS = ['یادم باشه', 'یادم بنداز', 'اضافه کن', 'بساز', 'ثبت کن', 'کار جدید', 'create a task', 'add a task', 'remind me to', 'new task'];

/** Words that carry the request, not the task title. */
const PROPOSE_STOPWORDS = new Set([
  'یادم', 'باشه', 'بنداز', 'اضافه', 'کن', 'کنید', 'بساز', 'ثبت', 'کار', 'جدید', 'یک', 'را', 'که',
  'create', 'add', 'a', 'task', 'remind', 'me', 'to', 'new', 'please',
]);

/** The task title hidden in a request like «یادم باشه فردا گزارش بنویسم». */
export function proposalTitle(question: string): string {
  const tokens = question
    .replace(/[?؟!.،,;:]/g, ' ')
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0 && !PROPOSE_STOPWORDS.has(token.toLowerCase()));
  return tokens.join(' ').trim().slice(0, 200);
}

const startOfDay = (now: Date): Date => {
  const copy = new Date(now);
  copy.setHours(0, 0, 0, 0);
  return copy;
};

const endOfDay = (now: Date): Date => {
  const copy = startOfDay(now);
  copy.setDate(copy.getDate() + 1);
  return copy;
};

/**
 * Words that carry the *question*, not the *thing being searched for*.
 *
 * Token filtering rather than a word-boundary regex: `\b` is defined on ASCII word
 * characters, so a `\b`-anchored pattern silently matches nothing in Persian — the
 * query would then be the whole sentence and the search would find nothing.
 */
const QUERY_STOPWORDS = new Set([
  'یادداشت', 'یادداشت‌ها', 'یادداشتهای', 'نوت', 'یادداشتهایم',
  'پیدا', 'کن', 'کنید', 'جستجو', 'بگرد', 'درباره', 'را', 'از', 'در', 'من', 'مرا', 'چه',
  'note', 'notes', 'find', 'search', 'about', 'show', 'me', 'my',
]);

/** Strips the question words so `notes.search` gets a query, not a sentence. */
export function noteQuery(question: string): string {
  const tokens = question
    .replace(/[?؟!.،,;:]/g, ' ')
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0 && !QUERY_STOPWORDS.has(token.toLowerCase()));
  const query = tokens.join(' ').trim();
  return query.length >= 2 ? query.slice(0, 200) : '';
}

export class RuleBasedPlanner implements Planner {
  readonly name = 'rule-based-v1';

  plan(question: string, now: Date): Plan {
    const text = question.trim().toLowerCase();
    if (text.length < 2) {
      return { intent: 'UNSUPPORTED', calls: [], refusal: 'سؤال کوتاه‌تر از آن است که چیزی از آن برداشت شود.' };
    }

    // A3.1 — the sentence is read before any phrase is matched. A feeling, a delete
    // and a reschedule are recognised here; the four A1 shapes below keep their
    // existing behaviour, which their tests pin.
    const intent = classifyIntent(question, now);

    if (intent.action === 'COUNSEL') {
      // A supportive answer still has to be *true*: read the day and the open work so
      // the reply can name what the user actually did, instead of generic comfort.
      return {
        intent: 'COUNSEL',
        calls: [
          { tool: 'tasks.list', input: { limit: 50 }, reason: 'کارهای باز و انجام‌شده' },
          { tool: 'calendar.entries', input: { start_date: startOfDay(now).toISOString(), end_date: endOfDay(now).toISOString(), limit: 50 }, reason: 'بلوک‌های امروز' },
        ],
      };
    }

    // A3.2 — the same verbs now work on notes, and a pronoun ("این", "it") is a
    // reference to the previous turn. The caller supplies that hint; the planner only
    // records that one is needed, so nothing about the conversation is stored here.
    const PRONOUNS = ['این', 'اینو', 'این را', 'همین', 'it', 'this', 'that'];
    const isPronoun = !intent.extracted.reference && PRONOUNS.some((word) => text.includes(word));

    if (intent.action === 'DELETE' || intent.action === 'UPDATE' || intent.action === 'CONVERT') {
      const noteTarget = intent.entity === 'note';
      const reference = intent.extracted.reference;
      if (!reference && !isPronoun) {
        return { intent: 'UNSUPPORTED', calls: [], refusal: intent.clarification ?? 'کدام مورد را منظورت بود؟' };
      }
      const eventTarget = intent.entity === 'event';
      const listTool = eventTarget ? 'calendar.entries' : noteTarget ? 'notes.list' : 'tasks.list';
      const listInput = eventTarget
        ? {
            start_date: new Date(now.getTime() - 86_400_000).toISOString(),
            end_date: new Date(now.getTime() + 60 * 86_400_000).toISOString(),
            limit: 100,
          }
        : { limit: 50 };
      const target = {
        reference,
        due_date: intent.extracted.due_date,
        ...(isPronoun ? { pronoun: true } : {}),
        ...(intent.extracted.new_value ? { new_value: intent.extracted.new_value } : {}),
        ...(intent.extracted.time ? { time: intent.extracted.time } : {}),
      };
      const read = [{ tool: listTool, input: listInput, reason: 'پیدا کردن موردی که گفتی' }];

      if (intent.action === 'CONVERT') return { intent: 'CONVERT_NOTE', calls: read, target };
      if (eventTarget) {
        return { intent: intent.action === 'DELETE' ? 'DELETE_EVENT' : 'UPDATE_EVENT', calls: read, target };
      }
      if (noteTarget) {
        return { intent: intent.action === 'DELETE' ? 'DELETE_NOTE' : 'UPDATE_NOTE', calls: read, target };
      }
      return { intent: intent.action === 'DELETE' ? 'DELETE_TASK' : 'UPDATE_TASK', calls: read, target };
    }

    if (intent.action === 'PLAN') {
      return {
        intent: 'PLAN_WEEK',
        calls: [],
        proposal: { tool: 'planning.generate', input: { days_ahead: 7 }, reason: 'ساخت برنامه با همان قاعدهٔ اختیار' },
      };
    }

    if (intent.action === 'CREATE' && intent.entity === 'event' && intent.extracted.title) {
      if (!intent.extracted.due_date) {
        return {
          intent: 'UNSUPPORTED',
          calls: [],
          refusal: 'برای ساخت رویداد، تاریخش را هم بگو (مثلاً «فردا ساعت ۱۵»).',
        };
      }
      const start = new Date(intent.extracted.due_date);
      if (intent.extracted.time) {
        start.setHours(intent.extracted.time.hour, intent.extracted.time.minute, 0, 0);
      } else {
        // No time given: the proposal says 09:00–10:00 out loud, so approving it is a
        // decision about a stated assumption rather than a silent one.
        start.setHours(9, 0, 0, 0);
      }
      const end = new Date(start.getTime() + 60 * 60_000);
      return {
        intent: 'CREATE_EVENT',
        calls: [],
        proposal: {
          tool: 'events.create',
          input: { title: intent.extracted.title, start_at: start.toISOString(), end_at: end.toISOString() },
          reason: 'ساخت رویداد از پرسش',
        },
      };
    }

    if (intent.action === 'CREATE' && intent.entity === 'note' && intent.extracted.title) {
      return {
        intent: 'CREATE_NOTE',
        calls: [],
        proposal: { tool: 'notes.create', input: { content: intent.extracted.title }, reason: 'ساخت یادداشت از پرسش' },
      };
    }

    const day = { start_date: startOfDay(now).toISOString(), end_date: endOfDay(now).toISOString(), limit: 50 };

    if (has(text, PROPOSE_WORDS)) {
      const title = proposalTitle(question);
      if (title.length < 2) {
        return { intent: 'PROPOSE_TASK', calls: [], refusal: 'برای ساخت کار، عنوانش را هم بنویس.' };
      }
      return {
        intent: 'PROPOSE_TASK',
        calls: [],
        proposal: { tool: 'tasks.create', input: { title }, reason: 'ساخت کار از پرسش' },
      };
    }

    if (has(text, NOTE_WORDS)) {
      const query = noteQuery(question);
      if (!query) {
        return { intent: 'SEARCH_NOTES', calls: [], refusal: 'برای جستجوی یادداشت، عبارت مشخص‌تری بنویس.' };
      }
      return {
        intent: 'SEARCH_NOTES',
        calls: [{ tool: 'notes.search', input: { query }, reason: 'جستجوی یادداشت‌ها' }],
      };
    }

    if (has(text, TODAY_WORDS)) {
      return {
        intent: 'TODAY',
        calls: [
          { tool: 'calendar.entries', input: day, reason: 'بلوک‌های امروز' },
          { tool: 'tasks.list', input: { limit: 20 }, reason: 'کارهای باز' },
        ],
      };
    }

    if (has(text, NEXT_WORDS)) {
      return {
        intent: 'NEXT',
        calls: [
          { tool: 'tasks.list', input: { limit: 20 }, reason: 'کارهای باز' },
          { tool: 'calendar.entries', input: day, reason: 'جاهای خالی امروز' },
        ],
      };
    }

    if (has(text, OVERVIEW_WORDS)) {
      return {
        intent: 'OVERVIEW',
        calls: [
          { tool: 'tasks.list', input: { limit: 20 }, reason: 'کارهای باز' },
          { tool: 'calendar.entries', input: day, reason: 'بلوک‌های امروز' },
          { tool: 'labels.list', input: {}, reason: 'برچسب‌ها' },
        ],
      };
    }

    // A question the planner does not understand gets an honest "I don't know",
    // not a guess dressed as an answer.
    return {
      intent: 'UNSUPPORTED',
      calls: [],
      refusal:
        'این نسخه فقط «برنامهٔ امروز»، «چه کاری اول؟» و «یادداشت‌ها را بگرد» را می‌فهمد. سؤال را به یکی از این سه شکل بپرس.',
    };
  }

  answer({ question, plan, results, locale }: AnswerInput): Answer {
    const persian = locale ? locale === 'fa' : PERSIAN.test(question);
    const pick = <T>(tool: string): T | undefined => {
      const hit = results.find((entry) => entry.tool === tool && !entry.error);
      return hit ? (hit.data as T) : undefined;
    };

    if (plan.refusal) {
      return { answer: plan.refusal, citations: [], deterministic: true };
    }

    const failed = results.filter((entry) => entry.error);
    // Only a turn that actually tried to read can say reading failed: `0 === 0` used
    // to report "could not read your data" for an intent that calls no tools at all.
    if (results.length > 0 && failed.length === results.length) {
      return {
        answer: persian ? 'خواندن داده‌ها ممکن نشد.' : 'Could not read your data.',
        citations: [],
        deterministic: true,
      };
    }

    const tasks = pick<{ tasks: Array<{ id: string; title: string; status: string; due_date: string | null }> }>('tasks.list')?.tasks ?? [];
    const entries =
      pick<{ entries: Array<{ id: string; title: string; start_at: string; end_at: string }> }>('calendar.entries')?.entries ?? [];
    const notes = pick<{ notes: Array<{ id: string; title: string | null; excerpt: string }> }>('notes.search')?.notes ?? [];

    const citations: Answer['citations'] = [];

    if (plan.intent === 'COUNSEL') {
      return { answer: '', citations: [], deterministic: true };
    }

    if (
      plan.intent === 'UPDATE_TASK' ||
      plan.intent === 'DELETE_TASK' ||
      plan.intent === 'UPDATE_NOTE' ||
      plan.intent === 'DELETE_NOTE' ||
      plan.intent === 'CONVERT_NOTE' ||
      plan.intent === 'CREATE_NOTE' ||
      plan.intent === 'UPDATE_EVENT' ||
      plan.intent === 'DELETE_EVENT' ||
      plan.intent === 'PLAN_WEEK'
    ) {
      // The ask service resolves the reference and writes the sentence; the planner
      // has nothing to add here.
      return { answer: '', citations: [], deterministic: true };
    }

    if (plan.intent === 'PROPOSE_TASK') {
      const failedProposal = results.find((entry) => entry.tool === 'tasks.create' && entry.error);
      if (failedProposal) {
        return {
          answer: persian ? 'پیشنهاد ساخته نشد.' : 'The proposal could not be created.',
          citations: [],
          deterministic: true,
        };
      }
      return {
        answer: persian
          ? 'این را به‌عنوان یک کار پیشنهاد می‌کنم؛ تا تأیید نکنی چیزی ساخته نمی‌شود.'
          : 'I suggest this as a task; nothing is created until you approve it.',
        citations: [],
        deterministic: true,
      };
    }

    if (plan.intent === 'SEARCH_NOTES') {
      if (notes.length === 0) {
        return {
          answer: persian ? 'یادداشتی با این عبارت پیدا نشد (یادداشت‌های خصوصی در جستجو نمی‌آیند).' : 'No note matched (private notes are excluded).',
          citations: [],
          deterministic: true,
        };
      }
      notes.forEach((note) => citations.push({ type: 'note', id: note.id, title: note.title ?? note.excerpt.slice(0, 40) }));
      const lines = notes.map((note) => `• ${note.title ?? note.excerpt.slice(0, 60)}`).join('\n');
      return {
        answer: persian ? `${notes.length} یادداشت پیدا شد:\n${lines}` : `${notes.length} note(s) found:\n${lines}`,
        citations,
        deterministic: true,
      };
    }

    const openTasks = tasks.filter((task) => task.status !== 'COMPLETED' && task.status !== 'CANCELLED');
    const parts: string[] = [];

    if (entries.length) {
      const times = entries
        .slice(0, 6)
        .map((entry) => `${new Date(entry.start_at).toLocaleTimeString(persian ? 'fa-IR' : 'en-GB', { hour: '2-digit', minute: '2-digit' })} ${entry.title}`)
        .join('، ');
      parts.push(persian ? `امروز ${entries.length} بلوک داری: ${times}.` : `You have ${entries.length} block(s) today: ${times}.`);
      entries.slice(0, 6).forEach((entry) => citations.push({ type: 'event', id: entry.id, title: entry.title }));
    } else {
      parts.push(persian ? 'امروز بلوکی در تقویم نیست.' : 'Nothing on the calendar today.');
    }

    if (openTasks.length) {
      const top = openTasks.slice(0, 3);
      parts.push(
        persian
          ? `${openTasks.length} کار باز داری؛ سه مورد اول: ${top.map((task) => task.title).join('، ')}.`
          : `${openTasks.length} open task(s); first three: ${top.map((task) => task.title).join(', ')}.`,
      );
      top.forEach((task) => citations.push({ type: 'task', id: task.id, title: task.title }));
    } else {
      parts.push(persian ? 'کار بازی نداری.' : 'No open tasks.');
    }

    if (plan.intent === 'NEXT' && openTasks.length) {
      parts.push(persian ? `پیشنهاد: «${openTasks[0].title}» را اول بردار.` : `Suggestion: start with “${openTasks[0].title}”.`);
    }

    return { answer: parts.join(' '), citations, deterministic: true };
  }
}