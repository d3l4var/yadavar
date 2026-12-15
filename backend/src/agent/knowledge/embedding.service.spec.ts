/**
 * KAP-9 — semantic retrieval, tested without the model.
 *
 * The model itself is not exercised here on purpose: a unit test that downloads 30MB and
 * takes 26s to load is a test nobody runs. What is pinned is the arithmetic and the
 * ranking rule, plus the property that matters most — the sentence is embedded locally,
 * so the only thing that ever crosses the wire is the vector, and the vector never leaves
 * the process at all.
 */

import { describe, it, expect } from '@jest/globals';
import { cosine, embeddingText, EMBEDDING_MODEL, EMBEDDING_DIMENSIONS } from './embedding.service';
import { rankHybrid, tagsForIntent, SEMANTIC_FLOOR, type EmbeddableEntry } from './retriever-logic';

const entry = (over: Partial<EmbeddableEntry>): EmbeddableEntry => ({
  id: 'e1',
  category: 'counsel_pattern',
  title: 't',
  summary: 's',
  content: 'c',
  tags: [],
  language: 'fa',
  source_type: 'product_research',
  source_ref: null,
  confidence: 0.5,
  is_active: true,
  embedding: null,
  ...over,
});

describe('cosine', () => {
  it('is 1 for the same direction and 0 for orthogonal', () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
  });

  it('is 0 — not NaN — for a missing, empty or mismatched vector', () => {
    expect(cosine(null, [1, 0])).toBe(0);
    expect(cosine([], [])).toBe(0);
    expect(cosine([1, 0], [1, 0, 0])).toBe(0);
    expect(cosine([0, 0], [0, 0])).toBe(0);
  });
});

describe('embeddingText', () => {
  it('embeds title, summary and body in one stable string', () => {
    expect(embeddingText({ title: 'T', summary: 'S', content: 'C' })).toBe('T\nS\nC');
  });

  it('pins the model and its width, because a swap invalidates every stored vector', () => {
    expect(EMBEDDING_MODEL).toBe('Xenova/all-MiniLM-L6-v2');
    expect(EMBEDDING_DIMENSIONS).toBe(384);
  });
});

describe('rankHybrid', () => {
  const sim = (a: number[] | null, b: number[] | null) => cosine(a, b);

  it('surfaces an untagged entry when the sentence is close enough', () => {
    const pool = [
      entry({ id: 'tagged', tags: ['task_initiation'], embedding: [1, 0] }),
      entry({ id: 'close', tags: ['rest'], embedding: [0.9, 0.1] }),
    ];
    const ranked = rankHybrid(pool, ['task_initiation'], [1, 0], 2, sim);
    // Both clear the floor; the tagged one still wins on the blended score.
    expect(ranked.map((row) => row.id)).toContain('close');
    expect(ranked[0].id).toBe('tagged');
  });

  it('drops an entry that matches neither a tag nor the floor', () => {
    const pool = [
      entry({ id: 'tagged', tags: ['task_initiation'], embedding: [1, 0] }),
      entry({ id: 'far', tags: ['unrelated'], embedding: [0, 1] }),
    ];
    const ranked = rankHybrid(pool, ['task_initiation'], [1, 0], 3, sim);
    expect(ranked.map((row) => row.id)).toEqual(['tagged']);
  });

  it('behaves exactly like tag matching when there is no query vector', () => {
    const pool = [
      entry({ id: 'a', tags: ['rest', 'fatigue'], embedding: [1, 0] }),
      entry({ id: 'b', tags: ['rest'], embedding: [1, 0] }),
      entry({ id: 'c', tags: ['other'], embedding: [1, 0] }),
    ];
    const ranked = rankHybrid(pool, ['rest', 'fatigue'], null, 3, sim);
    expect(ranked.map((row) => row.id)).toEqual(['a', 'b']);
  });

  it('ignores inactive entries even when they are the closest vector', () => {
    const pool = [
      entry({ id: 'off', tags: ['rest'], embedding: [1, 0], is_active: false }),
      entry({ id: 'on', tags: [], embedding: [0.5, 0.5] }),
    ];
    const ranked = rankHybrid(pool, ['rest'], [1, 0], 3, sim);
    expect(ranked.map((row) => row.id)).toEqual(['on']);
  });

  it('keeps the floor meaningful', () => {
    expect(SEMANTIC_FLOOR).toBeGreaterThan(0);
    expect(SEMANTIC_FLOOR).toBeLessThan(1);
  });
});

describe('tagsForIntent — explicit tags', () => {
  it('replaces the intent map instead of diluting it', () => {
    // Measured regression: adding the breakdown tags to PLAN's tags left the breakdown
    // prompt grounded in an energy-planning entry. Explicit must mean explicit.
    const tags = tagsForIntent({ intent: 'PLAN', tags: ['task_decomposition', 'micro_step'] });
    expect(tags).toEqual(['task_decomposition', 'micro_step']);
    expect(tags).not.toContain('planning_method');
  });

  it('still maps the intent when no tags are given', () => {
    expect(tagsForIntent({ intent: 'PLAN' })).toContain('planning_method');
  });

  it('de-duplicates', () => {
    expect(tagsForIntent({ intent: 'COUNSEL', tags: ['rest', 'rest'] })).toEqual(['rest']);
  });
});
