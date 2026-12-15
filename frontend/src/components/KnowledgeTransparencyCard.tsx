import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { BookOpen, ShieldCheck } from 'lucide-react';
import { get } from '../lib/api';
import { LoadingBlock } from './ui';

/**
 * KAP-8 — what the assistant knows, and what it sends.
 *
 * Every number here is computed by the server: the corpus is counted from the table, the
 * usage from the append-only log, and the "what is sent" lines are the same strings the
 * endpoints actually implement. A transparency panel that hard-codes reassuring text is
 * decoration; this one would go red if the corpus emptied or the log stopped being
 * written.
 */

interface Transparency {
  corpus: {
    total: number;
    by_category: Array<{ category: string; count: number }>;
    embedded: number;
    embedding_model: string | null;
  };
  usage: { total: number; grounded: number; entries: number };
  sent: { counsel: string; explain: string; breakdown: string; retrieval: string };
}

const CATEGORY_LABEL: Record<string, string> = {
  adhd_research: 'ai.kbCategories.adhd_research',
  planning_method: 'ai.kbCategories.planning_method',
  counsel_pattern: 'ai.kbCategories.counsel_pattern',
  task_decomposition: 'ai.kbCategories.task_decomposition',
  time_management: 'ai.kbCategories.time_management',
  behavioral_nudge: 'ai.kbCategories.behavioral_nudge',
};

export function KnowledgeTransparencyCard() {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: ['knowledge-transparency'],
    queryFn: () => get<Transparency>('/knowledge/transparency'),
  });

  return (
    <div className="card p-4" data-testid="knowledge-transparency">
      <h2 className="section-title mb-2 flex items-center gap-2">
        <BookOpen size={15} className="text-primary-600" aria-hidden />
        {t('ai.transparencyTitle')}
      </h2>

      {query.isLoading && <LoadingBlock />}
      {query.data && (
        <>
          <p className="text-[11px] leading-5 text-ink-600">
            {t('ai.transparencyCorpus', { count: query.data.corpus.total })}
            {query.data.corpus.embedded > 0 &&
              ` · ${t('ai.transparencyEmbedded', { embedded: query.data.corpus.embedded, total: query.data.corpus.total })}`}
          </p>

          <ul className="mt-2 flex flex-wrap gap-1" data-testid="kb-categories">
            {query.data.corpus.by_category.map((row) => (
              <li key={row.category} className="badge bg-ink-50 text-ink-700">
                {CATEGORY_LABEL[row.category] ? t(CATEGORY_LABEL[row.category]) : row.category}: {row.count}
              </li>
            ))}
          </ul>

          <p className="mt-3 text-[11px] leading-5 text-ink-600" data-testid="kb-usage">
            {query.data.usage.total === 0
              ? t('ai.transparencyNoUsage')
              : t('ai.transparencyUsage', { grounded: query.data.usage.grounded, total: query.data.usage.total })}
          </p>

          <div className="mt-3 rounded-lg bg-ink-50 p-2">
            <p className="mb-1 flex items-center gap-1 text-[11px] font-medium text-ink-700">
              <ShieldCheck size={12} className="text-emerald-600" aria-hidden />
              {t('ai.transparencySends')}
            </p>
            <ul className="space-y-0.5 text-[11px] leading-5 text-ink-600">
              <li>{t('ai.transparencySendsCounsel')}: {query.data.sent.counsel}</li>
              <li>{t('ai.transparencySendsExplain')}: {query.data.sent.explain}</li>
              <li>{t('ai.transparencySendsBreakdown')}: {query.data.sent.breakdown}</li>
              <li>{t('ai.transparencySendsRetrieval')}: {query.data.sent.retrieval}</li>
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
