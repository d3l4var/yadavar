import { PlanRetentionService } from './plan-retention.service';

/**
 * A5.4 — a SCHEDULED plan whose window passed must be expired like a stale
 * PENDING one; otherwise nothing ever runs it again and reject() refuses it.
 */
describe('PlanRetentionService (A5)', () => {
  const makeService = () => {
    const statements: string[] = [];
    const prisma = {
      $executeRaw: jest.fn(async (strings: TemplateStringsArray) => {
        statements.push(strings.join('?').toLowerCase());
        return 1;
      }),
    };
    const service = new PlanRetentionService(prisma as never);
    return { service, statements };
  };

  it('expires PENDING and SCHEDULED plans past expires_at', async () => {
    const { service, statements } = makeService();

    const result = await service.expirePending();

    expect(result).toBe(1);
    expect(statements[0]).toContain("status in ('pending', 'scheduled')");
    expect(statements[0]).toContain('expires_at <=');
  });

  it('sweep still deletes old completed/failed rows and all UNDONE rows', async () => {
    const { service, statements } = makeService();

    const summary = await service.sweep();

    expect(summary).toEqual({ expired: 1, deleted: 2 });
    expect(statements.some((sql) => sql.includes("status = 'undone'"))).toBe(true);
    expect(statements.some((sql) => sql.includes("status in ('completed', 'failed')"))).toBe(true);
  });
});
