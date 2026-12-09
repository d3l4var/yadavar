import { decodeCursor, encodeCursor, pageByCreatedAt } from './pagination';

describe('pagination', () => {
  it('round-trips a cursor', () => {
    const c = encodeCursor({ created_at: '2026-12-09T10:00:00Z', id: 'abc' });
    expect(decodeCursor(c)).toEqual({ created_at: '2026-12-09T10:00:00Z', id: 'abc' });
  });

  it('returns null for malformed cursors', () => {
    expect(decodeCursor('!!!not-base64!!!')).toBeNull();
    expect(decodeCursor(null)).toBeNull();
  });

  it('reports has_more and returns a stable cursor', async () => {
    const rows = Array.from({ length: 3 }, (_, i) => ({
      id: `id-${i}`,
      created_at: new Date(Date.UTC(2026, 11, 9, 10 - i)),
    }));
    const fetch = async ({ take }: { take: number }) => rows.slice(0, take);
    const page = await pageByCreatedAt(fetch as any, {}, 2);
    expect(page.data).toHaveLength(2);
    expect(page.meta.pagination.has_more).toBe(true);
    expect(page.meta.pagination.cursor).toBeTruthy();
  });

  it('caps limit at 100', async () => {
    let asked = 0;
    const fetch = async ({ take }: { take: number }) => {
      asked = take;
      return [];
    };
    await pageByCreatedAt(fetch as any, {}, 5000);
    expect(asked).toBe(101);
  });
});
