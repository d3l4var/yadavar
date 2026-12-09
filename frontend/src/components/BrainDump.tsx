import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Brain, CheckSquare, FileText } from 'lucide-react';
import { Modal } from './ui';
import { post } from '../lib/api';

interface DumpLine {
  index: number;
  text: string;
  suggested_type: 'task' | 'note';
  estimated_duration_minutes: number | null;
}

/**
 * Brain Dump (F02): empty the head line by line, preview what the system would
 * create, then confirm. Nothing is written before the user accepts.
 */
export function BrainDump({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const [content, setContent] = useState('');
  const [lines, setLines] = useState<DumpLine[] | null>(null);
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [types, setTypes] = useState<Record<number, 'task' | 'note'>>({});
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const qc = useQueryClient();

  useEffect(() => {
    if (!open) {
      setContent('');
      setLines(null);
      setSelected({});
      setTypes({});
      setError(null);
      setSummary(null);
    }
  }, [open]);

  const preview = useMutation({
    mutationFn: () => post<{ items: DumpLine[] }>('/capture/brain-dump', { content, mode: 'preview' }),
    onSuccess: (res: any) => {
      const items: DumpLine[] = res.items ?? [];
      setLines(items);
      setSelected(Object.fromEntries(items.map((item) => [item.index, true])));
      setTypes(Object.fromEntries(items.map((item) => [item.index, item.suggested_type])));
      setError(items.length ? null : t('brainDump.noLines'));
    },
    onError: (err: any) => setError(err.message),
  });

  const create = useMutation({
    mutationFn: () =>
      post('/capture/brain-dump', {
        content,
        mode: 'create',
        items: (lines ?? [])
          .filter((line) => selected[line.index])
          .map((line) => ({ text: line.text, type: types[line.index] ?? line.suggested_type })),
      }),
    onSuccess: (res: any) => {
      qc.invalidateQueries();
      setSummary(t('brainDump.createdSummary', { tasks: res.created.tasks, notes: res.created.notes }));
      setTimeout(onClose, 1200);
    },
    onError: (err: any) => setError(err.message),
  });

  const selectedCount = useMemo(() => (lines ?? []).filter((line) => selected[line.index]).length, [lines, selected]);

  return (
    <Modal open={open} onClose={onClose} title={t('brainDump.title')} wide>
      <p className="mb-3 text-xs leading-6 text-ink-500">
        {t('brainDump.intro')}
      </p>
      <textarea
        className="input min-h-[140px] leading-7"
        placeholder={t('brainDump.placeholder')}
        value={content}
        onChange={(event) => {
          setContent(event.target.value);
          setLines(null);
          setSummary(null);
        }}
        autoFocus
      />

      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="text-[11px] text-ink-400">{content.trim() ? t('brainDump.lineCount', { count: content.split(/\r?\n/).filter((l) => l.trim()).length }) : t('brainDump.nothingWritten')}</span>
        <button className="btn-soft" onClick={() => preview.mutate()} disabled={!content.trim() || preview.isPending} type="button">
          <Brain size={16} /> {t('brainDump.preview')}
        </button>
      </div>

      {lines && lines.length > 0 && (
        <div className="mt-4 space-y-2">
          {lines.map((line) => {
            const type = types[line.index] ?? line.suggested_type;
            return (
              <div key={line.index} className="flex items-center gap-2 rounded-xl border border-ink-200 p-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-primary-500"
                  checked={!!selected[line.index]}
                  onChange={(event) => setSelected((prev) => ({ ...prev, [line.index]: event.target.checked }))}
                  aria-label={t('a11y.selectItem', { text: line.text })}
                />
                <span className="min-w-0 flex-1 truncate text-sm">{line.text}</span>
                <select
                  className="input max-w-[110px] py-1 text-xs"
                  value={type}
                  onChange={(event) => setTypes((prev) => ({ ...prev, [line.index]: event.target.value as 'task' | 'note' }))}
                  aria-label={t('a11y.itemType')}
                >
                  <option value="task">{t('a11y.task')}</option>
                  <option value="note">{t('a11y.note')}</option>
                </select>
                {type === 'task' ? <CheckSquare size={15} className="text-primary-500" /> : <FileText size={15} className="text-ink-400" />}
              </div>
            );
          })}
        </div>
      )}

      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
      {summary && <p className="mt-2 text-xs text-emerald-600">{summary}</p>}

      <div className="mt-4 flex justify-end gap-2">
        <button className="btn-ghost" onClick={onClose} type="button">
          {t('brainDump.close')}
        </button>
        <button className="btn-primary" onClick={() => create.mutate()} disabled={!selectedCount || create.isPending} type="button">
          {t('brainDump.createN', { count: selectedCount || '' })}
        </button>
      </div>
    </Modal>
  );
}
