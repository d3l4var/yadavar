import { Prisma, type entity_relations } from '@prisma/client';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppError } from '../common/http/app-error';

export const RelationCreateSchema = z.object({
  relation_type: z.enum(['NOTE_TO_TASK', 'TASK_TO_NOTE', 'TASK_TO_CALENDAR', 'CALENDAR_TO_NOTE', 'EVENT_TO_TASK', 'EVENT_TO_NOTE', 'CUSTOM']),
  source_entity_type: z.string().max(50),
  source_entity_id: z.string().uuid(),
  target_entity_type: z.string().max(50),
  target_entity_id: z.string().uuid(),
  relation_metadata: z.record(z.string(), z.any()).optional(),
});

@Injectable()
export class RelationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, q: Record<string, string | undefined>) {
    // Ownership is enforced by joining the source entity's user scope for known types.
    const rels = await this.prisma.entity_relations.findMany({
      where: {
        ...(q.relation_type ? { relation_type: q.relation_type as Prisma.entity_relationsWhereInput['relation_type'] } : {}),
        ...(q.source_entity_type ? { source_entity_type: q.source_entity_type } : {}),
        ...(q.source_entity_id ? { source_entity_id: q.source_entity_id } : {}),
        ...(q.target_entity_type ? { target_entity_type: q.target_entity_type } : {}),
        ...(q.target_entity_id ? { target_entity_id: q.target_entity_id } : {}),
      },
      orderBy: { created_at: 'desc' },
      take: 200,
    });
    const visible = await this.filterOwned(userId, rels);
    return visible;
  }

  async create(userId: string, dto: z.infer<typeof RelationCreateSchema>) {
    await this.assertOwned(userId, dto.source_entity_type, dto.source_entity_id);
    await this.assertOwned(userId, dto.target_entity_type, dto.target_entity_id);
    const existing = await this.prisma.entity_relations.findFirst({
      where: {
        relation_type: dto.relation_type,
        source_entity_type: dto.source_entity_type,
        source_entity_id: dto.source_entity_id,
        target_entity_type: dto.target_entity_type,
        target_entity_id: dto.target_entity_id,
      },
    });
    if (existing) return existing;
    return this.prisma.entity_relations.create({
      data: {
        relation_type: dto.relation_type,
        source_entity_type: dto.source_entity_type,
        source_entity_id: dto.source_entity_id,
        target_entity_type: dto.target_entity_type,
        target_entity_id: dto.target_entity_id,
        relation_metadata: dto.relation_metadata ?? {},
      },
    });
  }

  async remove(userId: string, id: string) {
    const rel = await this.prisma.entity_relations.findUnique({ where: { id } });
    if (!rel) throw AppError.notFound('Relation', id);
    await this.assertOwned(userId, rel.source_entity_type, rel.source_entity_id);
    await this.prisma.entity_relations.delete({ where: { id } });
    return { deleted: true };
  }

  types() {
    return [
      'NOTE_TO_TASK',
      'TASK_TO_NOTE',
      'TASK_TO_CALENDAR',
      'CALENDAR_TO_NOTE',
      'EVENT_TO_TASK',
      'EVENT_TO_NOTE',
      'CUSTOM',
    ];
  }

  private async assertOwned(userId: string, type: string, id: string) {
    const t = type.toUpperCase();
    let ownerId: string | null = null;
    if (t === 'TASK') ownerId = (await this.prisma.tasks.findUnique({ where: { id } }))?.user_id ?? null;
    else if (t === 'NOTE') ownerId = (await this.prisma.notes.findUnique({ where: { id } }))?.user_id ?? null;
    else if (t === 'EVENT') ownerId = (await this.prisma.events.findUnique({ where: { id } }))?.user_id ?? null;
    else if (t === 'CALENDAR_ENTRY')
      ownerId = (await this.prisma.calendar_entries.findUnique({ where: { id }, include: { calendars: true } }))?.calendars.user_id ?? null;
    if (ownerId === null) throw AppError.notFound(type, id);
    if (ownerId !== userId) throw AppError.forbidden('Entity belongs to another user');
  }

  /**
 * Keeps only relations whose source entity belongs to the caller.
 *
 * Batched per entity type (at most one query per type) instead of one lookup
 * per row — the previous per-row loop issued up to 200 sequential queries for
 * a single list request.
 */
private async filterOwned(userId: string, rels: entity_relations[]) {
    if (!rels.length) return [];
    const idsByType = new Map<string, Set<string>>();
    for (const r of rels) {
      const type = String(r.source_entity_type).toUpperCase();
      if (!idsByType.has(type)) idsByType.set(type, new Set());
      idsByType.get(type)!.add(r.source_entity_id);
    }

    const ownedIds = new Map<string, Set<string>>();
    await Promise.all(
      [...idsByType.entries()].map(async ([type, ids]) => {
        const idList = [...ids];
        let rows: Array<{ id: string }> = [];
        if (type === 'TASK') {
          rows = await this.prisma.tasks.findMany({ where: { id: { in: idList }, user_id: userId }, select: { id: true } });
        } else if (type === 'NOTE') {
          rows = await this.prisma.notes.findMany({ where: { id: { in: idList }, user_id: userId }, select: { id: true } });
        } else if (type === 'EVENT') {
          rows = await this.prisma.events.findMany({ where: { id: { in: idList }, user_id: userId }, select: { id: true } });
        } else if (type === 'CALENDAR_ENTRY') {
          rows = await this.prisma.calendar_entries.findMany({
            where: { id: { in: idList }, calendars: { user_id: userId } },
            select: { id: true },
          });
        }
        ownedIds.set(type, new Set(rows.map((row) => row.id)));
      }),
    );

    return rels.filter((r) => ownedIds.get(String(r.source_entity_type).toUpperCase())?.has(r.source_entity_id));
  }
}
