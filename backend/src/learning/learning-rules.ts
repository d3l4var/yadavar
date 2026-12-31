/**
 * A-009 — Learning Center. Short, practical lessons offered at the moment of
 * need: the lesson is chosen from what the day is actually showing (an
 * overloaded plan, a block that passed, low energy, overdue work, free time),
 * never from a fixed curriculum. Pure functions: the service gathers signals,
 * these decide what to teach.
 *
 * The tone rule of the product applies here too: a lesson explains, it never
 * scolds and never diagnoses.
 */

export type LessonTopic =
  | 'first_steps'
  | 'overload'
  | 'missed_block'
  | 'low_energy'
  | 'overdue'
  | 'unplanned_time';

export interface Lesson {
  /** Stable id — the topic itself. */
  id: LessonTopic;
  topic: LessonTopic;
  /** i18n keys — the UI never renders raw English. */
  title_key: string;
  body_key: string;
  step_key: string;
  /** Where the lesson's one step is actually done. */
  action_path: string;
  /** Reading time, in minutes. */
  minutes: number;
}

export interface LessonSignals {
  /** Disruption kinds detected for today (planning/disruption.ts). */
  kinds: string[];
  energy: string | null;
  /** Open tasks the user has — a brand-new account gets the tour first. */
  open_task_count: number;
}

export const LEARNING_MAX_LESSONS = 2;
/** Below this many open tasks the account still needs the tour, not a lesson. */
export const FIRST_STEPS_BELOW_TASKS = 3;

const lesson = (topic: LessonTopic, action_path: string): Lesson => ({
  id: topic,
  topic,
  title_key: `learning.lessons.${topic}.title`,
  body_key: `learning.lessons.${topic}.body`,
  step_key: `learning.lessons.${topic}.step`,
  action_path,
  minutes: 1,
});

/**
 * Which lesson each disruption kind maps to. Order is priority: the first
 * signal that matches wins the first slot.
 */
const SIGNAL_LESSONS: Array<{ kind: string; topic: LessonTopic; action_path: string }> = [
  { kind: 'OVERLOAD', topic: 'overload', action_path: '/tasks' },
  { kind: 'MISSED_BLOCK', topic: 'missed_block', action_path: '/calendar' },
  { kind: 'CAPACITY_DROP', topic: 'low_energy', action_path: '/?checkin=1' },
  { kind: 'OVERDUE_TASKS', topic: 'overdue', action_path: '/tasks' },
  { kind: 'UNPLANNED_TIME', topic: 'unplanned_time', action_path: '/calendar' },
];

export function pickLessons(signals: LessonSignals): Lesson[] {
  const picked: Lesson[] = [];

  if (signals.open_task_count < FIRST_STEPS_BELOW_TASKS) {
    picked.push(lesson('first_steps', '/tasks'));
  }

  for (const signal of SIGNAL_LESSONS) {
    if (picked.length >= LEARNING_MAX_LESSONS) break;
    if (!signals.kinds.includes(signal.kind)) continue;
    if (picked.some((item) => item.topic === signal.topic)) continue;
    picked.push(lesson(signal.topic, signal.action_path));
  }

  // Low energy without a capacity drop is still worth one sentence — but only
  // when there is room and nothing stronger already took the slot.
  if (picked.length < LEARNING_MAX_LESSONS && signals.energy === 'LOW' && !picked.some((item) => item.topic === 'low_energy')) {
    picked.push(lesson('low_energy', '/?checkin=1'));
  }

  return picked.slice(0, LEARNING_MAX_LESSONS);
}
