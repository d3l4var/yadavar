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
  entity?: string;
  emotion?: string;
  language?: string;
  limit?: number;
  /**
   * Explicit tags, added to the ones the intent implies.
   *
   * A breakdown needs `task_decomposition` / `micro_step`, which no intent in this
   * map owns: they are a *shape* of help, not a sentence category. Passing them in
   * beats inventing an intent the planner would then have to classify.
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
  const tags: string[] = [...(query.tags ?? [])];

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
