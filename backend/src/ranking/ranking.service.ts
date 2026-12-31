import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppError } from '../common/http/app-error';
import { transitionLifecycle } from '../tasks/task-lifecycle';
import {
  ENGINE_VERSION,
  TIE_BREAK,
  rankTasks,
  validateWeights,
  type ExecutionEvent,
  type Level,
  type RankingContext,
  type RankingWeights,
  type ScoredTask,
  type TaskInput,
} from './score';
import { energyCapacity, localParts, parseWorkingHours, safeTimezone, timeCapacity, wallClockToUtc } from './capacity';
import { adaptWeights, summarizeFeedback, ADAPTIVE_WINDOW_DAYS, type AdaptiveResult } from './adaptive';

const HISTORY_DAYS = 90;
const MAX_TASKS = 500;

const FIXED_TYPES = ['FIXED_COMMITMENT', 'SHARED_COMMITMENT'] as const;

interface ContextMeta {
  now: string;
  weights: RankingWeights;
  tie_break: string;
  timezone: string;
  local_date: string;
  checkin: { energy: Level | null; focus: string | null; minutes_available: number | null; skipped: boolean } | null;
  capacity: { time_minutes: number; source: string; confidence: number; detail: unknown };
  energy: { minutes: number | null; source: string };
  filters: { context: string | null; energy_level: string | null };
}

@Injectable()
export class RankingService {
  constructor(private readonly prisma: PrismaService) {}

  // ------------------------------------------------------------ weights

  async activeWeights(): Promise<{ version: number; weights: RankingWeights }> {
    const row = await this.prisma.ranking_weights.findFirst({
      where: { is_active: true },
      orderBy: { version: 'desc' },
    });
    if (!row) throw new AppError('INTERNAL_ERROR', 'No active ranking weights', 500);
    const weights = row.weights as unknown as RankingWeights;
    validateWeights(weights);
    return { version: row.version, weights };
  }

  async listWeights() {
    const rows = await this.prisma.ranking_weights.findMany({ orderBy: { version: 'desc' } });
    return {
      active: rows.find((row) => row.is_active) ?? null,
      history: rows,
    };
  }

  /**
   * Weights are product-wide, so changing them is an operator action. There is
   * no role system yet, so the allowlist is env-driven and closed by default:
   * with RANKING_ADMIN_EMAILS unset the endpoint refuses everyone and weights
   * stay at the seeded version.
   */
  private assertWeightsAdmin(email: string) {
    const allowlist = (process.env.RANKING_ADMIN_EMAILS ?? '')
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean);
    if (!allowlist.includes(email.toLowerCase())) {
      throw new AppError('FORBIDDEN', 'Changing ranking weights requires operator access', 403);
    }
  }

  /**
   * Weights are immutable: a change creates a new version and deactivates the
   * previous one, so an old snapshot can always be replayed with the weights it
   * recorded.
   */
  async createWeightsVersion(email: string, weights: RankingWeights) {
    this.assertWeightsAdmin(email);
    // A bad payload is a client error, not a server fault.
    try {
      validateWeights(weights);
    } catch (error) {
      throw AppError.validation((error as Error).message);
    }
    return this.prisma.$transaction(async (tx) => {
      const last = await tx.ranking_weights.findFirst({ orderBy: { version: 'desc' } });
      const version = (last?.version ?? 0) + 1;
      await tx.ranking_weights.updateMany({ where: { is_active: true }, data: { is_active: false } });
      return tx.ranking_weights.create({ data: { version, weights: weights as object, is_active: true } });
    });
  }

  // ------------------------------------------------------------ context

  async buildContext(
    userId: string,
    now: Date,
    filters: { context?: string; energy_level?: string } = {},
    weights?: RankingWeights,
  ) {
    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { timezone: true } });
    const timezone = safeTimezone(user?.timezone);
    const parts = localParts(now, timezone);
    const localDate = new Date(`${parts.dateKey}T00:00:00.000Z`);

    const checkin = await this.prisma.daily_checkins.findUnique({
      where: { user_id_local_date: { user_id: userId, local_date: localDate } },
    });

    const ruleRow = await this.prisma.planning_rules.findFirst({
      where: { rule_type: 'WORKING_HOURS', planning_profiles: { user_id: userId, is_active: true } },
      select: { rule_value: true },
    });

    const dayStart = new Date(wallClockToUtc(parts, 0));
    const dayEnd = new Date(wallClockToUtc(parts, 24 * 60));
    const busy = await this.prisma.calendar_entries.findMany({
      where: {
        calendars: { user_id: userId },
        deleted_at: null,
        entry_type: { in: [...FIXED_TYPES] as never },
        start_at: { lt: dayEnd },
        end_at: { gt: dayStart },
      },
      select: { start_at: true, end_at: true },
    });

    const capacity = timeCapacity({
      rule: parseWorkingHours(ruleRow?.rule_value),
      now,
      timezone,
      busy: busy.map((block) => ({ start: block.start_at, end: block.end_at })),
    });
    const energy = energyCapacity((checkin?.energy as Level | null) ?? null);

    const meta: ContextMeta = {
      now: now.toISOString(),
      weights: weights ?? ({} as RankingWeights),
      tie_break: TIE_BREAK,
      timezone,
      local_date: parts.dateKey,
      checkin: checkin
        ? {
            energy: (checkin.energy as Level | null) ?? null,
            focus: checkin.focus ?? null,
            minutes_available: checkin.minutes_available ?? null,
            skipped: checkin.skipped,
          }
        : null,
      capacity: { time_minutes: capacity.time_minutes, source: capacity.source, confidence: capacity.confidence, detail: capacity.detail },
      energy,
      filters: { context: filters.context ?? null, energy_level: filters.energy_level ?? null },
    };

    const context: RankingContext = {
      now,
      checkin: checkin ? { energy: (checkin.energy as Level | null) ?? null } : null,
      capacity: { time_minutes: capacity.time_minutes, source: capacity.source, confidence: capacity.confidence },
    };

    return { context, meta, timezone, parts, localDate };
  }

  // ------------------------------------------------------------ ranking

  private async loadTasks(userId: string, filters: { context?: string; energy_level?: string }) {
    return this.prisma.tasks.findMany({
      where: {
        user_id: userId,
        deleted_at: null,
        ...(filters.context ? { context: filters.context } : {}),
        ...(filters.energy_level ? { energy_level: filters.energy_level as never } : {}),
      },
      select: {
        id: true,
        title: true,
        status: true,
        context: true,
        created_at: true,
        user_priority: true,
        importance: true,
        due_date: true,
        energy_level: true,
        estimated_duration_minutes: true,
        scheduled_slot_id: true,
        execution_readiness: true,
        system_ranking: true,
      },
      orderBy: { created_at: 'asc' },
      take: MAX_TASKS,
    });
  }

  private async loadHistory(userId: string, taskIds: string[], now: Date) {
    if (!taskIds.length) return new Map<string, ExecutionEvent[]>();
    const rows = await this.prisma.task_execution_events.findMany({
      where: { user_id: userId, task_id: { in: taskIds }, occurred_at: { gte: new Date(now.getTime() - HISTORY_DAYS * 86_400_000) } },
      select: { task_id: true, kind: true, occurred_at: true },
      orderBy: { occurred_at: 'asc' },
    });
    const map = new Map<string, ExecutionEvent[]>();
    for (const row of rows) {
      const list = map.get(row.task_id) ?? [];
      list.push({ kind: row.kind as ExecutionEvent['kind'], occurred_at: row.occurred_at });
      map.set(row.task_id, list);
    }
    return map;
  }

  private async fixedBlockTaskIds(userId: string, tasks: Array<{ id: string; scheduled_slot_id: string | null }>, now: Date) {
    const slotIds = tasks.map((task) => task.scheduled_slot_id).filter((id): id is string => !!id);
    if (!slotIds.length) return [];
    const blocks = await this.prisma.calendar_entries.findMany({
      where: { id: { in: slotIds }, deleted_at: null, start_at: { lte: now }, end_at: { gte: now } },
      select: { id: true },
    });
    const live = new Set(blocks.map((block) => block.id));
    return tasks.filter((task) => task.scheduled_slot_id && live.has(task.scheduled_slot_id)).map((task) => task.id);
  }

  /**
   * Ranks the user's tasks right now. Nothing is persisted here: a snapshot is
   * written only when the caller explicitly asks for one.
   */
  async rank(userId: string, opts: { context?: string; energy_level?: string; now?: Date } = {}) {
    const now = opts.now ?? new Date();
    const { version, weights: storedWeights } = await this.activeWeights();
    // AI-011 — the operator's version stays the source of truth; the user's own
    // recent feedback only nudges it for this ranking (bounded, explainable).
    const adaptive = adaptWeights(storedWeights, await this.feedbackStats(userId, now));
    const weights = adaptive.weights;
    const built = await this.buildContext(userId, now, opts, weights);

    const rows = await this.loadTasks(userId, opts);
    const history = await this.loadHistory(userId, rows.map((row) => row.id), now);
    const inFixedBlock = await this.fixedBlockTaskIds(userId, rows, now);

    const inputs: TaskInput[] = rows.map((row) => ({
      id: row.id,
      status: row.status,
      created_at: row.created_at,
      user_priority: row.user_priority as Level | null,
      importance: row.importance as Level | null,
      due_date: row.due_date,
      energy_level: row.energy_level as Level | null,
      estimated_duration_minutes: row.estimated_duration_minutes,
      scheduled_slot_id: row.scheduled_slot_id,
      execution_events: history.get(row.id) ?? [],
    }));

    const ranked = rankTasks(inputs, { ...built.context, inFixedBlock }, weights);
    return {
      ranked,
      meta: built.meta,
      weightsVersion: version,
      rows,
      adaptive: {
        applied: adaptive.applied,
        reason: adaptive.reason,
        adjustments: adaptive.adjustments,
        based_on: adaptive.based_on,
      },
    };
  }

  /**
   * AI-011 — the user's own feedback in the adaptive window, summarised. A
   * missing table (older double) is an empty history, not a crash.
   */
  async feedbackStats(userId: string, now: Date = new Date()) {
    const since = new Date(now.getTime() - ADAPTIVE_WINDOW_DAYS * 24 * 3_600_000);
    const rows =
      (await this.prisma.ranking_feedback.findMany({
        where: { user_id: userId, created_at: { gte: since } },
        select: { action: true, reason: true },
      })) ?? [];
    return summarizeFeedback(rows);
  }

  /** AI-011 — what the feedback loop currently knows about this user. */
  async feedbackSummary(userId: string, now: Date = new Date()) {
    const { version, weights } = await this.activeWeights();
    const stats = await this.feedbackStats(userId, now);
    const adaptive: AdaptiveResult = adaptWeights(weights, stats);
    return {
      window_days: ADAPTIVE_WINDOW_DAYS,
      stats,
      weights_version: version,
      stored_weights: weights,
      adaptive: {
        applied: adaptive.applied,
        reason: adaptive.reason,
        adjustments: adaptive.adjustments,
        weights: adaptive.weights,
      },
    };
  }

  /** Persists a snapshot; a failure here fails the request — never a dangling id. */
  async persistSnapshot(userId: string, meta: ContextMeta, weightsVersion: number, items: Array<ScoredTask & Record<string, unknown>>) {
    const row = await this.prisma.ranking_snapshots.create({
      data: {
        user_id: userId,
        weights_version: weightsVersion,
        engine_version: ENGINE_VERSION,
        context: meta as unknown as object,
        items: items as unknown as object,
      },
      select: { id: true, computed_at: true },
    });
    return row;
  }

  async getSnapshot(userId: string, id: string) {
    const row = await this.prisma.ranking_snapshots.findFirst({ where: { id, user_id: userId } });
    if (!row) throw AppError.notFound('Snapshot', id);
    return row;
  }

  /**
   * Next actions. The response keeps every field the old endpoint returned and
   * only adds new ones, so existing clients keep working.
   */
  async nextActions(
    userId: string,
    q: Record<string, string | undefined>,
    opts: { now?: Date } = {},
  ) {
    const limit = Math.min(Number(q.limit ?? 10) || 10, 50);
    const { ranked, meta, weightsVersion, rows } = await this.rank(userId, {
      context: q.context,
      energy_level: q.energy_level,
      now: opts.now,
    });

    const byId = new Map<string, (typeof rows)[number]>(rows.map((row) => [row.id, row] as const));
    const next = ranked.ready.slice(0, limit).map((item) => {
      const task = byId.get(item.task_id)!;
      return {
        // legacy fields — unchanged
        id: task.id,
        title: task.title,
        status: task.status,
        context: task.context,
        energy_level: task.energy_level,
        estimated_duration_minutes: task.estimated_duration_minutes,
        due_date: task.due_date,
        execution_readiness: task.execution_readiness,
        system_ranking: task.system_ranking,
        // P2.1 additions
        rank: item.rank,
        score: item.score,
        confidence: item.confidence,
        components: item.components,
        reasons: item.reasons,
        flags: item.flags,
      };
    });

    let snapshotId: string | undefined;
    if (q.snapshot === 'true') {
      // Store the tie-break inputs too, so the order can be verified later.
      const items = ranked.ready.map((item) => {
        const task = byId.get(item.task_id)!;
        return {
          ...item,
          status: task.status,
          due_at: task.due_date ? new Date(task.due_date).toISOString() : null,
          created_at: new Date(task.created_at).toISOString(),
        };
      });
      const snapshot = await this.persistSnapshot(userId, meta, weightsVersion, items);
      snapshotId = snapshot.id;
    }

    return {
      context: q.context ?? null,
      energy_level: q.energy_level ?? null,
      capacity: meta.capacity,
      energy: meta.energy,
      weights_version: weightsVersion,
      engine_version: ENGINE_VERSION,
      ...(snapshotId ? { snapshot_id: snapshotId } : {}),
      next_actions: next,
      // The engine only knows ids; the title makes the blocked list readable
      // without a second round trip.
      blocked: ranked.blocked.map((item) => ({
        ...item,
        title: byId.get(item.task_id)?.title ?? '',
      })),
      excluded: ranked.excluded,
    };
  }

  // ------------------------------------------------------------ check-ins

  async upsertCheckin(
    userId: string,
    dto: { local_date?: string; energy?: Level | null; focus?: 'SCATTERED' | 'OK' | 'DEEP' | null; minutes_available?: number | null },
    now: Date = new Date(),
  ) {
    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { timezone: true } });
    const timezone = safeTimezone(user?.timezone);
    const dateKey = dto.local_date ?? localParts(now, timezone).dateKey;
    const localDate = new Date(`${dateKey}T00:00:00.000Z`);

    return this.prisma.daily_checkins.upsert({
      where: { user_id_local_date: { user_id: userId, local_date: localDate } },
      create: {
        user_id: userId,
        local_date: localDate,
        energy: (dto.energy ?? null) as never,
        focus: (dto.focus ?? null) as never,
        minutes_available: dto.minutes_available ?? null,
      },
      update: {
        ...(dto.energy !== undefined ? { energy: (dto.energy ?? null) as never } : {}),
        ...(dto.focus !== undefined ? { focus: (dto.focus ?? null) as never } : {}),
        ...(dto.minutes_available !== undefined ? { minutes_available: dto.minutes_available ?? null } : {}),
        skipped: false,
        updated_at: new Date(),
      },
    });
  }

  async todayCheckin(userId: string, now: Date = new Date()) {
    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { timezone: true } });
    const parts = localParts(now, safeTimezone(user?.timezone));
    const localDate = new Date(`${parts.dateKey}T00:00:00.000Z`);
    const checkin = await this.prisma.daily_checkins.findUnique({
      where: { user_id_local_date: { user_id: userId, local_date: localDate } },
    });
    return { checkin, prompt: { should_ask: !checkin }, local_date: parts.dateKey };
  }

  async skipCheckin(userId: string, now: Date = new Date()) {
    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { timezone: true } });
    const parts = localParts(now, safeTimezone(user?.timezone));
    const localDate = new Date(`${parts.dateKey}T00:00:00.000Z`);
    return this.prisma.daily_checkins.upsert({
      where: { user_id_local_date: { user_id: userId, local_date: localDate } },
      create: { user_id: userId, local_date: localDate, skipped: true },
      update: { skipped: true, updated_at: new Date() },
    });
  }

  async listCheckins(userId: string, from?: string, to?: string) {
    return this.prisma.daily_checkins.findMany({
      where: {
        user_id: userId,
        ...(from || to
          ? {
              local_date: {
                ...(from ? { gte: new Date(`${from}T00:00:00.000Z`) } : {}),
                ...(to ? { lte: new Date(`${to}T00:00:00.000Z`) } : {}),
              },
            }
          : {}),
      },
      orderBy: { local_date: 'desc' },
      take: 90,
    });
  }

  // ------------------------------------------------------------ feedback

  /** Canonical fingerprint of the semantic request body (single source of truth). */
  static requestHash(payload: Record<string, unknown>) {
    const canonical = JSON.stringify(payload, Object.keys(payload).sort());
    return createHash('sha256').update(canonical).digest('hex');
  }

  /**
   * Idempotent feedback: replaying the exact same request returns the stored
   * result instead of failing, because a lost response must not look like a
   * failed action. Only a reused key with a *different* body is a conflict.
   */
  async submitFeedback(
    userId: string,
    dto: {
      snapshot_id: string;
      task_id: string;
      action: 'ACCEPT' | 'REJECT' | 'PICK_OTHER' | 'SNOOZE';
      reason?: 'MISFIT' | 'NO_TIME' | 'LOW_ENERGY' | 'BLOCKED' | 'PRIORITY_CHANGED' | 'CONSCIOUS_CHOICE' | null;
      picked_task_id?: string | null;
      idempotency_key: string;
    },
  ) {
    const hash = RankingService.requestHash({
      snapshot_id: dto.snapshot_id,
      task_id: dto.task_id,
      action: dto.action,
      reason: dto.reason ?? null,
      picked_task_id: dto.picked_task_id ?? null,
    });

    const replay = async () => {
      const existing = await this.prisma.ranking_feedback.findUnique({
        where: { user_id_idempotency_key: { user_id: userId, idempotency_key: dto.idempotency_key } },
      });
      if (!existing) return null;
      if (existing.request_hash !== hash) {
        throw new AppError('CONFLICT_STATUS', 'IDEMPOTENCY_KEY_REUSED', 409);
      }
      return { ...existing, replayed: true };
    };

    const already = await replay();
    if (already) return already;

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Ownership is checked inside the transaction: a foreign key alone does
        // not prove that snapshot, task and user belong together.
        const snapshot = await tx.ranking_snapshots.findFirst({
          where: { id: dto.snapshot_id, user_id: userId },
          select: { items: true },
        });
        if (!snapshot) throw AppError.notFound('Snapshot', dto.snapshot_id);

        const items = (snapshot.items as Array<{ task_id: string }>) ?? [];
        if (!items.some((item) => item.task_id === dto.task_id)) {
          throw AppError.validation('Task is not part of this snapshot');
        }
        if (dto.action === 'PICK_OTHER') {
          if (!dto.picked_task_id) throw AppError.validation('picked_task_id is required for PICK_OTHER');
          if (!items.some((item) => item.task_id === dto.picked_task_id)) {
            throw AppError.validation('picked_task_id is not part of this snapshot');
          }
        }

        return tx.ranking_feedback.create({
          data: {
            user_id: userId,
            snapshot_id: dto.snapshot_id,
            task_id: dto.task_id,
            action: dto.action,
            reason: (dto.reason ?? null) as never,
            picked_task_id: dto.picked_task_id ?? null,
            idempotency_key: dto.idempotency_key,
            request_hash: hash,
          },
        });
      });
    } catch (error) {
      // A concurrent duplicate rolls the transaction back; the winner's row is
      // then replayed instead of surfacing a database error.
      if (RankingService.isUniqueViolation(error)) {
        const again = await replay();
        if (again) return again;
      }
      throw error;
    }
  }

  private static isUniqueViolation(error: unknown): boolean {
    return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002';
  }

  // ------------------------------------------------------------ execution events

  async addExecutionEvent(
    userId: string,
    taskId: string,
    dto: { kind: 'STARTED' | 'RESUMED' | 'PAUSED' | 'ABANDONED' | 'COMPLETED' | 'BLOCKED'; minutes?: number | null; note?: string | null },
  ) {
    return this.prisma.$transaction(async (tx) => {
      const task = await tx.tasks.findFirst({ where: { id: taskId, user_id: userId, deleted_at: null } });
      if (!task) throw AppError.notFound('Task', taskId);
      if (dto.kind === 'STARTED' && task.status === 'COMPLETED') {
        throw AppError.validation('Cannot start a task that is already completed');
      }

      const event = await tx.task_execution_events.create({
        data: { task_id: taskId, user_id: userId, kind: dto.kind, minutes: dto.minutes ?? null, note: dto.note ?? null },
      });

      // A COMPLETED attempt finishes the task itself: otherwise the task stays
      // READY and can be "started" again, which is exactly what the guard above
      // is meant to prevent. The status move is the shared lifecycle transition
      // (guarded write, row lock); the event recorded above is the one this
      // endpoint was asked for, so the transition does not add a second one.
      if (dto.kind === 'COMPLETED') {
        await transitionLifecycle(tx, userId, [taskId], 'COMPLETED', {
          recordEvent: false,
          data: () =>
            task.actual_duration_minutes == null && dto.minutes != null
              ? { actual_duration_minutes: dto.minutes }
              : {},
        });
      }
      return event;
    });
  }

  async listExecutionEvents(userId: string, taskId: string) {
    const task = await this.prisma.tasks.findFirst({ where: { id: taskId, user_id: userId, deleted_at: null }, select: { id: true } });
    if (!task) throw AppError.notFound('Task', taskId);

    const events = await this.prisma.task_execution_events.findMany({
      where: { task_id: taskId, user_id: userId },
      orderBy: { occurred_at: 'desc' },
      take: 100,
    });

    return {
      events,
      summary: {
        started: events.filter((event) => event.kind === 'STARTED').length,
        completed: events.filter((event) => event.kind === 'COMPLETED').length,
        abandoned: events.filter((event) => event.kind === 'ABANDONED').length,
        blocked: events.filter((event) => event.kind === 'BLOCKED').length,
      },
    };
  }
}
