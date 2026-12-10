/**
 * P2.6 — the first line of defence: decide, before any work happens, whether a
 * note may be analysed at all.
 *
 * The database trigger (`trg_check_note_privacy`) and the `notes_ai_processable`
 * view are lines two and three. This one is the only one that can explain *why*
 * something was refused, so it returns a reason instead of a boolean.
 *
 * Pure: no database, no clock, no provider.
 */

export type DenyReason = 'NO_CONSENT' | 'NOTE_PRIVATE' | 'NOTE_OPT_OUT' | 'NOTE_ARCHIVED';

export interface NotePrivacy {
  privacy_level: string;
  ai_analysis_enabled: boolean;
  archived_at?: Date | string | null;
}

export interface AiConsent {
  enabled: boolean;
}

export type PrivacyDecision = { allowed: true } | { allowed: false; reason: DenyReason };

/**
 * Consent comes first: without it nothing is analysed, whatever the note says.
 * A PRIVATE note is reported as PRIVATE rather than as an opt-out, because that
 * is the fact the user can act on.
 */
export function canProcess(note: NotePrivacy | null | undefined, consent: AiConsent | null | undefined): PrivacyDecision {
  if (!consent?.enabled) return { allowed: false, reason: 'NO_CONSENT' };
  if (!note) return { allowed: false, reason: 'NOTE_PRIVATE' };
  if (note.privacy_level === 'PRIVATE') return { allowed: false, reason: 'NOTE_PRIVATE' };
  if (note.ai_analysis_enabled === false) return { allowed: false, reason: 'NOTE_OPT_OUT' };
  if (note.archived_at) return { allowed: false, reason: 'NOTE_ARCHIVED' };
  return { allowed: true };
}

/** One sentence a human can read, in the API's own words. */
export const denyMessage = (reason: DenyReason): string => {
  switch (reason) {
    case 'NO_CONSENT':
      return 'AI analysis is off for this account';
    case 'NOTE_PRIVATE':
      return 'Private notes are never analysed';
    case 'NOTE_OPT_OUT':
      return 'AI analysis is disabled for this note';
    case 'NOTE_ARCHIVED':
      return 'Archived notes are not analysed';
    default:
      return 'AI analysis is not allowed';
  }
};
