/**
 * KAP-1 — Unit tests for the knowledge retriever logic.
 *
 * These tests run against the pure functions in retriever-logic.ts,
 * without a database or NestJS. They verify the tag mapping and
 * selection logic that the service wraps.
 */

import { describe, it, expect } from '@jest/globals';
import { tagsForIntent, selectBest, type KnowledgeEntry } from './retriever-logic';

const makeEntry = (overrides: Partial<KnowledgeEntry> & { id: string }): KnowledgeEntry => ({
  category: 'adhd_research',
  title: 'Test entry',
  summary: 'Test summary',
  content: 'Test content',
  tags: [],
  language: 'fa',
  source_type: 'scientific_paper',
  source_ref: null,
  confidence: 0.5,
  is_active: true,
  ...overrides,
});

describe('tagsForIntent', () => {
  it('returns emotional_support tags for COUNSEL intent', () => {
    const tags = tagsForIntent({ intent: 'COUNSEL' });
    expect(tags).toContain('emotional_support');
    expect(tags).toContain('non_punitive');
    expect(tags).toContain('reframing');
  });

  it('adds fatigue tags for «خسته‌ام» emotion', () => {
    const tags = tagsForIntent({ intent: 'COUNSEL', emotion: 'خسته‌ام' });
    expect(tags).toContain('fatigue');
    expect(tags).toContain('rest');
    expect(tags).toContain('energy_management');
  });

  it('adds task_initiation tags for «نمی‌تونم شروع کنم» emotion', () => {
    const tags = tagsForIntent({ intent: 'COUNSEL', emotion: 'نمی‌تونم شروع کنم' });
    expect(tags).toContain('task_initiation');
    expect(tags).toContain('2_minute_rule');
    expect(tags).toContain('micro_step');
  });

  it('adds plan_recovery tags for «عقب موندم» emotion', () => {
    const tags = tagsForIntent({ intent: 'COUNSEL', emotion: 'عقب موندم' });
    expect(tags).toContain('plan_recovery');
    expect(tags).toContain('self_compassion');
  });

  it('adds anxiety tags for «استرس دارم» emotion', () => {
    const tags = tagsForIntent({ intent: 'COUNSEL', emotion: 'استرس دارم' });
    expect(tags).toContain('anxiety');
    expect(tags).toContain('grounding');
    expect(tags).toContain('overwhelm');
  });

  it('adds procrastination tags for «گیر کردم» emotion', () => {
    const tags = tagsForIntent({ intent: 'COUNSEL', emotion: 'گیر کردم' });
    expect(tags).toContain('procrastination');
    expect(tags).toContain('unblock');
  });

  it('adds reframing tags for «بی‌فایده‌ام» emotion', () => {
    const tags = tagsForIntent({ intent: 'COUNSEL', emotion: 'بی‌فایده‌ام' });
    expect(tags).toContain('self_compassion');
    expect(tags).toContain('achievement_review');
  });

  it('returns capture tags for CREATE intent', () => {
    const tags = tagsForIntent({ intent: 'CREATE' });
    expect(tags).toContain('capture');
    expect(tags).toContain('frictionless');
    expect(tags).toContain('external_memory');
  });

  it('returns planning_method tags for PLAN intent', () => {
    const tags = tagsForIntent({ intent: 'PLAN' });
    expect(tags).toContain('planning_method');
    expect(tags).toContain('time_blocking');
    expect(tags).toContain('capacity');
  });

  it('returns task_overview tags for QUERY with task entity', () => {
    const tags = tagsForIntent({ intent: 'QUERY', entity: 'task' });
    expect(tags).toContain('task_overview');
    expect(tags).toContain('next_action');
  });

  it('returns empty array for UNKNOWN intent', () => {
    const tags = tagsForIntent({ intent: 'UNKNOWN' });
    expect(tags).toEqual([]);
  });

  it('deduplicates tags', () => {
    const tags = tagsForIntent({ intent: 'COUNSEL', emotion: 'بی‌فایده' });
    const unique = new Set(tags);
    expect(tags.length).toBe(unique.size);
  });

  it('combines base counsel tags with emotion-specific tags', () => {
    const tags = tagsForIntent({ intent: 'COUNSEL', emotion: 'خسته‌ام' });
    expect(tags).toContain('emotional_support'); // base
    expect(tags).toContain('fatigue'); // emotion-specific
  });
});

describe('selectBest', () => {
  const pool: KnowledgeEntry[] = [
    makeEntry({ id: '1', title: 'Time Blindness', tags: ['time_blindness', 'time_estimation'], confidence: 0.8 }),
    makeEntry({ id: '2', title: 'Task Initiation', tags: ['task_initiation', '2_minute_rule'], confidence: 0.75 }),
    makeEntry({ id: '3', title: 'Non-Punitive UX', tags: ['non_punitive', 'reframing', 'emotional_support'], confidence: 0.7 }),
    makeEntry({ id: '4', title: 'Energy Matching', tags: ['energy_matching', 'planning_method'], confidence: 0.65 }),
    makeEntry({ id: '5', title: 'Inactive entry', tags: ['fatigue', 'rest'], confidence: 0.9, is_active: false }),
  ];

  it('returns entries with matching tags, ordered by match_count desc', () => {
    const tags = ['emotional_support', 'non_punitive', 'reframing', 'fatigue'];
    const result = selectBest(pool, tags, 3);
    expect(result.length).toBe(1);
    expect(result[0].id).toBe('3');
    expect(result[0].match_count).toBe(3);
  });

  it('returns multiple entries when several match, ordered by match_count', () => {
    const tags = ['non_punitive', 'reframing', 'time_blindness', 'time_estimation'];
    const result = selectBest(pool, tags, 3);
    expect(result.length).toBe(2);
    expect(result[0].id).toBe('1'); // tie on count=2, confidence 0.8 > 0.7
    expect(result[1].id).toBe('3');
  });

  it('breaks ties by confidence desc', () => {
    const pool2: KnowledgeEntry[] = [
      makeEntry({ id: 'a', title: 'A', tags: ['x'], confidence: 0.6 }),
      makeEntry({ id: 'b', title: 'B', tags: ['x'], confidence: 0.9 }),
      makeEntry({ id: 'c', title: 'C', tags: ['x'], confidence: 0.7 }),
    ];
    const result = selectBest(pool2, ['x'], 3);
    expect(result[0].id).toBe('b');
    expect(result[1].id).toBe('c');
    expect(result[2].id).toBe('a');
  });

  it('respects limit', () => {
    const pool3: KnowledgeEntry[] = [
      makeEntry({ id: '1', tags: ['x'] }),
      makeEntry({ id: '2', tags: ['x'] }),
      makeEntry({ id: '3', tags: ['x'] }),
      makeEntry({ id: '4', tags: ['x'] }),
      makeEntry({ id: '5', tags: ['x'] }),
    ];
    const result = selectBest(pool3, ['x'], 3);
    expect(result.length).toBe(3);
  });

  it('excludes inactive entries', () => {
    const result = selectBest(pool, ['fatigue', 'rest'], 5);
    expect(result.find((e) => e.id === '5')).toBeUndefined();
  });

  it('returns empty array when tags is empty', () => {
    const result = selectBest(pool, [], 3);
    expect(result).toEqual([]);
  });

  it('returns empty array when pool is empty', () => {
    const result = selectBest([], ['x'], 3);
    expect(result).toEqual([]);
  });

  it('returns empty array when no entries match', () => {
    const result = selectBest(pool, ['nonexistent_tag'], 3);
    expect(result).toEqual([]);
  });

  it('handles multiple tag matches correctly', () => {
    const entry = makeEntry({ id: 'multi', tags: ['a', 'b', 'c', 'd'] });
    const result = selectBest([entry], ['a', 'b', 'c', 'x', 'y'], 1);
    expect(result[0].match_count).toBe(3);
  });
});
