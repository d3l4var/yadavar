import { LocalExtractiveProvider } from './provider';

/**
 * P2.6 — the local provider must be deterministic and must never touch the
 * network. Both are asserted here, because "we don't send your notes anywhere"
 * is a promise that has to be testable.
 */

const provider = new LocalExtractiveProvider();

const NOTE = [
  'جلسه با تیم پروژه فردا ساعت ده صبح است.',
  'باید گزارش مشتری را قبل از جلسه آماده کنم.',
  'خرید خانه و نظافت هفته را هم فراموش نکنم.',
  'ایدهٔ تازه برای طراحی صفحهٔ گزارش دارم.',
].join(' ');

describe('LocalExtractiveProvider', () => {
  it('is named so the API can say where the analysis came from', () => {
    expect(provider.name).toBe('local-extractive');
  });

  it('summarises with sentences from the note itself, never invented text', () => {
    const output = provider.analyze({ text: NOTE, type: 'SUMMARY' });
    const summary = String((output.result as { summary: string }).summary);
    expect(summary.length).toBeGreaterThan(0);
    // Every sentence of the summary appears verbatim in the source.
    for (const sentence of summary.split(/(?<=[.!?؟])\s+/).filter(Boolean)) {
      expect(NOTE).toContain(sentence.replace(/\.$/, ''));
    }
    expect(output.confidence).toBeGreaterThan(0);
    expect(output.confidence).toBeLessThanOrEqual(0.9);
  });

  it('suggests only labels the text actually supports', () => {
    const output = provider.analyze({ text: NOTE, type: 'SUGGESTED_LABELS' });
    const labels = (output.result as { labels: string[] }).labels;
    expect(labels).toEqual(expect.arrayContaining(['کار', 'مالی', 'خانه']));
    expect(labels).not.toContain('سفر');
  });

  it('finds the sentences that ask for an action', () => {
    const output = provider.analyze({ text: NOTE, type: 'SUGGESTED_ACTIONS' });
    const actions = (output.result as { actions: string[] }).actions;
    expect(actions.length).toBeGreaterThan(0);
    expect(actions.join(' ')).toContain('گزارش');
  });

  it('is deterministic: the same text gives the same answer', () => {
    expect(provider.analyze({ text: NOTE, type: 'SUMMARY' })).toEqual(provider.analyze({ text: NOTE, type: 'SUMMARY' }));
  });

  it('says nothing rather than guessing on empty input', () => {
    const output = provider.analyze({ text: '   ', type: 'SUMMARY' });
    expect((output.result as { summary: string }).summary).toBe('');
    expect(output.confidence).toBe(0);
  });

  it('never touches the network', () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch' as never).mockImplementation((() => {
      throw new Error('the local provider must not call fetch');
    }) as never);
    try {
      provider.analyze({ text: NOTE, type: 'SUMMARY' });
      provider.analyze({ text: NOTE, type: 'SUGGESTED_LABELS' });
      provider.analyze({ text: NOTE, type: 'SUGGESTED_ACTIONS' });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
