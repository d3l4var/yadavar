/**
 * Brain Dump parsing (F02).
 *
 * The user empties their head line by line; the system proposes one item per
 * line and guesses whether it is an action (task) or a thought (note). Nothing
 * is created until the user confirms the preview.
 */
export type DumpItemType = 'task' | 'note';

export interface DumpLine {
  index: number;
  text: string;
  suggested_type: DumpItemType;
  estimated_duration_minutes: number | null;
}

const BULLET = /^(?:[-*•–—]|\d+[.)])\s+/;

/** Strips list markers while leaving meaningful leading numbers alone. */
function cleanLine(raw: string): string {
  return raw.replace(BULLET, '').trim();
}

/**
 * Short, imperative-looking lines are actions; questions, headings and long
 * sentences are thoughts. Deterministic on purpose (ADR-005: no external AI).
 */
export function suggestType(text: string): DumpItemType {
  const value = text.trim();
  if (!value) return 'note';
  if (/[?؟]\s*$/.test(value)) return 'note';
  if (/^#/.test(value) || /^یادداشت\s*:/.test(value)) return 'note';
  if (value.length > 90) return 'note';
  return 'task';
}

/** Rough duration hint for common errands; null means "unknown". */
export function suggestDuration(text: string): number | null {
  if (/تماس|زنگ|پیام|ایمیل|پاسخ/.test(text)) return 5;
  if (/خرید|فروشگاه|سوپرمارکت/.test(text)) return 30;
  if (/مرور|بررسی|خواندن|مطالعه/.test(text)) return 20;
  return null;
}

export function parseBrainDump(content: string, maxItems = 50): DumpLine[] {
  const seen = new Set<string>();
  const out: DumpLine[] = [];
  for (const raw of content.split(/\r?\n/)) {
    const text = cleanLine(raw);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const suggested_type = suggestType(text);
    out.push({
      index: out.length,
      text,
      suggested_type,
      estimated_duration_minutes: suggested_type === 'task' ? suggestDuration(text) : null,
    });
    if (out.length >= maxItems) break;
  }
  return out;
}
