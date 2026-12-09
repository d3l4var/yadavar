/**
 * Autonomy Gateway decision (Planning Engine v1.0):
 * a change set is auto-applied only when every change is AUTO; otherwise the user decides.
 */
export type AutonomyLevel = 'AUTO' | 'SUGGEST' | 'USER_APPROVAL' | 'FORBIDDEN';

export function decideChangeSetStatus(levels: AutonomyLevel[]): 'PROPOSED' | 'AUTO_APPROVED' | 'PENDING_USER' {
  if (levels.length === 0) return 'PROPOSED';
  if (levels.every((l) => l === 'AUTO')) return 'AUTO_APPROVED';
  return 'PENDING_USER';
}

export function canApplyWithoutApproval(status: string): boolean {
  return status === 'AUTO_APPROVED';
}
