/**
 * P2.6 — the provider boundary.
 *
 * Everything the product promises about AI privacy depends on *where the text
 * goes*. The default provider is local and deterministic: no network call, no
 * API key, no text leaving the server. An external provider would implement the
 * same interface and sit behind the same gate — swapping it is one file, not a
 * rewrite, and the gate already exists before anyone plugs a vendor in.
 *
 * Pure: no I/O, no clock.
 */

export type AnalysisType = 'SUMMARY' | 'SUGGESTED_LABELS' | 'SUGGESTED_ACTIONS';

export interface AnalyzeInput {
  text: string;
  title?: string | null;
  type: AnalysisType;
}

export interface AnalyzeOutput {
  result: Record<string, unknown>;
  /** 0..1 — how much of the answer is actually supported by the text. */
  confidence: number;
}

export interface AiProvider {
  readonly name: string;
  analyze(input: AnalyzeInput): AnalyzeOutput;
}

/** Persian + English function words; they would dominate any frequency count. */
const STOPWORDS = new Set([
  'و', 'در', 'به', 'از', 'که', 'این', 'آن', 'را', 'با', 'برای', 'است', 'هست', 'شد', 'شده', 'می', 'هم', 'تا', 'بر', 'یک',
  'اما', 'یا', 'اگر', 'چون', 'پس', 'چه', 'همه', 'هر', 'بود', 'کرد', 'کن', 'شود', 'دارد', 'دارم', 'نیست', 'خود', 'ما', 'من', 'تو',
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'are', 'was', 'were', 'it', 'this', 'that', 'with',
  'as', 'at', 'by', 'be', 'from', 'but', 'not', 'have', 'has', 'had', 'i', 'we', 'you', 'my', 'our',
]);

/** Themes the product already speaks about; a label is only suggested when the
 *  text actually contains one of its words. */
const THEMES: Array<{ label: string; words: string[] }> = [
  { label: 'کار', words: ['کار', 'پروژه', 'جلسه', 'تیم', 'دفتر', 'مشتری', 'گزارش', 'work', 'project', 'meeting', 'client'] },
  { label: 'سلامتی', words: ['ورزش', 'خواب', 'دکتر', 'دارو', 'تمرین', 'پیاده', 'سلامت', 'health', 'sleep', 'doctor', 'gym'] },
  { label: 'مالی', words: ['پول', 'هزینه', 'صورتحساب', 'خرید', 'بودجه', 'قسط', 'money', 'budget', 'invoice', 'bill', 'pay'] },
  { label: 'خانه', words: ['خانه', 'خرید خانه', 'نظافت', 'آشپزی', 'ظرف', 'لباس', 'home', 'clean', 'cook', 'laundry'] },
  { label: 'مطالعه', words: ['کتاب', 'مطالعه', 'درس', 'آموزش', 'مقاله', 'کورس', 'book', 'read', 'study', 'course', 'article'] },
  { label: 'سفر', words: ['سفر', 'بلیت', 'هتل', 'پرواز', 'چمدان', 'trip', 'travel', 'flight', 'hotel'] },
  { label: 'ایده', words: ['ایده', 'فکر', 'طرح', 'نوشتن', 'طراحی', 'idea', 'draft', 'design', 'brainstorm'] },
];

const ACTION_MARKERS = ['باید', 'لازم است', 'یادم باشد', 'فراموش نکن', 'انجام بده', 'تماس بگیر', 'todo', 'must', 'need to', 'remember to', 'call ', 'send '];

const sentences = (text: string): string[] =>
  text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?؟…])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);

const words = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 2 && !STOPWORDS.has(word));

/** Extractive summary: the sentences that carry the most of the text's own
 *  vocabulary, kept in their original order. Nothing is invented. */
function summarize(text: string): { summary: string; coverage: number } {
  const all = sentences(text);
  if (!all.length) return { summary: '', coverage: 0 };

  const frequency = new Map<string, number>();
  for (const word of words(text)) frequency.set(word, (frequency.get(word) ?? 0) + 1);

  const scored = all.map((sentence, index) => {
    const tokens = words(sentence);
    const score = tokens.reduce((total, token) => total + (frequency.get(token) ?? 0), 0) / Math.max(1, tokens.length);
    return { sentence, index, score };
  });

  const keep = Math.min(3, all.length);
  const chosen = [...scored].sort((a, b) => b.score - a.score).slice(0, keep).sort((a, b) => a.index - b.index);
  const summary = chosen.map((entry) => entry.sentence).join(' ');
  // Coverage: how much of the original text the summary keeps.
  return { summary, coverage: Math.min(1, summary.length / Math.max(1, text.trim().length)) };
}

function suggestLabels(text: string): { labels: string[]; confidence: number } {
  const haystack = text.toLowerCase();
  const labels = THEMES.filter((theme) => theme.words.some((word) => haystack.includes(word))).map((theme) => theme.label);
  // Two independent themes is as sure as this method gets.
  return { labels, confidence: labels.length ? Math.min(0.9, 0.5 + labels.length * 0.15) : 0.2 };
}

function suggestActions(text: string): { actions: string[]; confidence: number } {
  const actions = sentences(text).filter((sentence) => ACTION_MARKERS.some((marker) => sentence.toLowerCase().includes(marker)));
  return { actions: actions.slice(0, 5), confidence: actions.length ? 0.7 : 0.2 };
}

export class LocalExtractiveProvider implements AiProvider {
  readonly name = 'local-extractive';

  analyze(input: AnalyzeInput): AnalyzeOutput {
    const text = `${input.title ? `${input.title}. ` : ''}${input.text}`.trim();

    switch (input.type) {
      case 'SUGGESTED_LABELS': {
        const { labels, confidence } = suggestLabels(text);
        return { result: { labels, method: 'keyword-themes' }, confidence };
      }
      case 'SUGGESTED_ACTIONS': {
        const { actions, confidence } = suggestActions(text);
        return { result: { actions, method: 'imperative-sentences' }, confidence };
      }
      case 'SUMMARY':
      default: {
        const { summary, coverage } = summarize(text);
        return {
          result: { summary, sentences: sentences(text).length, method: 'extractive' },
          // An extractive summary is only as good as how much it keeps: a
          // three-sentence note summarised by three sentences says nothing.
          confidence: summary ? Number(Math.min(0.9, 0.3 + coverage * 0.6).toFixed(2)) : 0,
        };
      }
    }
  }
}
