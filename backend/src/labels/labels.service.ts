import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Prisma, type labeled_entity, type labels } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppError } from '../common/http/app-error';
import { isLabelColorAllowed, reservedNeutral } from '../common/color/neutral-colors';

/**
 * Five neutral colours are reserved for items that carry no label; a label may
 * not take one of them, or "this block has no colour of its own" stops meaning
 * anything.
 *
 * The rule lives in the service, not in a zod refine: the validation pipe turns a
 * refine failure into a generic 400 whose `details` carry zod issues, and the
 * client needs the reason. One check, one message, in `assertLabelColor`.
 */
export const LabelCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
  family: z.enum(['SUBJECT', 'PROJECT', 'CONTEXT', 'ENERGY', 'TIME', 'PRIORITY', 'BEHAVIORAL', 'PERSONAL', 'CUSTOM']),
  color: z.string().max(20).optional(),
  description: z.string().optional(),
  workflow_enabled: z.boolean().optional(),
  is_custom_family: z.boolean().optional(),
});

export const LabelUpdateSchema = LabelCreateSchema.partial().extend({
  // null clears the description (an empty string is still a value).
  description: z.string().nullable().optional(),
});

/** The entity kinds a label can attach to — the same values as the Prisma enum. */
export const LabelEntityTypeSchema = z.enum(['NOTE', 'TASK', 'EVENT', 'CALENDAR_ENTRY', 'PROJECT']);

export const LabelAssignSchema = z.object({
  entity_type: LabelEntityTypeSchema,
  entity_id: z.string().uuid(),
});

export const LabelWorkflowSchema = z.object({
  workflow_type: z.enum(['PROJECT', 'CATALYST', 'CUSTOM']),
  trigger_conditions: z.record(z.string(), z.any()).optional(),
  actions: z.record(z.string(), z.any()),
});

@Injectable()
export class LabelsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, family?: string, search?: string) {
    const labels = await this.prisma.labels.findMany({
      where: {
        user_id: userId,
        ...(family ? { family: family as Prisma.labelsWhereInput['family'] } : {}),
        ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}),
      },
      orderBy: [{ family: 'asc' }, { name: 'asc' }],
    });
    if (!labels.length) return [];
    // The board shows how much each label is used; one grouped count, not N+1.
    const counts = await this.prisma.label_relations.groupBy({
      by: ['label_id'],
      where: { label_id: { in: labels.map((label) => label.id) } },
      _count: { _all: true },
    });
    const usage = new Map(counts.map((row) => [row.label_id, row._count._all]));
    return labels.map((label) => ({ ...label, usage_count: usage.get(label.id) ?? 0 }));
  }

  /** The five neutral colours belong to unlabelled items; a label may not take one. */
  private assertLabelColor(color?: string | null) {
    if (!color || isLabelColorAllowed(color)) return;
    throw AppError.validation(`color ${color} is reserved for unlabelled items`, {
      reason: 'RESERVED_NEUTRAL_COLOR',
      neutral: reservedNeutral(color),
    });
  }

  async create(userId: string, dto: z.infer<typeof LabelCreateSchema>) {
    this.assertLabelColor(dto.color);
    const dup = await this.prisma.labels.findFirst({ where: { user_id: userId, name: dto.name } });
    if (dup) throw new AppError('CONFLICT_STATUS', `Label "${dto.name}" already exists`, 409);
    return this.prisma.labels.create({
      data: {
        user_id: userId,
        name: dto.name,
        family: dto.family,
        color: dto.color ?? null,
        description: dto.description ?? null,
        workflow_enabled: dto.workflow_enabled ?? false,
        is_custom_family: dto.is_custom_family ?? false,
      },
    });
  }

  async get(userId: string, id: string) {
    const label = await this.prisma.labels.findFirst({ where: { id, user_id: userId } });
    if (!label) throw AppError.notFound('Label', id);
    return label;
  }

  async update(userId: string, id: string, dto: z.infer<typeof LabelUpdateSchema>) {
    await this.get(userId, id);
    this.assertLabelColor(dto.color);
    return this.prisma.labels.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.family !== undefined ? { family: dto.family } : {}),
        ...(dto.color !== undefined ? { color: dto.color } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.workflow_enabled !== undefined ? { workflow_enabled: dto.workflow_enabled } : {}),
      },
    });
  }

  async remove(userId: string, id: string) {
    await this.get(userId, id);
    await this.prisma.labels.delete({ where: { id } });
    return { deleted: true };
  }

  async assign(userId: string, labelId: string, entityType: labeled_entity, entityId: string) {
    await this.get(userId, labelId);
    const existing = await this.prisma.label_relations.findFirst({
      where: { label_id: labelId, entity_type: entityType, entity_id: entityId },
    });
    if (existing) return existing;
    return this.prisma.label_relations.create({
      data: { label_id: labelId, entity_type: entityType, entity_id: entityId },
    });
  }

  async unassign(userId: string, labelId: string, entityType: labeled_entity, entityId: string) {
    await this.get(userId, labelId);
    await this.prisma.label_relations.deleteMany({
      where: { label_id: labelId, entity_type: entityType, entity_id: entityId },
    });
    return { deleted: true };
  }

  async entities(userId: string, labelId: string, entityType?: labeled_entity) {
    const label = await this.get(userId, labelId);
    const rels = await this.prisma.label_relations.findMany({
      where: { label_id: labelId, ...(entityType ? { entity_type: entityType } : {}) },
    });
    const idsByType = (t: string) => rels.filter((r) => r.entity_type === t).map((r) => r.entity_id);
    const [notes, tasks, events, calendarEntries] = await Promise.all([
      this.prisma.notes.findMany({ where: { id: { in: idsByType('NOTE') }, user_id: userId } }),
      this.prisma.tasks.findMany({ where: { id: { in: idsByType('TASK') }, user_id: userId } }),
      this.prisma.events.findMany({ where: { id: { in: idsByType('EVENT') }, user_id: userId } }),
      this.prisma.calendar_entries.findMany({
        where: { id: { in: idsByType('CALENDAR_ENTRY') }, calendars: { user_id: userId } },
      }),
    ]);
    return {
      label_id: label.id,
      label_name: label.name,
      entities: { notes, tasks, events, calendar_entries: calendarEntries },
    };
  }

  async enableWorkflow(userId: string, labelId: string, dto: z.infer<typeof LabelWorkflowSchema>) {
    await this.get(userId, labelId);
    const wf = await this.prisma.label_workflows.upsert({
      where: { label_id_workflow_type: { label_id: labelId, workflow_type: dto.workflow_type } },
      create: {
        label_id: labelId,
        workflow_type: dto.workflow_type,
        trigger_conditions: dto.trigger_conditions ?? {},
        actions: dto.actions,
        is_active: true,
      },
      update: {
        trigger_conditions: dto.trigger_conditions ?? {},
        actions: dto.actions,
        is_active: true,
      },
    });
    await this.prisma.labels.update({ where: { id: labelId }, data: { workflow_enabled: true } });
    return wf;
  }

  /**
   * Attach labels to an entity (used by tasks/notes/events/calendar on
   * create/update). `client` lets a caller run the assignment inside its own
   * transaction (the tasks.update core does): without it the writes would land
   * on a separate connection and could not roll back with the caller's
   * transaction.
   */
  async assignMany(
    userId: string,
    labelIds: string[] | undefined,
    entityType: labeled_entity,
    entityId: string,
    client: Prisma.TransactionClient = this.prisma as unknown as Prisma.TransactionClient,
  ) {
    if (!labelIds?.length) return;
    const owned = await client.labels.findMany({ where: { id: { in: labelIds }, user_id: userId } });
    if (owned.length !== labelIds.length) throw AppError.validation('One or more labels do not exist');
    await client.label_relations.createMany({
      data: owned.map((l) => ({ label_id: l.id, entity_type: entityType, entity_id: entityId })),
      skipDuplicates: true,
    });
  }

  async replaceMany(
    userId: string,
    labelIds: string[] | undefined,
    entityType: labeled_entity,
    entityId: string,
    client: Prisma.TransactionClient = this.prisma as unknown as Prisma.TransactionClient,
  ) {
    if (labelIds === undefined) return;
    await client.label_relations.deleteMany({ where: { entity_type: entityType, entity_id: entityId } });
    await this.assignMany(userId, labelIds, entityType, entityId, client);
  }

  /** Batch lookup: entityId -> Label[] for response hydration. */
  async labelsFor(entityType: labeled_entity, entityIds: string[]): Promise<Map<string, labels[]>> {
    if (!entityIds.length) return new Map<string, labels[]>();
    const rels = await this.prisma.label_relations.findMany({
      where: { entity_type: entityType, entity_id: { in: entityIds } },
      include: { labels: true },
    });
    const map = new Map<string, labels[]>();
    for (const r of rels) {
      const arr = map.get(r.entity_id) ?? [];
      arr.push(r.labels);
      map.set(r.entity_id, arr);
    }
    return map;
  }
}
