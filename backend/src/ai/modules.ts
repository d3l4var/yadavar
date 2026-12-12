/**
 * P3.3 — per-module AI controls.
 *
 * Consent used to be one switch for the whole account. That is honest but blunt:
 * a user who wants AI to summarise notes may still not want an AI deciding what
 * their week looks like. Each module that can call a model is named here, the
 * user's choice is stored per module, and the service asks this file — not the
 * UI — before doing any work.
 *
 * Defaults are `true` for everything except discovery matching, which reads
 * third-party events rather than the user's own words and is the least expected
 * place to find an AI involved.
 *
 * Pure: no database, no clock, no provider.
 */

export const AI_MODULES = [
  'NOTES_ANALYSIS',
  'TASK_PLANNING',
  'DAILY_REVIEW',
  'DISCOVERY_MATCH',
  'EVENT_PREP',
] as const;

export type AiModule = (typeof AI_MODULES)[number];

export type ModuleDecision = { allowed: true } | { allowed: false; reason: 'MODULE_DISABLED' };

/** What the API reports for every module, whether or not the user ever chose. */
export const DEFAULT_MODULES: Record<AiModule, boolean> = {
  NOTES_ANALYSIS: true,
  TASK_PLANNING: true,
  DAILY_REVIEW: true,
  DISCOVERY_MATCH: false,
  EVENT_PREP: true,
};

export interface AiPreferences {
  enabled?: boolean;
  modules?: Partial<Record<AiModule, boolean>>;
  updated_at?: string;
}

/**
 * The stored map merged over the defaults. An unknown key in storage is ignored
 * rather than trusted: a renamed module must not silently keep a stale `false`.
 */
export function resolveModules(preferences: AiPreferences | null | undefined): Record<AiModule, boolean> {
  const stored = preferences?.modules ?? {};
  const resolved = { ...DEFAULT_MODULES };
  for (const module of AI_MODULES) {
    const value = stored[module];
    if (typeof value === 'boolean') resolved[module] = value;
  }
  return resolved;
}

/**
 * The gate — and only about modules. Account consent and note-level privacy are
 * decided in `privacy.ts`, which runs first: a refusal should name the strongest
 * reason ("AI is off for this account"), not the narrowest one.
 */
export function canUseModule(preferences: AiPreferences | null | undefined, module: AiModule): ModuleDecision {
  if (!resolveModules(preferences)[module]) return { allowed: false, reason: 'MODULE_DISABLED' };
  return { allowed: true };
}

/** One sentence a human can read, in the API's own words. */
export function moduleDenyMessage(module: AiModule): string {
  const label: Record<AiModule, string> = {
    NOTES_ANALYSIS: 'Note analysis',
    TASK_PLANNING: 'Task planning',
    DAILY_REVIEW: 'The daily review',
    DISCOVERY_MATCH: 'Event matching',
    EVENT_PREP: 'Event preparation',
  };
  return `${label[module]} is switched off in your AI settings`;
}