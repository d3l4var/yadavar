import { Injectable } from '@nestjs/common';

/**
 * Privacy Service — Cross-Module Oversight §4.
 *
 * The mandatory read gate for every AI access to user data. P2.6 already
 * had canProcessNote(); P3 adds canIngestSuggestedEvent() and
 * canReadEntity() so the Discovery Service and External Inbound gateway
 * go through the same gate.
 *
 * The access matrix (Cross-Module Oversight §3.2) is encoded as a static
 * map. Every entry is one of: READ, WRITE, CONDITIONAL, or DENY.
 */
@Injectable()
export class PrivacyService {
  /**
   * Gate for External Inbound — Discovery Service §6.1.
   *
   * The source must exist, be enabled, and be explicitly authorised by the
   * user. External sources never see user data; this gate only controls
   * whether their candidate is stored as a SuggestedEvent.
   */
  canIngestSuggestedEvent(source: {
    is_enabled: boolean;
    is_user_authorized: boolean;
  } | null): PrivacyDecision {
    if (!source) return { allowed: false, reason: 'SOURCE_NOT_FOUND' };
    if (!source.is_user_authorized) {
      return { allowed: false, reason: 'SOURCE_NOT_AUTHORIZED' };
    }
    if (!source.is_enabled) {
      return { allowed: false, reason: 'SOURCE_DISABLED' };
    }
    return { allowed: true };
  }

  /**
   * Gate for any AI read of a user entity — Cross-Module Oversight §3.2.
   *
   * The matrix is the single source of truth. When a new actor or entity is
   * added, update ACCESS_MATRIX — there is no scattered conditional logic.
   */
  canReadEntity(
    actor: AiActor,
    entityType: string,
  ): PrivacyDecision {
    const access = ACCESS_MATRIX[actor]?.[entityType];
    if (!access || access === 'DENY') {
      return { allowed: false, reason: 'ACCESS_DENIED' };
    }
    // CONDITIONAL callers must do their own finer check (e.g. note privacy
    // level) — this gate only says the actor may attempt the read.
    return { allowed: true };
  }
}

export interface PrivacyDecision {
  allowed: boolean;
  reason?: string;
}

export type AiActor = 'DISCOVERY' | 'PLANNING' | 'AI_ENHANCEMENT' | 'EXTERNAL';
export type AccessLevel = 'READ' | 'WRITE' | 'CONDITIONAL' | 'DENY';

/**
 * The access matrix — Cross-Module Oversight §3.2.
 * Rows are actors, columns are target entity types.
 * Every cell is one of READ / WRITE / CONDITIONAL / DENY.
 */
export const ACCESS_MATRIX: Record<AiActor, Record<string, AccessLevel>> = {
  DISCOVERY: {
    users: 'READ', // timezone, locale, preferences only
    calendar_entries: 'READ',
    planning_profiles: 'READ',
    tasks: 'READ', // metadata only — title/description handled by caller
    notes: 'DENY',
    events: 'READ',
    suggested_events: 'WRITE',
    labels: 'READ',
    relations: 'READ',
    planning_patterns: 'READ',
    planning_estimates: 'READ',
    ranking_checkins: 'DENY',
    ranking_next_actions: 'READ',
    geo: 'READ',
    weather: 'READ',
    service_tokens: 'DENY',
    auth_sessions: 'DENY',
  },
  PLANNING: {
    users: 'READ',
    calendar_entries: 'WRITE', // via Change Set only
    planning_profiles: 'READ',
    tasks: 'READ',
    notes: 'DENY',
    events: 'READ',
    suggested_events: 'DENY',
    labels: 'READ',
    relations: 'READ',
    planning_patterns: 'WRITE',
    planning_estimates: 'WRITE',
    planning_disruptions: 'WRITE',
    planning_change_sets: 'WRITE',
    ranking_checkins: 'READ',
    ranking_next_actions: 'READ',
    geo: 'READ',
    weather: 'READ',
    notifications: 'WRITE',
    service_tokens: 'DENY',
    auth_sessions: 'DENY',
  },
  AI_ENHANCEMENT: {
    users: 'READ',
    calendar_entries: 'READ',
    planning_profiles: 'READ',
    tasks: 'CONDITIONAL', // privacy-gated by caller
    notes: 'CONDITIONAL', // privacy-gated by caller (P2.6 canProcessNote)
    events: 'READ',
    suggested_events: 'READ',
    labels: 'READ',
    relations: 'READ',
    planning_patterns: 'READ',
    planning_estimates: 'READ',
    ranking_checkins: 'READ',
    ranking_next_actions: 'READ',
    geo: 'DENY',
    weather: 'DENY',
    notifications: 'DENY',
    service_tokens: 'DENY',
    auth_sessions: 'DENY',
  },
  EXTERNAL: {
    // External Inbound may ONLY write suggested_events — nothing else.
    users: 'DENY',
    calendar_entries: 'DENY',
    planning_profiles: 'DENY',
    tasks: 'DENY',
    notes: 'DENY',
    events: 'DENY',
    suggested_events: 'WRITE',
    labels: 'DENY',
    relations: 'DENY',
    planning_patterns: 'DENY',
    planning_estimates: 'DENY',
    ranking_checkins: 'DENY',
    ranking_next_actions: 'DENY',
    geo: 'DENY',
    weather: 'DENY',
    notifications: 'DENY',
    service_tokens: 'DENY',
    auth_sessions: 'DENY',
  },
};
