import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { History } from 'lucide-react';
import clsx from 'clsx';
import { get } from '../lib/api';

/**
 * What the assistant did, kept on the server.
 *
 * Every run and every tool call is recorded in `agent_runs` / `agent_tool_calls`, and the
 * ledger deliberately stores a digest of the input rather than the input: the point is to
 * answer "what was read, when, and did it fail", not to keep a second copy of the user's
 * data. This panel shows exactly that, and says so — a history that quietly promised more
 * than it holds would be worse than no history.
 *
 * It is loaded on demand: the panel is already answering one question, and a second
 * request on open would make the common case slower for a view most people never open.
 */

interface Run {
  run_id: string;
  correlation_id: string;
  intent: string | null;
  status: string;
  started_at: string;
  finished_at: string | null;
  calls: Array<{
    tool_name: string;
    kind: string;
    status: string;
    error_code: string | null;
    duration_ms: number | null;
    created_at: string;
  }>;
}

export function AgentRunHistory() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const runs = useQuery({
    queryKey: ['agent-runs'],
    enabled: open,
    queryFn: () => get<Run[]>('/agent/runs?limit=5'),
  });

  return (
    <div className="mt-3 border-t border-ink-100 pt-2" data-testid="agent-history">
      <button
        type="button"
        className="flex w-full items-center gap-1.5 text-[11px] text-ink-500 hover:text-ink-700"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        data-testid="agent-history-toggle"
      >
        <History size={12} aria-hidden />
        {open ? t('agentHistory.hide') : t('agentHistory.show')}
      </button>

      {open && (
        <div className="mt-2">
          {runs.isLoading ? (
            <p className="text-[11px] text-ink-400">{t('common.loading')}</p>
          ) : (runs.data ?? []).length === 0 ? (
            <p className="text-[11px] text-ink-400" data-testid="agent-history-empty">
              {t('agentHistory.empty')}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {(runs.data ?? []).map((run) => (
                <li key={run.run_id} className="rounded-lg bg-ink-50 p-2" data-testid="agent-run">
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="text-ink-600">{run.intent ?? t('agentHistory.noIntent')}</span>
                    <span className="text-ink-400" dir="ltr">
                      {new Date(run.started_at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  {run.calls.length === 0 ? (
                    <p className="mt-0.5 text-[10px] text-ink-400">{t('agentHistory.noCalls')}</p>
                  ) : (
                    <ul className="mt-1 space-y-0.5">
                      {run.calls.map((call, index) => (
                        <li key={`${run.run_id}-${index}`} className="flex items-center justify-between gap-2 text-[10px]">
                          <span dir="ltr" className="font-mono text-ink-600">
                            {call.tool_name}
                          </span>
                          <span
                            className={clsx(
                              call.status === 'OK' ? 'text-ink-400' : 'text-red-600',
                              'shrink-0',
                            )}
                          >
                            {call.status === 'OK'
                              ? `${call.duration_ms ?? 0}ms`
                              : (call.error_code ?? t('agent.failedCall'))}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
          {/*
            Said plainly, because the ledger's restraint is a feature: it keeps a digest
            of each call's input, not the input itself.
          */}
          <p className="mt-1.5 text-[10px] leading-4 text-ink-400">{t('agentHistory.digestNote')}</p>
        </div>
      )}
    </div>
  );
}
