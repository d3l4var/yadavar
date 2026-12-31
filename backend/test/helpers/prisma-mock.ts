/**
 * Shared Prisma test doubles for unit tests.
 *
 * Unit tests must not touch a database (Testing & QA Strategy §5.1 "Isolated",
 * "Fast"), so every model is a bag of jest.fn()s and `$transaction` simply runs
 * the callback against the same mock.
 */

const MODEL_METHODS = [
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'findUnique',
  'findUniqueOrThrow',
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
  'count',
  'aggregate',
  'groupBy',
] as const;

export type ModelMock = Record<(typeof MODEL_METHODS)[number], jest.Mock>;

export function modelMock(): ModelMock {
  const out = {} as ModelMock;
  for (const m of MODEL_METHODS) out[m] = jest.fn();
  return out;
}

const MODELS = [
  'users',
  'calendars',
  'calendar_entries',
  'recurrence_patterns',
  'schedule_history',
  'planning_profiles',
  'planning_methods',
  'planning_rules',
  'autonomy_policies',
  'tasks',
  'task_progress_steps',
  'notes',
  'note_revisions',
  'note_ai_analysis',
  'note_folders',
  'note_links',
  'attachments',
  'events',
  'event_attendees',
  'event_preparations',
  'event_followups',
  'suggested_events',
  'labels',
  'label_profiles',
  'label_profile_consents',
  'label_profile_consent_events',
  'label_relations',
  'label_workflows',
  'entity_relations',
  'change_sets',
  'change_set_items',
  'notifications',
  'schedules',
  'user_preferences',
  'daily_checkins',
  'task_execution_events',
  'ranking_weights',
  'ranking_snapshots',
  'ranking_feedback',
] as const;

export type PrismaMock = Record<(typeof MODELS)[number], ModelMock> & {
  $transaction: jest.Mock;
  $queryRaw: jest.Mock;
  $executeRaw: jest.Mock;
  $connect: jest.Mock;
  $disconnect: jest.Mock;
};

export function prismaMock(): PrismaMock {
  const mock = {} as PrismaMock;
  for (const m of MODELS) mock[m] = modelMock();
  mock.$transaction = jest.fn(async (arg: unknown) =>
    typeof arg === 'function' ? (arg as (tx: PrismaMock) => unknown)(mock) : Promise.all(arg as Promise<unknown>[]),
  );
  mock.$queryRaw = jest.fn();
  mock.$executeRaw = jest.fn();
  mock.$connect = jest.fn();
  mock.$disconnect = jest.fn();
  return mock;
}

/** Reset every recorded call between tests. */
export function resetPrismaMock(mock: PrismaMock): void {
  for (const key of Object.keys(mock)) {
    const target = (mock as unknown as Record<string, unknown>)[key];
    if (typeof target === 'function' && 'mockReset' in (target as object)) {
      (target as jest.Mock).mockReset();
    } else if (target && typeof target === 'object') {
      for (const fn of Object.values(target as Record<string, jest.Mock>)) {
        if (typeof fn?.mockReset === 'function') fn.mockReset();
      }
    }
  }
}
