import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FileText, ListChecks, Play, Sparkles } from 'lucide-react';
import clsx from 'clsx';
import { Link } from 'react-router-dom';
import { errorMessage, get, post, qs } from '../../lib/api';
import { EmptyState, ErrorState, LoadingBlock, useToast } from '../ui';
import type { Note } from '../../lib/types';

/**
 * The AI workbench.
 *
 * A page that only *describes* the AI is a brochure. This is the part where the
 * user actually runs it: pick a note, pick what they want, and see the answer —
 * with the confidence and the method, because an extractive summary that says
 * nothing should say so.
 *
 * The three capabilities are the three analysis types the API already accepts;
 * nothing here is a new endpoint.
 */

type AnalysisType = 'SUMMARY' | 'SUGGESTED_LABELS' | 'SUGGESTED_ACTIONS';

interface AnalysisResult {
  analysis_id: string;
  analysis_type: AnalysisType;
  result: { summary?: string; labels?: string[]; actions?: string[]; method?: string };
  confidence: number;
  provider: string;
  model?: string;
  created_at: string;
}

const TYPES: Array<{ key: AnalysisType; labelKey: string; icon: typeof FileText }> = [
  { key: 'SUMMARY', labelKey: 'ai.runSummary', icon: FileText },
  { key: 'SUGGESTED_LABELS', labelKey: 'ai.runLabels', icon: ListChecks },
  { key: 'SUGGESTED_ACTIONS', labelKey: 'ai.runActions', icon: Sparkles },
];

export default function AiWorkbench({
  enabled,
  presetNoteId,
  presetNote,
}: {
  enabled: boolean;
  presetNoteId?: string;
  /** The open note, so a note older than the picker window still shows as chosen. */
  presetNote?: { id: string; title: string; privacy_level?: Note['privacy_level'] };
}) {
  const { t } = useTranslation();
  const { notify } = useToast();
  const [noteId, setNoteId] = useState(presetNoteId ?? '');
  const [type, setType] = useState<AnalysisType>('SUMMARY');
  const [result, setResult] = useState<AnalysisResult | null>(null);

  // Embedded in a note's analysis section the open note is the starting point;
  // picking another note in the list follows through to the workbench.
  useEffect(() => {
    if (!presetNoteId) return;
    setNoteId(presetNoteId);
    // The previous note's answer must not sit under the new note's title.
    setResult(null);
  }, [presetNoteId]);

  const notes = useQuery({
    queryKey: ['notes', 'ai-picker'],
    queryFn: () => get<Note[]>(`/notes${qs({ limit: 50 })}`),
    enabled,
  });

  const analyze = useMutation({
    mutationFn: () => post<AnalysisResult>(`/notes/${noteId}/analyze`, { analysis_type: type }),
    onSuccess: (response) => {
      setResult(response);
      notify(t('ai.ranToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  if (!enabled) {
    return (
      <section className="card p-5" data-testid="ai-workbench">
        <h2 className="section-title mb-2">{t('ai.workbench')}</h2>
        <p className="text-[11px] leading-5 text-ink-500">{t('ai.workbenchNeedsConsent')}</p>
        <Link
          to="/settings?tab=assistant"
          className="btn-soft mt-2 inline-flex items-center px-3 py-1 text-xs"
          data-testid="ai-consent-link"
        >
          {t('ai.consentLink')}
        </Link>
      </section>
    );
  }

  const list = notes.data ?? [];
  // The picker lists the newest notes; the open note may be older than that window.
  // Without its own <option> the select would look empty while the run still used it.
  const options =
    presetNote && !list.some((note) => note.id === presetNote.id) ? [presetNote, ...list] : list;
  const selected = options.find((note) => note.id === noteId);

  return (
    <section className="card min-w-0 p-5" data-testid="ai-workbench">
      <h2 className="section-title mb-1">{t('ai.workbench')}</h2>
      <p className="mb-3 text-[11px] leading-5 text-ink-500">{t('ai.workbenchHint')}</p>

      {notes.isLoading ? (
        <LoadingBlock />
      ) : notes.isError ? (
        <ErrorState message={errorMessage(notes.error)} onRetry={() => void notes.refetch()} />
      ) : !(notes.data ?? []).length ? (
        <EmptyState title={t('ai.noNotes')} hint={t('ai.noNotesHint')} />
      ) : (
        <div className="space-y-3">
          <label className="block text-xs text-ink-600">
            {t('ai.pickNote')}
            <select
              className="input mt-1 w-full"
              value={noteId}
              onChange={(event) => {
                setNoteId(event.target.value);
                setResult(null);
              }}
              data-testid="ai-note-select"
            >
              <option value="">{t('ai.pickNotePlaceholder')}</option>
              {options.map((note) => (
                <option key={note.id} value={note.id}>
                  {(note.title || t('notes.noTitle')).slice(0, 60)}
                  {note.privacy_level === 'PRIVATE' ? ` — ${t('ai.privateShort')}` : ''}
                </option>
              ))}
            </select>
          </label>

          <div className="flex flex-wrap gap-2" role="group" aria-label={t('ai.pickType')}>
            {TYPES.map(({ key, labelKey, icon: Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setType(key);
                  setResult(null);
                }}
                aria-pressed={type === key}
                className={clsx(
                  'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition',
                  type === key
                    ? 'border-primary-300 bg-primary-50 text-primary-700 dark:border-primary-500/40 dark:bg-primary-500/15 dark:text-primary-400'
                    : 'border-ink-200 text-ink-600 hover:bg-ink-50 dark:border-ink-700 dark:hover:bg-white/5',
                )}
                data-testid={`ai-type-${key}`}
              >
                <Icon size={13} aria-hidden />
                {t(labelKey)}
              </button>
            ))}
          </div>

          <button
            className="btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
            onClick={() => analyze.mutate()}
            disabled={!noteId || analyze.isPending}
            type="button"
            data-testid="ai-run"
          >
            <Play size={13} aria-hidden />
            {analyze.isPending ? t('ai.running') : t('ai.run')}
          </button>

          {selected?.privacy_level === 'PRIVATE' && (
            <p className="text-[11px] leading-5 text-amber-700 dark:text-amber-400">{t('ai.privateNote')}</p>
          )}

          {result && (
            <div className="rounded-xl border border-ink-200 bg-ink-50 p-3 dark:border-ink-700 dark:bg-white/5" data-testid="ai-result">
              <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] text-ink-500">
                <span>{t('ai.confidence', { value: Math.round(result.confidence * 100) })}</span>
                <span dir="ltr" className="truncate">
                  {result.model ?? result.provider}
                </span>
              </div>
              {result.analysis_type === 'SUMMARY' && (
                <p className="text-xs leading-6 text-ink-700">{result.result.summary || t('ai.empty')}</p>
              )}
              {result.analysis_type === 'SUGGESTED_LABELS' && (
                <div className="flex flex-wrap gap-1.5">
                  {(result.result.labels ?? []).length ? (
                    result.result.labels!.map((label) => (
                      <span key={label} className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] text-primary-700 dark:bg-primary-500/15 dark:text-primary-400">
                        {label}
                      </span>
                    ))
                  ) : (
                    <p className="text-xs text-ink-500">{t('ai.empty')}</p>
                  )}
                </div>
              )}
              {result.analysis_type === 'SUGGESTED_ACTIONS' && (
                <ul className="list-disc space-y-1 ps-5 text-xs leading-6 text-ink-700">
                  {(result.result.actions ?? []).length ? (
                    result.result.actions!.map((action) => <li key={action}>{action}</li>)
                  ) : (
                    <li className="list-none text-ink-500">{t('ai.empty')}</li>
                  )}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
