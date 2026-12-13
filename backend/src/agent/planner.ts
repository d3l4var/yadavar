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

export interface PlannedCall {
  tool: string;
  input: Record<string, unknown>;
  /** Why this tool — shown to the user in the "what did it read" panel. */
  reason: string;
}

export interface Plan {
  intent: 'TODAY' | 'NEXT' | 'SEARCH_NOTES' | 'OVERVIEW' | 'UNSUPPORTED';
  calls: PlannedCall[];
  /** Set when the planner already knows it cannot answer. */
  refusal?: string;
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

    const day = { start_date: startOfDay(now).toISOString(), end_date: endOfDay(now).toISOString(), limit: 50 };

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
    if (failed.length === results.length) {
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