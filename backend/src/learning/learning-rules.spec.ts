import { pickLessons, LEARNING_MAX_LESSONS, type LessonSignals } from './learning-rules';

/** A-009 — lesson selection is pure: signals in, at most two lessons out. */

const signals = (over: Partial<LessonSignals> = {}): LessonSignals => ({
  kinds: [],
  energy: null,
  open_task_count: 10,
  ...over,
});

describe('pickLessons', () => {
  it('gives a brand-new account the tour, not a lesson about its day', () => {
    const lessons = pickLessons(signals({ open_task_count: 0 }));
    expect(lessons.map((item) => item.topic)).toEqual(['first_steps']);
    expect(lessons[0].title_key).toBe('learning.lessons.first_steps.title');
    expect(lessons[0].action_path).toBe('/tasks');
  });

  it('teaches overload first when the plan asks for more than the day has', () => {
    const lessons = pickLessons(signals({ kinds: ['OVERLOAD', 'OVERDUE_TASKS'] }));
    expect(lessons.map((item) => item.topic)).toEqual(['overload', 'overdue']);
    expect(lessons[0].step_key).toBe('learning.lessons.overload.step');
  });

  it('never returns more than the cap, and never repeats a topic', () => {
    const lessons = pickLessons(signals({ kinds: ['OVERLOAD', 'MISSED_BLOCK', 'CAPACITY_DROP', 'OVERDUE_TASKS', 'UNPLANNED_TIME'] }));
    expect(lessons).toHaveLength(LEARNING_MAX_LESSONS);
    expect(new Set(lessons.map((item) => item.topic)).size).toBe(lessons.length);
  });

  it('stays quiet when the day is fine and the account has seen enough', () => {
    expect(pickLessons(signals())).toEqual([]);
  });

  it('adds the low-energy lesson from the check-in when nothing stronger is there', () => {
    const lessons = pickLessons(signals({ energy: 'LOW' }));
    expect(lessons.map((item) => item.topic)).toEqual(['low_energy']);
    expect(lessons[0].action_path).toBe('/?checkin=1');
  });

  it('does not repeat low_energy when CAPACITY_DROP already chose it', () => {
    const lessons = pickLessons(signals({ kinds: ['CAPACITY_DROP'], energy: 'LOW' }));
    expect(lessons.map((item) => item.topic)).toEqual(['low_energy']);
  });
});
