export interface CursorPage<T> {
  data: T[];
  meta: { pagination: { cursor: string | null; has_more: boolean; total_estimate?: number } };
}

export function encodeCursor(obj: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

export function decodeCursor<T = Record<string, unknown>>(cursor?: string | null): T | null {
  if (!cursor) return null;
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

/**
 * Keyset pagination over (created_at DESC, id DESC).
 * Fetches limit+1 rows to detect whether another page exists.
 */
export async function pageByCreatedAt<T extends { id: string; created_at: Date }>(
  fetch: (args: { take: number; where: Record<string, unknown> }) => Promise<T[]>,
  baseWhere: Record<string, unknown>,
  limit = 20,
  cursor?: string | null,
): Promise<CursorPage<T>> {
  const take = Math.min(Math.max(limit, 1), 100);
  const c = decodeCursor<{ created_at: string; id: string }>(cursor);
  const where: Record<string, unknown> = { ...baseWhere };
  if (c) {
    where.OR = [
      { created_at: { lt: new Date(c.created_at) } },
      { created_at: new Date(c.created_at), id: { lt: c.id } },
    ];
  }
  const rows = await fetch({ take: take + 1, where });
  const has_more = rows.length > take;
  const data = has_more ? rows.slice(0, take) : rows;
  const last = data[data.length - 1];
  return {
    data,
    meta: {
      pagination: {
        cursor: has_more && last ? encodeCursor({ created_at: last.created_at.toISOString(), id: last.id }) : null,
        has_more,
      },
    },
  };
}

/**
 * Page size contract (API Specification §5, Security Architecture §10.3 API4):
 * default 20, hard maximum 100 — regardless of what the client asks for.
 */
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export function resolveLimit(q: Record<string, string | undefined> | undefined, fallback = DEFAULT_PAGE_SIZE): number {
  const raw = Number(q?.limit);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.min(Math.floor(raw), MAX_PAGE_SIZE);
}
