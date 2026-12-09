import { parseBrainDump, suggestDuration, suggestType } from './brain-dump';

describe('brain dump parser', () => {
  it('splits lines, strips bullets and numbers, and drops blanks', () => {
    const items = parseBrainDump('- تماس با مدیر\n\n1) خرید نان\n* مرور گزارش');
    expect(items.map((i) => i.text)).toEqual(['تماس با مدیر', 'خرید نان', 'مرور گزارش']);
    expect(items.map((i) => i.index)).toEqual([0, 1, 2]);
  });

  it('deduplicates repeated lines case-insensitively', () => {
    const items = parseBrainDump('خرید نان\nخرید نان\nتماس');
    expect(items).toHaveLength(2);
  });

  it('suggests note for questions, headings and long sentences', () => {
    expect(suggestType('چرا این کار را میکنم؟')).toBe('note');
    expect(suggestType('# ایدهها')).toBe('note');
    expect(suggestType('یادداشت: نکته جلسه')).toBe('note');
    expect(suggestType('این جمله بسیار طولانی است و بیش از نود کاراکتر دارد تا مشخص شود که یک فکر است و نه یک اقدام فوری')).toBe('note');
  });

  it('suggests task for short action lines', () => {
    expect(suggestType('تماس با تأمینکننده')).toBe('task');
    expect(suggestType('خرید میوه')).toBe('task');
  });

  it('adds duration hints only for tasks', () => {
    expect(suggestDuration('تماس با مدیر')).toBe(5);
    expect(suggestDuration('خرید نان')).toBe(30);
    expect(suggestDuration('چیز نامشخص')).toBeNull();
    const items = parseBrainDump('چرا؟\nتماس با مدیر');
    expect(items[0].estimated_duration_minutes).toBeNull();
    expect(items[1].estimated_duration_minutes).toBe(5);
  });

  it('caps the number of items', () => {
    const content = Array.from({ length: 80 }, (_, i) => `کار ${i}`).join('\n');
    expect(parseBrainDump(content)).toHaveLength(50);
    expect(parseBrainDump(content, 10)).toHaveLength(10);
  });

  it('returns an empty list for whitespace input', () => {
    expect(parseBrainDump('   \n\n  ')).toEqual([]);
  });
});
