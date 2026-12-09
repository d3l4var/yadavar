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
  relation_metadata: z.record(z.any()).optional(),
});

@Injectable()
export class RelationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, q: Record<string, string | undefined>) {
    // Ownership is enforced by joining the source entity's user scope for known types.
    const rels = await this.prisma.entity_relations.findMany({
      where: {
        ...(q.relation_type ? { relation_type: q.relation_type as any } : {}),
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

  async create(userId: string, dto: any) {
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

  private async filterOwned(userId: string, rels: any[]) {
    const out: any[] = [];
    for (const r of rels) {
      try {
        await this.assertOwned(userId, r.source_entity_type, r.source_entity_id);
        out.push(r);
      } catch {
        /* skip foreign rows */
      }
    }
    return out;
  }
}
