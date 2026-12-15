import { lazy, Suspense } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FileText, ListChecks, ShieldCheck, Sparkles } from 'lucide-react';
import { LoadingBlock, PageHeader } from '../components/ui';
import { get } from '../lib/api';
import AiSettingsCard from '../components/AiSettingsCard';
import { RankingWeightsCard } from '../components/RankingWeightsCard';
import { KnowledgeTransparencyCard } from '../components/KnowledgeTransparencyCard';
import AiWorkbench from '../components/ai/AiWorkbench';

/**
 * The AI surface.
 *
 * Until now the only way to reach the AI was a consent switch buried in Settings
 * and a button inside a note's drawer — the feature worked, but there was nowhere
 * to *see* it. This page is that place: what the AI does, what it is allowed to
 * touch, and the trail of everything it has read.
 */

const AuditLogPanel = lazy(() =>
  import('../components/audit/AuditLogPanel').then((module) => ({ default: module.AuditLogPanel })),
);

export default function Ai() {
  const { t } = useTranslation();
  const settings = useQuery({ queryKey: ['ai-settings'], queryFn: () => get<{ enabled: boolean }>('/ai/settings') });
  const enabled = settings.data?.enabled === true;

  const capabilities = [
    { icon: FileText, titleKey: 'ai.capSummarize', hintKey: 'ai.capSummarizeHint' },
    { icon: ListChecks, titleKey: 'ai.capLabels', hintKey: 'ai.capLabelsHint' },
    { icon: Sparkles, titleKey: 'ai.capActions', hintKey: 'ai.capActionsHint' },
  ];

  return (
    <div>
      <PageHeader title={t('ai.pageTitle')} subtitle={t('ai.pageHint')} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="min-w-0 space-y-4">
          <AiWorkbench enabled={enabled} />

          <div className="card p-5">
            <h2 className="section-title mb-3">{t('ai.whatItDoes')}</h2>
            <ul className="space-y-3">
              {capabilities.map(({ icon: Icon, titleKey, hintKey }) => (
                <li key={titleKey} className="flex items-start gap-3">
                  <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary-50 text-primary-600 dark:bg-primary-500/15">
                    <Icon size={16} aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink-800">{t(titleKey)}</p>
                    <p className="text-[11px] leading-5 text-ink-500">{t(hintKey)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="card p-5">
            <h2 className="section-title mb-2 flex items-center gap-2">
              <ShieldCheck size={15} className="text-emerald-600" aria-hidden />
              {t('ai.guardrails')}
            </h2>
            <ul className="list-disc space-y-1.5 ps-5 text-[11px] leading-5 text-ink-600">
              <li>{t('ai.guardConsent')}</li>
              <li>{t('ai.guardPrivate')}</li>
              <li>{t('ai.guardLocal')}</li>
              <li>{t('ai.guardTrail')}</li>
            </ul>
          </div>
        </section>

        <aside className="min-w-0 space-y-4">
          <AiSettingsCard />
          <KnowledgeTransparencyCard />
          <RankingWeightsCard />
          <Suspense fallback={<LoadingBlock />}>
            <AuditLogPanel />
          </Suspense>
        </aside>
      </div>
    </div>
  );
}
