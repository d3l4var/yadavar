import { RelationsService } from './relations.service';
import { prismaMock, resetPrismaMock, PrismaMock } from '../../test/helpers/prisma-mock';

/** Unit tests for RelationsService — ownership batching and isolation. */
describe('RelationsService', () => {
  let service: RelationsService;
  let prisma: PrismaMock;

  const ALICE = '11111111-1111-1111-1111-111111111111';
  const MY_TASK = 'aaaaaaaa-0000-0000-0000-000000000001';
  const MY_NOTE = 'aaaaaaaa-0000-0000-0000-000000000002';
  const FOREIGN_TASK = 'bbbbbbbb-0000-0000-0000-000000000001';

  beforeEach(() => {
    prisma = prismaMock();
    service = new RelationsService(prisma as never);
  });

  afterEach(() => resetPrismaMock(prisma));

  describe('list', () => {
    it('drops relations whose source entity belongs to another user', async () => {
      prisma.entity_relations.findMany.mockResolvedValue([
        { id: 'r1', source_entity_type: 'TASK', source_entity_id: MY_TASK, target_entity_type: 'NOTE', target_entity_id: MY_NOTE },
        { id: 'r2', source_entity_type: 'TASK', source_entity_id: FOREIGN_TASK, target_entity_type: 'NOTE', target_entity_id: MY_NOTE },
      ]);
      prisma.tasks.findMany.mockResolvedValue([{ id: MY_TASK }]);
      prisma.notes.findMany.mockResolvedValue([{ id: MY_NOTE }]);

      const rows = await service.list(ALICE, {});

      expect(rows.map((r: any) => r.id)).toEqual(['r1']);
    });

    it('batches ownership lookups per entity type instead of per row', async () => {
      const rels = Array.from({ length: 5 }, (_, i) => ({
        id: `r${i}`,
        source_entity_type: 'TASK',
        source_entity_id: MY_TASK,
        target_entity_type: 'NOTE',
        target_entity_id: MY_NOTE,
      }));
      prisma.entity_relations.findMany.mockResolvedValue(rels);
      prisma.tasks.findMany.mockResolvedValue([{ id: MY_TASK }]);

      const rows = await service.list(ALICE, {});

      expect(rows).toHaveLength(5);
      // one query for all five TASK rows (not five), and none for NOTE sources
      expect(prisma.tasks.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.notes.findMany).not.toHaveBeenCalled();
    });

    it('returns an empty list without querying when there are no relations', async () => {
      prisma.entity_relations.findMany.mockResolvedValue([]);

      await expect(service.list(ALICE, {})).resolves.toEqual([]);
      expect(prisma.tasks.findMany).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    it('refuses a relation whose source is not owned by the caller', async () => {
      prisma.tasks.findUnique.mockResolvedValue({ id: FOREIGN_TASK, user_id: 'someone-else' });

      await expect(
        service.create(ALICE, {
          relation_type: 'TASK_TO_NOTE',
          source_entity_type: 'TASK',
          source_entity_id: FOREIGN_TASK,
          target_entity_type: 'NOTE',
          target_entity_id: MY_NOTE,
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect(prisma.entity_relations.create).not.toHaveBeenCalled();
    });

    it('is idempotent for an existing relation', async () => {
      prisma.tasks.findUnique.mockResolvedValue({ id: MY_TASK, user_id: ALICE });
      prisma.notes.findUnique.mockResolvedValue({ id: MY_NOTE, user_id: ALICE });
      prisma.entity_relations.findFirst.mockResolvedValue({ id: 'existing' });

      const result = await service.create(ALICE, {
        relation_type: 'TASK_TO_NOTE',
        source_entity_type: 'TASK',
        source_entity_id: MY_TASK,
        target_entity_type: 'NOTE',
        target_entity_id: MY_NOTE,
      });

      expect(result).toEqual({ id: 'existing' });
      expect(prisma.entity_relations.create).not.toHaveBeenCalled();
    });
  });
});
