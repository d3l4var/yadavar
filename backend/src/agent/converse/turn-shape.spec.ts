import { analyzeTurn, countRequests } from './turn-shape';
import { COUNSEL_WORDS } from '../intent';

describe('turn shape (converse)', () => {
  it('reads a single request as single_request', () => {
    expect(analyzeTurn('کارهای امروز را نشان بده')).toMatchObject({ kind: 'single_request', requests: 1 });
    expect(analyzeTurn('کارهای امروز را نشان بده')).toMatchObject({ continuation: false, companionship: false });
    expect(analyzeTurn('برنامه امروز چیه؟')).toMatchObject({ kind: 'single_request', requests: 1 });
  });

  it('sees two requests in one sentence as multi_request', () => {
    const shape = analyzeTurn('کارهامو ببین و فردا هم برنامهم رو نشون بده');
    expect(shape.kind).toBe('multi_request');
    expect(shape.requests).toBe(2);

    const english = analyzeTurn('list my tasks and add one for tomorrow');
    expect(english.kind).toBe('multi_request');
    expect(english.requests).toBeGreaterThanOrEqual(2);
  });

  it('does not count a plain conjunction as a second request', () => {
    // "tasks and notes" is one request, not two.
    expect(countRequests('کارها و یادداشت‌ها را نشان بده')).toBe(1);
  });

  it('sees a short pronoun-only follow-up after a request as continuation', () => {
    const history = [{ role: 'user' as const, text: 'کارهای امروز را نشان بده' }];
    expect(analyzeTurn('یعنی همون‌هایی که عقب افتاده', history)).toMatchObject({
      kind: 'continuation',
      continuation: true,
    });
    expect(analyzeTurn('اونو هم ببین', history)).toMatchObject({ continuation: true });
  });

  it('does not call a pronoun-only sentence a continuation without a prior request', () => {
    expect(analyzeTurn('اونو هم ببین')).toMatchObject({ continuation: false });
  });

  it('reads a sentence with no request and a feeling as companionship', () => {
    const shape = analyzeTurn('امروز حالم خیلی گرفته است');
    expect(shape).toMatchObject({ kind: 'companionship', companionship: true, requests: 0 });

    const english = analyzeTurn('i feel overwhelmed today');
    expect(english.companionship).toBe(true);
  });

  it('keeps a request that also carries a feeling as a request', () => {
    const shape = analyzeTurn('حالم گرفته، فردا یه کار برام بساز');
    expect(shape.kind).toBe('single_request');
    expect(shape.requests).toBe(1);
  });

  it('knows the counsel words it shares with the ask classifier', () => {
    expect(COUNSEL_WORDS.length).toBeGreaterThan(0);
    const word = COUNSEL_WORDS.find((candidate) => candidate.length >= 3 && !/[\s]/.test(candidate));
    if (word) {
      expect(analyzeTurn(`${word}`).companionship).toBe(true);
    }
  });
});
