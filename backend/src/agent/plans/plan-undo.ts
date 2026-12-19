/**
 * AX-3 — Plan Undo Logic (ADR-A01 §4.3, §7 risk: "ADHD user over-trust")
 *
 * Pure functions for computing the undo plan. The service calls these and
 * performs the actual I/O (calling delete tools on the created resources).
 *
 * Undo reverses write steps in reverse order:
 *   * a step that created a task → calls tasks.delete with that task's id
 *   * a step that created a calendar entry → calls calendar.delete
 *   * a step that updated a task → calls tasks.update with the previous
 *     values the tool recorded in its own result (A3.2)
 *   * read steps are not undoable (nothing was created)
 *   * steps that FAILED or were SKIPPED are not undoable
 *
 * The undo map (tool name → undo tool name) is maintained here so the
 * service doesn't need to know which tool reverses which. Adding a new write
 * tool means adding one line here — or a dedicated builder below, when the
 * inverse is not a delete.
 */
import type { StepResult } from './plan-executor';

/**
 * Maps a write tool to its undo tool.
 *
 * create→delete is reversible by deletion. tasks.update is its own inverse:
 * the tool records `previous` in its step result, so undo re-applies the old
 * values instead of deleting the task. The names must match the registered
 * write tools exactly (`events.create`, not `calendar.create`) — a name the
 * registry does not know fails at undo time.
 */
const UNDO_MAP: Record<string, string> = {
  'tasks.create': 'tasks.delete',
  'notes.create': 'notes.delete',
  'events.create': 'events.delete',
  'tasks.update': 'tasks.update',
};

/**
 * The input key each delete tool expects for the resource id.
 *
 * The write tools are `.strict()` and name their id parameter after the
 * entity (`task_id`, `note_id`, `entry_id`) — passing `{ id }` is a 400.
 */
const UNDO_ID_KEY: Record<string, string> = {
  'tasks.delete': 'task_id',
  'notes.delete': 'note_id',
  'events.delete': 'entry_id',
};

/** Build the input object an undo (delete) tool expects for a resource id. */
export function buildUndoInput(undoTool: string, resourceId: string): Record<string, string> {
  const key = UNDO_ID_KEY[undoTool];
  if (!key) return {};
  return { [key]: resourceId };
}

/**
 * Build the input for undoing a tasks.update step, from the `previous`
 * payload the tool recorded in its own result.
 *
 * The tool only writes `previous` for the fields the step actually changed,
 * so the undo input is exactly the set of fields to put back. Two honesty
 * rules:
 *   * a previous value the tool cannot express (an empty due_date or
 *     priority) makes the step un-undoable — a partial restore that claims
 *     success would be worse than a failed one the user can see;
 *   * status restoration is limited to the two transitions the tool accepts
 *     (READY / IN_PROGRESS) — undo cannot invent a third state.
 */
export function buildUpdateUndoInput(step: StepResult): Record<string, unknown> | null {
  if (step.result == null || typeof step.result !== 'object') return null;
  const result = step.result as Record<string, unknown>;
  const previous = result.previous;
  if (previous == null || typeof previous !== 'object') return null;

  const taskId = extractResourceId(step.result);
  if (!taskId) return null;

  const undo: Record<string, unknown> = { task_id: taskId };
  for (const [field, value] of Object.entries(previous as Record<string, unknown>)) {
    if (field === 'status') {
      if (value !== 'READY' && value !== 'IN_PROGRESS') return null;
      undo.status = value;
      continue;
    }
    if (value === null || value === undefined) return null;
    if (field === 'due_date') {
      const iso = value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
      if (Number.isNaN(Date.parse(iso))) return null;
      undo.due_date = iso;
      continue;
    }
    undo[field] = value;
  }
  // A restore that would change nothing must not claim success.
  return Object.keys(undo).length > 1 ? undo : null;
}

/**
 * An undo action the service should perform for one step.
 * For create steps, `resource_id` names the created resource and the delete
 * tool's input is built from UNDO_ID_KEY. For tasks.update steps,
 * `undo_input` carries the full restore payload, and the service prefers it.
 */
export interface UndoAction {
  index: number;
  original_tool: string;
  undo_tool: string | null;
  /** The id of the created resource, extracted from the step result. */
  resource_id: string | null;
  /** Full input for tools that restore values (tasks.update). */
  undo_input: Record<string, unknown> | null;
  reason: string;
}

/**
 * Given the execution results, compute which steps can be undone and in
 * what order. Undo is REVERSE order (last write first, first write last).
 *
 * Steps that are NOT undoable:
 *   * read steps (nothing to undo)
 *   * steps that FAILED (nothing was created)
 *   * steps that were SKIPPED
 *   * steps whose tool is not in UNDO_MAP (unknown undo tool)
 *   * update steps whose recorded previous values are not restorable
 */
export function computeUndoActions(steps: StepResult[]): UndoAction[] {
  const undoable = steps
    .filter((s) => s.status === 'OK' && s.kind === 'write')
    .filter((s) => UNDO_MAP[s.tool] !== undefined);

  // Reverse order: last write first.
  const reversed = [...undoable].reverse();

  return reversed.map((step) => {
    const undoTool = UNDO_MAP[step.tool] ?? null;
    const resourceId = extractResourceId(step.result);

    if (step.tool === 'tasks.update') {
      const undoInput = buildUpdateUndoInput(step);
      return {
        index: step.index,
        original_tool: step.tool,
        undo_tool: undoInput ? 'tasks.update' : null,
        resource_id: resourceId,
        undo_input: undoInput,
        reason: undoInput
          ? `undo ${step.tool} → tasks.update(restored values)`
          : `undo ${step.tool}: previous values were not recorded, or are not restorable`,
      };
    }

    return {
      index: step.index,
      original_tool: step.tool,
      undo_tool: undoTool,
      resource_id: resourceId,
      undo_input: null,
      reason: resourceId
        ? `undo ${step.tool} → ${undoTool}(${resourceId})`
        : `undo ${step.tool}: no resource id found in result`,
    };
  });
}

/**
 * Extract the id of the created resource from a step's result.
 *
 * Write tools return objects with an `id` field (e.g., { id: 'uuid', title: '...' }).
 * We check several common shapes:
 *   * { id: string, ... }           — direct
 *   * { data: { id: string, ... } } — nested under data
 *   * { task_id: string }           — tool-specific id field
 *   * { entry_id: string }          — tool-specific id field
 */
export function extractResourceId(result: unknown): string | null {
  if (result == null || typeof result !== 'object') return null;
  const obj = result as Record<string, unknown>;

  // Direct id
  if (typeof obj.id === 'string') return obj.id;

  // Nested under data
  if (obj.data && typeof obj.data === 'object') {
    const inner = obj.data as Record<string, unknown>;
    if (typeof inner.id === 'string') return inner.id;
  }

  // Tool-specific id fields
  if (typeof obj.task_id === 'string') return obj.task_id;
  if (typeof obj.entry_id === 'string') return obj.entry_id;
  if (typeof obj.note_id === 'string') return obj.note_id;
  if (typeof obj.label_id === 'string') return obj.label_id;

  return null;
}

/**
 * Whether a plan can be undone: must have an undo_token and at least one
 * undoable step.
 */
export function isUndoable(steps: StepResult[]): boolean {
  return computeUndoActions(steps).length > 0;
}

/**
 * The undo answer — what the user sees after undo.
 */
export function undoAnswer(undoSteps: { status: string; original_tool: string }[], persian: boolean): string {
  const okCount = undoSteps.filter((s) => s.status === 'OK').length;
  const failedCount = undoSteps.filter((s) => s.status === 'FAILED').length;

  if (persian) {
    const parts: string[] = [];
    if (okCount) parts.push(`${okCount} مرحله برگردانده شد`);
    if (failedCount) parts.push(`${failedCount} مرحله قابل برگشت نبود`);
    return parts.length > 0 ? parts.join('، ') : 'هیچ مرحله‌ای برای برگرداندن نبود';
  }

  const parts: string[] = [];
  if (okCount) parts.push(`${okCount} step${okCount > 1 ? 's' : ''} undone`);
  if (failedCount) parts.push(`${failedCount} could not be undone`);
  return parts.length > 0 ? parts.join(', ') : 'nothing to undo';
}
