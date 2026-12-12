import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AiAuditEntry } from '../../lib/api-p3';
import { getAiAuditLog } from '../../lib/api-p3';

interface Summary {
  discovered: number;
  accepted: number;
  analyzed: number;
  denied: number;
  changes: number;
}

function computeSummary(entries: AiAuditEntry[]): Summary {
  const s: Summary = { discovered: 0, accepted: 0, analyzed: 0, denied: 0, changes: 0 };
  for (const e of entries) {
    if (e.action === 'DENIED') { s.denied++; continue; }
    if (e.actor_type === 'DISCOVERY' && e.action === 'WRITE') s.discovered++;
    if (e.actor_type === 'DISCOVERY' && e.target_entity === 'events') s.accepted++;
    if (e.actor_type === 'AI_ENHANCEMENT') s.analyzed++;
    if (e.actor_type === 'PLANNING' && e.action === 'WRITE') s.changes++;
  }
  return s;
}

const ACTOR_ICONS: Record<string, string> = {
  DISCOVERY: '🔍',
  PLANNING: '📅',
  AI_ENHANCEMENT: '🤖',
  EXTERNAL: '📡',
};

const ACTION_LABELS: Record<string, string> = {
  READ: 'auditLog:actionRead',
  WRITE: 'auditLog:actionWrite',
  DENIED: 'auditLog:actionDenied',
};

export function AuditLogPanel() {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<AiAuditEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    getAiAuditLog({ limit: 50 })
      .then((res) => {
        if (!cancelled) setEntries(res.data ?? []);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  if (loading) return <div className="text-sm text-ink-400 p-4">{t('auditLog.loading')}</div>;

  const summary = computeSummary(entries);

  return (
    // The testid is what makes the panel assertable: without it the UI gate's
    // check silently skipped, which is how the raw-key bug survived.
    <div className="space-y-4" data-testid="audit-log-panel">
      <div>
        <h3 className="text-sm font-semibold text-ink-700 dark:text-ink-600">
          {t('auditLog.title')}
        </h3>
        <p className="text-xs text-ink-400 mt-0.5">{t('auditLog.subtitle')}</p>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="rounded border border-ink-200 dark:border-ink-700 p-2">
          <span className="text-ink-400">🔍</span>
          <span className="font-medium ms-1">{summary.discovered}</span>
          <span className="text-ink-500 me-1"> {t('auditLog.discovered', { count: summary.discovered })}</span>
        </div>
        <div className="rounded border border-ink-200 dark:border-ink-700 p-2">
          <span className="text-ink-400">✅</span>
          <span className="font-medium ms-1">{summary.accepted}</span>
          <span className="text-ink-500 me-1"> {t('auditLog.accepted', { count: summary.accepted })}</span>
        </div>
        <div className="rounded border border-ink-200 dark:border-ink-700 p-2">
          <span className="text-ink-400">🤖</span>
          <span className="font-medium ms-1">{summary.analyzed}</span>
          <span className="text-ink-500 me-1"> {t('auditLog.analyzed', { count: summary.analyzed })}</span>
        </div>
        <div className="rounded border border-ink-200 dark:border-ink-700 p-2">
          <span className="text-ink-400">🚫</span>
          <span className="font-medium ms-1">{summary.denied}</span>
          <span className="text-ink-500 me-1"> {t('auditLog.denied', { count: summary.denied })}</span>
        </div>
      </div>

      {/* Recent activity */}
      <div>
        <h4 className="text-xs font-medium text-ink-500 mb-2">{t('auditLog.recentActivity')}</h4>
        {entries.length === 0 ? (
          <p className="text-xs text-ink-400">{t('auditLog.noActivity')}</p>
        ) : (
          <ul className="space-y-2 max-h-64 overflow-y-auto">
            {entries.slice(0, 20).map((e) => (
              <li key={e.id} className="text-xs flex items-start gap-2">
                <span aria-hidden="true">{ACTOR_ICONS[e.actor_type] ?? '•'}</span>
                <div className="flex-1 min-w-0">
                  <span className="text-ink-600 dark:text-ink-600">
                    {t(`actor${e.actor_type.charAt(0)}${e.actor_type.slice(1).toLowerCase()}`)}
                  </span>
                  <span className="text-ink-400 mx-1">·</span>
                  <span className={e.action === 'DENIED' ? 'text-error' : 'text-ink-500'}>
                    {t(ACTION_LABELS[e.action] ?? 'auditLog:actionRead')}
                  </span>
                  {e.reason && (
                    <p className="text-ink-400 text-[11px] mt-0.5 truncate">{e.reason}</p>
                  )}
                  <p className="text-ink-500 text-[10px] mt-0.5">
                    {new Date(e.timestamp).toLocaleString('fa-IR')}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
