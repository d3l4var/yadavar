import { classifyIntent, quotedValue } from './intent';
import { CounselOrchestrator } from './knowledge/counsel-orchestrator';
import { AgentAskService } from './agent-ask.service';

/**
 * A3.2 — notes, and the pronoun.
 *
 * Two things are pinned here. First, the same verbs that worked on tasks now work on
 * notes, with the same rule: one match is a proposal, several is a question, none is
 * said plainly. Second, a pronoun is resolved from a *hint the client sends*, never
 * from server-side memory — the server keeps no conversation text.
 */

const NOW = new Date('2026-12-13T09:00:00.000Z');
const user = { userId: '11111111-1111-1111-1111-111111111111', scopes: ['tasks.read', 'tasks.write', 'notes.read', 'notes.write'] };

const NOTES = [
  { id: 'n-food', title: 'ایده اپلیکیشن غذا', excerpt: 'یک اپ برای پیشنهاد غذا' },
  { id: 'n-trip', title: 'برنامه سفر شمال', excerpt: 'سه روز، اقامتگاه' },
  { id: 'n-idea2', title: 'ایده سفرنامه', excerpt: 'دفتر خاطرات سفر' },
];

const TASKS = [{ id: 't-report', title: 'گزارش ماهانه مالی', status: 'READY', due_date: null }];

describe('classifyIntent — notes', () => {
  it('reads a note deletion as DELETE on a note', () => {
    const result = classifyIntent('یادداشت برنامه سفر شمال رو حذف کن', NOW);
    expect(result.action).toBe('DELETE');
    expect(result.entity).toBe('note');
  });

  it('reads a conversion as CONVERT', () => {
    const result = classifyIntent('یادداشت ایده اپلیکیشن غذا رو تبدیل کن به کار', NOW);
    expect(result.action).toBe('CONVERT');
  });

  it('extracts a quoted value for a rename', () => {
    expect(quotedValue('عنوانش را به «گزارش هفتگی» تغییر بده')).toBe('گزارش هفتگی');
    expect(quotedValue('rename it to "weekly report"')).toBe('weekly report');
    expect(quotedValue('عنوانش رو عوض کن')).toBeUndefined();
  });
});

function harness() {
  const proposed: Array<{ tool: string; input: Record<string, unknown> }> = [];
  const router = {
    invoke: async (name: string) => {
      if (name === 'notes.list') return { data: { notes: NOTES, count: NOTES.length } };
      if (name === 'tasks.list') return { data: { tasks: TASKS, count: TASKS.length } };
      return { data: {} };
    },
  };
  const runs = {
    begin: async () => ({ userId: user.userId, scopes: user.scopes, runId: 'run-1', correlationId: 'corr-1' }),
    finish: async () => undefined,
  };
  const proposals = {
    propose: async (_u: string, _s: string[], tool: string, input: Record<string, unknown>) => {
      proposed.push({ tool, input });
      return { id: 'p1', tool, summary: `پیشنهاد ${tool}`, expires_at: new Date(Date.now() + 900_000) };
    },
  };
  return { service: new AgentAskService(router as never, runs as never, proposals as never, { configured: false, allowed: async () => false, configuredFor: async () => false, chooseToolFor: async () => null, chooseTool: async () => null, model: null } as never, new CounselOrchestrator({ retrieve: async () => [] } as never, { configured: false, allowed: async () => false, configuredFor: async () => false } as never, { record: async () => undefined, summary: async () => ({ total: 0, grounded: 0, entries: 0 }) } as never)), proposed };
}

describe('A3.2 — notes through the assistant', () => {
  it('proposes archiving the note the sentence names', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'یادداشت برنامه سفر شمال رو حذف کن', 'fa');

    expect(result.intent).toBe('DELETE_NOTE');
    expect(proposed[0].tool).toBe('notes.delete');
    expect(proposed[0].input).toMatchObject({ note_id: 'n-trip' });
    expect(result.proposal).toBeTruthy();
  });

  it('proposes converting a note into a task', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'یادداشت ایده اپلیکیشن غذا رو تبدیل کن به کار', 'fa');

    expect(result.intent).toBe('CONVERT_NOTE');
    expect(proposed[0].tool).toBe('notes.convert_to_task');
    expect(proposed[0].input).toMatchObject({ note_id: 'n-food' });
  });

  it('asks for the new value when a rename does not quote one', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'عنوان یادداشت برنامه سفر شمال رو عوض کن', 'fa');

    expect(result.intent).toBe('UPDATE_NOTE');
    expect(proposed).toHaveLength(0);
    expect(result.answer).toMatch(/گیومه|quotes/);
  });

  it('renames when the sentence quotes the new title', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'عنوان یادداشت برنامه سفر شمال رو به «سفر گیلان» تغییر بده', 'fa');

    expect(result.intent).toBe('UPDATE_NOTE');
    expect(proposed[0].input).toMatchObject({ note_id: 'n-trip', title: 'سفر گیلان' });
  });

  it('asks which note when several match, and proposes nothing', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'یادداشت ایده رو حذف کن', 'fa');
    expect(proposed).toHaveLength(0);
    expect(result.proposal).toBeNull();
    expect(result.citations.length).toBeGreaterThanOrEqual(2);
  });
});

describe('A3.2 — the pronoun is resolved from the client hint', () => {
  it('converts the note the previous turn produced', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'این رو تبدیل کن به کار', 'fa', {
      last_entity: { type: 'note', id: 'n-food', title: 'ایده اپلیکیشن غذا' },
    });

    expect(result.intent).toBe('CONVERT_NOTE');
    expect(proposed[0].tool).toBe('notes.convert_to_task');
    expect(proposed[0].input).toMatchObject({ note_id: 'n-food' });
  });

  it('does nothing with a pronoun when no hint was sent', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'این رو تبدیل کن به کار', 'fa');
    expect(proposed).toHaveLength(0);
    expect(result.proposal).toBeNull();
  });

  it('ignores a hint of the wrong kind instead of acting on it', async () => {
    const { service, proposed } = harness();
    const result = await service.ask(user, 'این رو تبدیل کن به کار', 'fa', {
      last_entity: { type: 'task', id: 't-report', title: 'گزارش ماهانه مالی' },
    });
    // A task hint must not be turned into a note conversion.
    expect(proposed.every((entry) => entry.tool !== 'notes.convert_to_task')).toBe(true);
    expect(result.proposal).toBeNull();
  });
});