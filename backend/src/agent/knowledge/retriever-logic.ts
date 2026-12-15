/**
 * KAP-1 — Knowledge Retriever: tag-based retrieval for LLM prompt augmentation.
 *
 * This is a standalone module that can be tested without the full NestJS app.
 * The NestJS-injectable version lives in retriever.service.ts; this file
 * contains the pure logic so it can be unit-tested in isolation.
 */

export type IntentAction = 'QUERY' | 'CREATE' | 'UPDATE' | 'DELETE' | 'CONVERT' | 'PLAN' | 'COUNSEL' | 'UNKNOWN';

export interface RetrievalQuery {
  intent: IntentAction;
  /**
   * KAP-9 — the sentence to search semantically.
   *
   * Passed only when retrieval is for the user's own words (a counsel turn). It never
   * leaves the process: the embedding is computed locally.
   */
  text?: string;
  entity?: string;
  emotion?: string;
  language?: string;
  limit?: number;
  /**
   * Explicit tags. When present they **replace** the intent's tags.
   *
   * A breakdown needs `task_decomposition` / `micro_step`, which no intent in this map
   * owns: they are a *shape* of help, not a sentence category. Adding them to the PLAN
   * tags was measured and was wrong — the union diluted the decomposition tags until the
   * breakdown prompt was grounded in «هماهنگی وظایف با سطح انرژی», an energy-planning
   * entry that has nothing to do with starting a task. Explicit means explicit.
   */
  tags?: string[];
}

export interface KnowledgeEntry {
  id: string;
  category: string;
  title: string;
  summary: string;
  content: string;
  tags: string[];
  language: string;
  source_type: string;
  source_ref: string | null;
  confidence: number;
  is_active: boolean;
}

export interface RetrievedEntry extends KnowledgeEntry {
  match_count: number;
}

/**
 * Maps an intent (and optional emotion) to the tags that would retrieve
 * relevant knowledge entries.
 *
 * Pure function: no I/O, no clock. The actual database query is done by
 * the NestJS service; this function only produces the tag set.
 */
export function tagsForIntent(query: RetrievalQuery): string[] {
  // Explicit tags win outright; see the field's comment for the measurement.
  if (query.tags && query.tags.length > 0) return [...new Set(query.tags)];

  const tags: string[] = [];

  switch (query.intent) {
    case 'COUNSEL':
      tags.push('emotional_support', 'non_punitive', 'reframing');
      if (query.emotion) {
        const emotion = query.emotion.toLowerCase();
        if (emotion.includes('خسته') || emotion.includes('tired')) {
          tags.push('fatigue', 'rest', 'energy_management');
        }
        if (emotion.includes('شروع') || emotion.includes('start')) {
          tags.push('task_initiation', '2_minute_rule', 'micro_step');
        }
        if (emotion.includes('عقب') || emotion.includes('behind')) {
          tags.push('plan_recovery', 'self_compassion', 'forgiveness');
        }
        if (emotion.includes('استرس') || emotion.includes('anxious') || emotion.includes('مضطرب')) {
          tags.push('anxiety', 'grounding', 'overwhelm');
        }
        if (emotion.includes('گیر') || emotion.includes('stuck')) {
          tags.push('procrastination', 'unblock', 'momentum');
        }
        if (emotion.includes('بی‌فایده') || emotion.includes('useless') || emotion.includes('بی فایده')) {
          tags.push('self_compassion', 'achievement_review', 'reframing');
        }
        if (emotion.includes('انگیزه') || emotion.includes('motivation')) {
          tags.push('behavioral_reinforcement', 'immediate_reward', 'positive_feedback');
        }
      }
      break;

    case 'CREATE':
      tags.push('capture', 'frictionless', 'external_memory');
      break;

    case 'UPDATE':
      tags.push('reorganization', 'flexibility');
      break;

    case 'DELETE':
      tags.push('letting_go', 'decluttering');
      break;

    case 'CONVERT':
      tags.push('note_to_action', 'implementation_intention');
      break;

    case 'PLAN':
      tags.push('planning_method', 'time_blocking', 'capacity', 'energy_matching');
      break;

    case 'QUERY':
      if (query.entity === 'task') tags.push('task_overview', 'next_action');
      if (query.entity === 'note') tags.push('note_search', 'external_memory');
      if (query.entity === 'event') tags.push('calendar_awareness', 'time_awareness');
      break;

    case 'UNKNOWN':
      // No tags - the retriever returns empty
      break;
  }

  return [...new Set(tags)];
}

/**
 * Given a pool of entries (simulating a database query result), selects the
 * best matches by tag overlap and confidence.
 *
 * Pure function: the service wraps this with the actual SQL query.
 */
export function selectBest(
  pool: KnowledgeEntry[],
  tags: string[],
  limit: number,
): RetrievedEntry[] {
  if (tags.length === 0 || pool.length === 0) return [];

  return pool
    .filter((entry) => entry.is_active)
    .map((entry) => {
      const match_count = entry.tags.filter((tag) => tags.includes(tag)).length;
      return { ...entry, match_count };
    })
    .filter((entry) => entry.match_count > 0)
    .sort((a, b) => {
      // Primary: more tag matches = more relevant
      if (b.match_count !== a.match_count) return b.match_count - a.match_count;
      // Secondary: higher confidence = better source
      return b.confidence - a.confidence;
    })
    .slice(0, limit);
}

/**
 * KAP-9 — hybrid ranking.
 *
 * Two signals, deliberately weighted toward meaning: a user who says «نمی‌تونم شروع
 * کنم» should reach the two-minute-rule entry even when the entry's tags say
 * `task_initiation` and the sentence says nothing of the sort. Tags still count — they
 * are curated, and the corpus is small enough that a wrong-but-tagged entry is usually
 * a better answer than a vaguely-similar one.
 *
 * An entry is kept when it matches a tag *or* clears `SEMANTIC_FLOOR`. That floor is
 * what makes the feature worth having: an untagged entry that is genuinely about the
 * feeling can now surface.
 */
export const SEMANTIC_FLOOR = 0.35;

export interface EmbeddableEntry extends KnowledgeEntry {
  embedding?: number[] | null;
}

export function rankHybrid(
  pool: EmbeddableEntry[],
  tags: string[],
  queryVector: number[] | null,
  limit: number,
  similarity: (a: number[] | null, b: number[] | null) => number,
): RetrievedEntry[] {
  const active = pool.filter((entry) => entry.is_active);
  if (active.length === 0) return [];

  const scored = active.map((entry) => {
    const match_count = entry.tags.filter((tag) => tags.includes(tag)).length;
    const tagRatio = tags.length === 0 ? 0 : match_count / tags.length;
    const semantic = queryVector && entry.embedding ? similarity(queryVector, entry.embedding) : 0;
    // Tags first, meaning second — measured, not assumed. Weighting semantics at 0.7
    // demoted «دشواری شروع کار در ADHD» below a generic reframing entry for the sentence
    // «نمیدونم از کجا شروع کنم», which is exactly the answer the tags had right. A curated
    // tag is a human judgement; a 384-dimension cosine is an approximation. So a tag match
    // dominates and similarity lifts within that order — and an untagged entry can still
    // enter on similarity alone, which is the recall the tags cannot provide.
    const score = queryVector && entry.embedding ? tagRatio + 0.3 * semantic : tagRatio;
    return { entry, match_count, semantic, score };
  });

  return scored
    .filter((row) => (queryVector && row.entry.embedding ? row.match_count > 0 || row.semantic >= SEMANTIC_FLOOR : row.match_count > 0))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.match_count !== a.match_count) return b.match_count - a.match_count;
      return b.entry.confidence - a.entry.confidence;
    })
    .slice(0, limit)
    .map((row) => ({ ...row.entry, match_count: row.match_count }));
}
