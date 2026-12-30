import { Prisma } from '@prisma/client';
import { AppError } from '../common/http/app-error';

/**
 * The task lifecycle — one place that decides what a status change means.
 *
 * A task's status is not just a column: moving it is what the execution history
 * (`task_execution_events`) is made of, and the ranking engine, the time
 * estimates and Continue Assist all read that history. When a status changed
 * without an event the history lied: a task started from the list looked
 * "never attempted", a bulk completion counted no success, and a pause was
 * invisible. Every writer therefore goes through `transitionLifecycle`.
 *
 * The mapping below is the contract:
 *
 *   → IN_PROGRESS   STARTED   (RESUMED when the task was already IN_PROGRESS
 *                              and the caller explicitly resumes)
 *   → COMPLETED     COMPLETED
 *   → BLOCKED/STUCK BLOCKED
 *   → CANCELED      ABANDONED
 *   → INBOX/READY/SCHEDULED  PAUSED when leaving IN_PROGRESS, otherwise none
 *   → ARCHIVED      none — archiving is not an execution event
 *
 * A status that does not move produces no write and no event, so repeating a
 * request is idempotent instead of duplicating history.
 */

export const TASK_STATUSES = [
  'INBOX',
  'READY',
  'SCHEDULED',
  'IN_PROGRESS',
  'COMPLETED',
  'BLOCKED',
  'STUCK',
  'CANCELED',
  'ARCHIVED',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export type ExecutionKind = 'STARTED' | 'RESUMED' | 'PAUSED' | 'ABANDONED' | 'COMPLETED' | 'BLOCKED';

/**
 * Statuses only a dedicated lifecycle route may set: `POST /tasks/:id/start`
 * (and `/assist/start`), `POST /tasks/:id/complete` and `POST /tasks/:id/schedule`.
 * The general `PATCH /tasks/:id` refuses them — a status that starts, finishes or
 * schedules a task has a route with its own guards and must not be reachable by
 * a field edit.
 */
export const LIFECYCLE_ONLY_STATUSES: readonly TaskStatus[] = ['IN_PROGRESS', 'COMPLETED', 'SCHEDULED'];

/**
 * Statuses `PATCH /tasks/:id` may set: reopening (INBOX, READY) and the states
 * that have no dedicated route (BLOCKED, STUCK, CANCELED, ARCHIVED). They still
 * go through the lifecycle transition, so the execution event is recorded.
 */
export const PATCHABLE_STATUSES: readonly TaskStatus[] = ['INBOX', 'READY', 'BLOCKED', 'STUCK', 'CANCELED', 'ARCHIVED'];

export function executionEventFor(from: TaskStatus, to: TaskStatus, opts: { resume?: boolean } = {}): ExecutionKind | null {
  if (from === to) return opts.resume && to === 'IN_PROGRESS' ? 'RESUMED' : null;
  switch (to) {
    case 'IN_PROGRESS':
      return 'STARTED';
    case 'COMPLETED':
      return 'COMPLETED';
    case 'BLOCKED':
    case 'STUCK':
      return 'BLOCKED';
    case 'CANCELED':
      return 'ABANDONED';
    case 'INBOX':
    case 'READY':
    case 'SCHEDULED':
      return from === 'IN_PROGRESS' ? 'PAUSED' : null;
    default:
      return null;
  }
}

export type LockedTask = { id: string; title: string; status: TaskStatus };

export type LifecycleOptions = {
  /** An explicit resume: IN_PROGRESS → IN_PROGRESS records RESUMED. */
  resume?: boolean;
  /** Event note, unless `after` returns one. */
  note?: string | null;
  /** Extra columns written with the transition (e.g. completed_at is already set). */
  data?: (row: LockedTask) => Prisma.tasksUncheckedUpdateManyInput;
  /** Runs after the row lock and before the write; may throw to refuse the transition. */
  before?: (row: LockedTask) => Promise<void>;
  /** Runs after the guarded write; returns the event note (e.g. the step it started). */
  after?: (row: LockedTask) => Promise<string | null | undefined>;
  /**
   * Whether this call records the execution event itself (default true). The
   * execution-events endpoint records the event the caller asked for (it carries
   * `minutes` and a note) and only borrows the guarded status write.
   */
  recordEvent?: boolean;
};

export type LifecycleTransition = {
  task_id: string;
  title: string;
  from: TaskStatus;
  to: TaskStatus;
  kind: ExecutionKind | null;
};

export type LifecycleResult = { affected: number; transitions: LifecycleTransition[] };

/**
 * Move one or more tasks to `to`, recording one execution event per real
 * change. Must run inside a transaction: the lock, the guarded write and the
 * event have to stand or fall together.
 *
 * Order per task:
 *   1. ownership filter (`user_id`, not deleted) — a foreign id is never touched;
 *   2. `SELECT … FOR UPDATE` in id order — two overlapping selections queue on
 *      the same rows instead of deadlocking, and the status read here is the one
 *      the guarded update is allowed to move;
 *   3. `updateMany` with `status = from` — a concurrent writer that already
 *      moved the row makes this match zero rows, and the loser records nothing;
 *   4. execution event for the mapping above, with the note the caller asked for.
 */
export async function transitionLifecycle(
  client: Prisma.TransactionClient,
  userId: string,
  ids: string[],
  to: TaskStatus,
  opts: LifecycleOptions = {},
): Promise<LifecycleResult> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return { affected: 0, transitions: [] };

  const owned = (await client.tasks.findMany({
    where: { id: { in: unique }, user_id: userId, deleted_at: null },
    select: { id: true },
    orderBy: { id: 'asc' },
  })) ?? [];

  const transitions: LifecycleTransition[] = [];
  for (const { id } of owned) {
    const locked = await client.$queryRaw<LockedTask[]>`
      SELECT id, title, status FROM tasks WHERE id = ${id}::uuid FOR UPDATE`;
    const row = locked?.[0];
    if (!row) continue;

    const from = row.status;
    const kind = executionEventFor(from, to, { resume: opts.resume });
    if (from === to && !kind) continue; // already there: no write, no event

    if (opts.before) await opts.before(row);

    const changed = await client.tasks.updateMany({
      where: { id: row.id, user_id: userId, deleted_at: null, status: from },
      data: {
        status: to,
        completed_at: to === 'COMPLETED' ? new Date() : null,
        ...(opts.data ? opts.data(row) : {}),
      } as Prisma.tasksUncheckedUpdateManyInput,
    });
    if (changed.count === 0) continue; // lost the race; the winner owns the event

    let note = opts.note ?? null;
    if (opts.after) note = (await opts.after(row)) ?? note;

    if (kind && opts.recordEvent !== false) {
      await client.task_execution_events.create({
        data: { task_id: row.id, user_id: userId, kind, note },
      });
    }
    transitions.push({ task_id: row.id, title: row.title, from, to, kind });
  }
  return { affected: transitions.length, transitions };
}

/** Refuse a status that has its own route on the general PATCH, naming that route. */
export function assertPatchableStatus(status: TaskStatus): void {
  if (PATCHABLE_STATUSES.includes(status)) return;
  if (status === 'SCHEDULED') {
    throw AppError.validation('"SCHEDULED" is set by POST /tasks/:id/schedule, not by PATCH');
  }
  throw AppError.validation(
    `"${status}" is a lifecycle transition; use POST /tasks/:id/start, POST /tasks/:id/complete or POST /tasks/:id/assist/start`,
  );
}
