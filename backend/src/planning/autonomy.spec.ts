import { canApplyWithoutApproval, decideChangeSetStatus } from './autonomy';

describe('autonomy gateway', () => {
  it('auto-approves only when every change is AUTO', () => {
    expect(decideChangeSetStatus(['AUTO', 'AUTO'])).toBe('AUTO_APPROVED');
  });

  it('requires the user when any change needs approval', () => {
    expect(decideChangeSetStatus(['AUTO', 'USER_APPROVAL'])).toBe('PENDING_USER');
    expect(decideChangeSetStatus(['SUGGEST'])).toBe('PENDING_USER');
  });

  it('returns PROPOSED for an empty change set', () => {
    expect(decideChangeSetStatus([])).toBe('PROPOSED');
  });

  it('only AUTO_APPROVED sets may be applied automatically', () => {
    expect(canApplyWithoutApproval('AUTO_APPROVED')).toBe(true);
    expect(canApplyWithoutApproval('PENDING_USER')).toBe(false);
    expect(canApplyWithoutApproval('APPLIED')).toBe(false);
  });
});
