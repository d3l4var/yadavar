/**
 * Autonomy Gateway decision (Planning Engine v1.0).
 *
 * A change set is auto-applied only when *every* change is genuinely safe:
 *   - the user's autonomy policy says AUTO, AND
 *   - the change does not collide with another commitment, AND
 *   - the engine is confident about it.
 *
 * Conflict, impact and confidence are evaluated independently of the autonomy
 * policy: a policy can never turn a risky move into an automatic one. This is
 * the "no silent damage" rule from Security Architecture §9.
 */
export type AutonomyLevel = 'AUTO' | 'SUGGEST' | 'USER_APPROVAL' | 'FORBIDDEN';
export type ImpactLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export interface ChangeRisk {
  /** What the user's policy allows for this change type. */
  autonomy: AutonomyLevel;
  /** The proposed target overlaps another commitment. */
  hasConflict: boolean;
  /** Engine confidence, 0..1. */
  confidence: number;
  impact: ImpactLevel;
}

/** Below this confidence the engine is guessing, so a human must decide. */
export const CONFIDENCE_FLOOR = 0.7;

/**
 * The autonomy level actually used for the decision. Conflict, HIGH impact or
 * low confidence downgrade AUTO/SUGGEST to USER_APPROVAL; FORBIDDEN stays
 * forbidden (the caller skips the item entirely).
 */
export function effectiveAutonomy(risk: ChangeRisk): AutonomyLevel {
  if (risk.autonomy === 'FORBIDDEN') return 'FORBIDDEN';
  const risky = risk.hasConflict || risk.impact === 'HIGH' || risk.confidence < CONFIDENCE_FLOOR;
  if (!risky) return risk.autonomy;
  return risk.autonomy === 'AUTO' || risk.autonomy === 'SUGGEST' ? 'USER_APPROVAL' : risk.autonomy;
}

export function decideChangeSetStatus(levels: AutonomyLevel[]): 'PROPOSED' | 'AUTO_APPROVED' | 'PENDING_USER' {
  if (levels.length === 0) return 'PROPOSED';
  if (levels.every((l) => l === 'AUTO')) return 'AUTO_APPROVED';
  return 'PENDING_USER';
}

export function canApplyWithoutApproval(status: string): boolean {
  return status === 'AUTO_APPROVED';
}
