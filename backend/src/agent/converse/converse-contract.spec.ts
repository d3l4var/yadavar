import {
  partitionSteps,
  sanitizeHistory,
  validateComposedAnswer,
  templateTurnAnswer,
  MAX_HISTORY_TURNS,
  MAX_HISTORY_TEXT,
  type ConverseStep,
  type HistoryTurn,
} from './converse-contract';

describe('converse contract (A4)', () => {
  const kinds = new Map<string, 'read' | 'write'>([
    ['tasks.list', 'read'],
    ['calendar.entries', 'read'],
    ['tasks.create', 'write'],
    ['notes.create', 'write'],
  ]);

  it('drops a tool the registry does not know and counts it', () => {
    const steps: ConverseStep[] = [
      { tool: 'tasks.list', input: {} },
      { tool: 'tasks.delete_all', input: {} },
    ];

    const split = partitionSteps(steps, kinds);

    expect(split.reads.map((step) => step.tool)).toEqual(['tasks.list']);
    expect(split.writes).toEqual([]);
    expect(split.dropped).toBe(1);
  });

  it('caps the step list and the writes per turn', () => {
    const many: ConverseStep[] = Array.from({ length: 9 }, (_, index) => ({
      tool: index < 5 ? 'tasks.list' : 'tasks.create',
      input: {},
    }));

    const split = partitionSteps(many, kinds);

    expect(split.reads.length + split.writes.length).toBeLessThanOrEqual(9);
    expect(split.writes.length).toBeLessThanOrEqual(3);
  });

  it('keeps the last six history turns and caps each text', () => {
    const history: HistoryTurn[] = Array.from({ length: 9 }, (_, index) => ({
      role: index % 2 === 0 ? 'user' : 'assistant',
      text: `turn-${index}-${'x'.repeat(400)}`,
    }));

    const sanitized = sanitizeHistory(history);

    expect(sanitized).toHaveLength(MAX_HISTORY_TURNS);
    expect(sanitized[0].text.startsWith('turn-3')).toBe(true);
    expect(sanitized.every((turn) => turn.text.length <= MAX_HISTORY_TEXT)).toBe(true);
    expect(sanitizeHistory(undefined)).toEqual([]);
  });

  it('accepts plain prose and refuses fences, payloads and empty text', () => {
    expect(validateComposedAnswer('سه کار باز داری.')).toBe('سه کار باز داری.');
    expect(validateComposedAnswer('```json\n{"mode":"ANSWER"}\n```')).toBeNull();
    expect(validateComposedAnswer('{"mode":"ANSWER","reply":"hi"}')).toBeNull();
    expect(validateComposedAnswer('')).toBeNull();
    expect(validateComposedAnswer(null)).toBeNull();
    expect(validateComposedAnswer('x'.repeat(1_201))).toBeNull();
  });

  it('builds the template answer from what actually happened', () => {
    const withReads = templateTurnAnswer(['سه کار باز: «الف».'], [{ summary: 'ساخت کار' }], true);
    expect(withReads).toContain('سه کار باز');
    expect(withReads).toContain('1 تغییر آمادهٔ تأیید');

    const english = templateTurnAnswer([], [{ summary: 'create' }], false);
    expect(english).toContain('1 change(s) await approval');

    expect(templateTurnAnswer([], [], true)).toBe('چیزی برای نشان دادن پیدا نکردم.');
  });
});
