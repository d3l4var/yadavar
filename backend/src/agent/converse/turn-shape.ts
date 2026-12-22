/**
 * Converse — the shape of a turn, read locally.
 *
 * Three things the assistant used to be blind to:
 *
 *   * one sentence with several requests ("کارهامو ببین و فردا هم برنامهم رو نشون بده")
 *     → `multi_request` and `requests >= 2`;
 *   * one request spread over several sentences → `continuation` (the client sends
 *     its recent turns as `history`; the server stores none of it);
 *   * a sentence with no request that wants a reply → `companionship`, which is
 *     where "put this in a note" becomes a button instead of an assumption.
 *
 * Pure and deterministic: no network, no clock. Nothing here writes anything;
 * the client uses `kind`, and a write still needs the user's click on
 * `POST /agent/notes/capture`.
 */

import { COUNSEL_WORDS } from '../intent';

export type TurnKind = 'single_request' | 'multi_request' | 'continuation' | 'companionship';

export interface TurnHistoryEntry {
  role: 'user' | 'assistant';
  text: string;
}

export interface TurnShape {
  kind: TurnKind;
  /** How many independent requests the message carries (0 when it is not a request). */
  requests: number;
  continuation: boolean;
  companionship: boolean;
}

/** Imperatives that ask the assistant to do something, longest forms first. */
const REQUEST_VERBS_FA =
  /(?:نشونم\s*بده|نشانم\s*بده|برنامه‌?ریزی\s*کن|یادآوری\s*کن|یادم\s*بیار|تغییر\s*بده|اضافه\s*کن|حذف\s*کن|ثبت\s*کن|چک\s*کن|گزارش\s*بده|باز\s*کن|برنامه\s*بده|ببین|بساز|بسازم|بگو|بنویس|بیاور|بیار|بفرست|بگذار|بذار|بزن|بشمار|عوض\s*کن|بده)/g;

const REQUEST_VERBS_EN =
  /\b(?:list|show|create|add|remind|plan|make|delete|update|find|search|tell|give|put|book|schedule|set)\b/gi;

const QUESTION = /[?؟]/g;

const CONTINUATION_START = /^(?:یعنی|منظورم|همون|اونم|اونو|اینو|اون\s+رو\s+هم|باز|ادامه|راستی|ضمناً|بعد|و\s+اون)/;
const CONTINUATION_REF = /(?:همون\s+که\s+گفتم|قبلاً\s+گفتم|مثل\s+قبل|ادامش|همون\s+رو)/;
const PRONOUN = /(?:^|\s)(?:اون|این|اونو|اینو|همون)(?:\s|$)/;
const COMPANIONSHIP =
  /(?:حالم|دلم|احساسم|خسته‌?ام|بی‌?حوصله|غمگین|ناراحتم|استرس|اضطراب|تنهام|دلگیر|اعصابم|خوشحالم|ذوق|حوصله‌?ام|i\s+feel|i'?m\s+(?:sad|tired|lonely|anxious|overwhelmed)|feeling)/i;

function countMatches(text: string, pattern: RegExp): number {
  return (text.match(pattern) ?? []).length;
}

/** One request per imperative verb, or a bare question = one request. */
export function countRequests(text: string): number {
  const verbs = countMatches(text, REQUEST_VERBS_FA) + countMatches(text, REQUEST_VERBS_EN);
  if (verbs > 0) return verbs;
  return countMatches(text, QUESTION) > 0 ? 1 : 0;
}

export function analyzeTurn(message: string, history: TurnHistoryEntry[] = []): TurnShape {
  const text = (message ?? '').replace(/\s+/g, ' ').trim();
  const requests = countRequests(text);

  const recentUser = history.filter((turn) => turn.role === 'user').slice(-2);
  const historyHadRequest = recentUser.some((turn) => countRequests(turn.text) > 0);
  const short = text.split(' ').length <= 8;

  const continuationCue = CONTINUATION_START.test(text) || CONTINUATION_REF.test(text);
  const continuation =
    requests === 0
      ? continuationCue || (historyHadRequest && short && PRONOUN.test(text))
      : continuationCue && PRONOUN.test(text) && historyHadRequest;

  const companionship =
    requests === 0 && (COMPANIONSHIP.test(text) || COUNSEL_WORDS.some((word) => text.includes(word)));

  const kind: TurnKind =
    requests >= 2
      ? 'multi_request'
      : continuation
        ? 'continuation'
        : companionship
          ? 'companionship'
          : 'single_request';

  return { kind, requests, continuation, companionship };
}
