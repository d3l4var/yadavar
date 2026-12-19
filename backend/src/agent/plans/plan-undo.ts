/**
 * AX-3 — Plan Undo Logic (ADR-A01 §4.3, §7 risk: "ADHD user over-trust")
 *
 * Pure functions for computing the undo plan. The service calls these and
 * performs the actual I/O (calling delete tools on the created resources).
 *
 * Undo reverses write steps in reverse order:
 *   * a step that created a task → calls tasks.delete with that task's id
 *   * a step that created a calendar entry → calls calendar.delete
 *   * read steps are not undoable (nothing was created)
 *   * steps that FAILED or were SKIPPED are not undoable
 *
 * The undo map (tool name → delete tool name) is maintained here so the
 * service doesn't need to know which delete tool matches which create tool.
 * Adding a new write tool means adding one line here.
 */
import type { StepResult } from './plan-executor';

/**
 * Maps a write tool to its undo (delete) tool.
 *
 * Only create→delete is reversible: an update cannot be undone because the
 * previous values were never recorded in the plan or the step result. The
 * names must match the registered write tools exactly (`events.create`, not
 * `calendar.create`) — a name the registry does not know fails at undo time.
 */
const UNDO_MAP: Record<string, string> = {
  'tasks.create': 'tasks.delete',
  'notes.create': 'notes.delete',
  'events.create': 'events.delete',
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
 * An undo action the service should perform for one step.
 * `input` contains the id of the created resource, extracted from the
 * step's result — the service passes it to the delete tool.
 */
export interface UndoAction {
  index: number;
  original_tool: string;
  undo_tool: string | null;
  /** The id of the created resource, extracted from the step result. */
  resource_id: string | null;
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
 *   * steps whose result does not contain a resource id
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

    return {
      index: step.index,
      original_tool: step.tool,
      undo_tool: undoTool,
      resource_id: resourceId,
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
