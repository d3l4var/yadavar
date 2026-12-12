import { AI_MODULES, DEFAULT_MODULES, canUseModule, moduleDenyMessage, resolveModules } from './modules';

/**
 * Per-module AI controls are a promise that switching one off actually stops that
 * work — so the tests pin the resolution order (consent outranks a module), the
 * defaults, and that a stale key in storage cannot resurrect an old choice.
 */

describe('AI modules', () => {
  it('defaults every module on except event matching', () => {
    expect(resolveModules(null)).toEqual(DEFAULT_MODULES);
    expect(resolveModules({}).DISCOVERY_MATCH).toBe(false);
    expect(resolveModules({}).NOTES_ANALYSIS).toBe(true);
  });

  it('applies a stored choice over the default', () => {
    expect(resolveModules({ modules: { NOTES_ANALYSIS: false } }).NOTES_ANALYSIS).toBe(false);
    expect(resolveModules({ modules: { DISCOVERY_MATCH: true } }).DISCOVERY_MATCH).toBe(true);
  });

  it('ignores unknown keys instead of trusting them', () => {
    const resolved = resolveModules({ modules: { OLD_MODULE_NAME: false } as never });
    expect(Object.keys(resolved).sort()).toEqual([...AI_MODULES].sort());
    expect(resolved.NOTES_ANALYSIS).toBe(true);
  });

  it('refuses the module the user switched off, and only that one', () => {
    const prefs = { modules: { TASK_PLANNING: false } };
    expect(canUseModule(prefs, 'TASK_PLANNING')).toEqual({ allowed: false, reason: 'MODULE_DISABLED' });
    expect(canUseModule(prefs, 'NOTES_ANALYSIS')).toEqual({ allowed: true });
  });

  it('does not speak for consent: that decision belongs to privacy.ts', () => {
    // Consent off is reported as NO_CONSENT by canProcess, which runs first, so a
    // module switch must not shadow it with a narrower reason.
    expect(canUseModule({ enabled: false, modules: { NOTES_ANALYSIS: true } }, 'NOTES_ANALYSIS')).toEqual({ allowed: true });
  });

  it('names the module in the refusal, so the message is actionable', () => {
    expect(moduleDenyMessage('TASK_PLANNING')).toContain('Task planning');
    expect(moduleDenyMessage('NOTES_ANALYSIS')).toContain('switched off');
  });
});