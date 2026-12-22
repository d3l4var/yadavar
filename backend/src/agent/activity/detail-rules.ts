/**
 * Detail rules — which main details each entity still lacks.
 *
 * These mirror the fields the manual forms ask for (Tasks drawer, EventFields,
 * the note form). Everything is pure: callers pass the entity's relevant
 * columns and get back an ordered list of gaps; the first three are the ones worth
 * asking about.
 */

export type GapField =
  | 'when'
  | 'duration'
  | 'energy'
  | 'priority'
  | 'context'
  | 'title'
  | 'folder'
  | 'location'
  | 'description';

export type GapKind = 'date' | 'enum' | 'number' | 'text' | 'folder';

export interface GapCandidate {
  field: GapField;
  question_key: string;
  kind: GapKind;
  options?: string[];
}

export const ENERGY_OPTIONS = ['LOW', 'MEDIUM', 'HIGH'];
export const PRIORITY_OPTIONS = ['LOW', 'MEDIUM', 'HIGH'];
export const DURATION_OPTIONS = ['15', '30', '45', '60', '120'];

/** At most this many questions per entity — a form, not an interrogation. */
export const MAX_GAPS_PER_ENTITY = 3;

export interface TaskGapInput {
  due_date: Date | string | null;
  scheduled_slot_id: string | null;
  estimated_duration_minutes: number | null;
  energy_level: string | null;
  user_priority: string | null;
  context: string | null;
}

export function taskGaps(task: TaskGapInput): GapCandidate[] {
  const gaps: GapCandidate[] = [];
  // «چه زمانی» is one question covering both scheduling modes: a due date or a
  // calendar block (PR #92).
  if (!task.due_date && !task.scheduled_slot_id) {
    gaps.push({ field: 'when', question_key: 'agent.gapWhen', kind: 'date' });
  }
  if (task.estimated_duration_minutes == null) {
    gaps.push({ field: 'duration', question_key: 'agent.gapDuration', kind: 'number', options: DURATION_OPTIONS });
  }
  if (!task.energy_level) {
    gaps.push({ field: 'energy', question_key: 'agent.gapEnergy', kind: 'enum', options: ENERGY_OPTIONS });
  }
  if (!task.user_priority) {
    gaps.push({ field: 'priority', question_key: 'agent.gapPriority', kind: 'enum', options: PRIORITY_OPTIONS });
  }
  if (!task.context) {
    gaps.push({ field: 'context', question_key: 'agent.gapContext', kind: 'text' });
  }
  return gaps.slice(0, MAX_GAPS_PER_ENTITY);
}

export interface NoteGapInput {
  title: string | null;
  folder_id: string | null;
}

export function noteGaps(note: NoteGapInput): GapCandidate[] {
  const gaps: GapCandidate[] = [];
  if (!note.title || !note.title.trim()) {
    gaps.push({ field: 'title', question_key: 'agent.gapTitle', kind: 'text' });
  }
  if (!note.folder_id) {
    gaps.push({ field: 'folder', question_key: 'agent.gapFolder', kind: 'folder' });
  }
  return gaps.slice(0, MAX_GAPS_PER_ENTITY);
}

export interface EntryGapInput {
  entry_type: string;
  description: string | null;
  location: string | null;
}

export function entryGaps(entry: EntryGapInput): GapCandidate[] {
  const gaps: GapCandidate[] = [];
  const commitment = entry.entry_type === 'FIXED_COMMITMENT' || entry.entry_type === 'SHARED_COMMITMENT';
  if (commitment && !entry.location) {
    gaps.push({ field: 'location', question_key: 'agent.gapLocation', kind: 'text' });
  }
  if (!entry.description || !entry.description.trim()) {
    gaps.push({ field: 'description', question_key: 'agent.gapDescription', kind: 'text' });
  }
  return gaps.slice(0, MAX_GAPS_PER_ENTITY);
}

/** The shape of the answer for a field: used by the API to tell the UI what to render. */
export const GAP_SPECS: Record<GapField, { kind: GapKind; options?: string[] }> = {
  when: { kind: 'date' },
  duration: { kind: 'number', options: DURATION_OPTIONS },
  energy: { kind: 'enum', options: ENERGY_OPTIONS },
  priority: { kind: 'enum', options: PRIORITY_OPTIONS },
  context: { kind: 'text' },
  title: { kind: 'text' },
  folder: { kind: 'folder' },
  location: { kind: 'text' },
  description: { kind: 'text' },
};
