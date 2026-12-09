import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Zap } from 'lucide-react';
import { Modal, useToast } from './ui';
import { errorMessage, post } from '../lib/api';
import type { CaptureResponse } from '../lib/types';

export function QuickCapture({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const [content, setContent] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { notify } = useToast();

  useEffect(() => {
    if (open) {
      setError(null);
      const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
      return () => window.clearTimeout(timer);
    }
  }, [open]);

  const capture = useMutation({
    mutationFn: (value: string) => post<CaptureResponse>('/capture', { content: value, suggested_type: 'auto' }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries();
      setContent('');
      setError(null);
      onClose();
      const isTask = result.entity_type === 'TASK';
      notify(isTask ? t('quickCapture.addedTask') : t('quickCapture.savedNote'), 'success', {
        label: t('quickCapture.view'),
        onClick: () =>
          navigate(isTask ? `/tasks?task=${result.entity_id}` : `/notes?note=${result.entity_id}`),
      });
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const submit = () => {
    const value = content.trim();
    if (!value) {
      setError(t('quickCapture.emptyError'));
      inputRef.current?.focus();
      return;
    }
    capture.mutate(value);
  };

  return (
    <Modal open={open} onClose={onClose} title={t('quickCapture.title')}>
      <label className="block">
        <span className="sr-only">{t('a11y.captureText')}</span>
        <textarea
          ref={inputRef}
          data-autofocus
          className="input min-h-[120px] resize-none text-base leading-7"
          placeholder={t('quickCapture.placeholder')}
          value={content}
          onChange={(event) => {
            setContent(event.target.value);
            if (error) setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              submit();
            }
          }}
          aria-describedby="capture-hint"
        />
      </label>
      {error && <p className="mt-2 text-xs text-red-600" role="alert">{error}</p>}
      <div className="mt-3 flex items-center justify-between gap-2">
        <p id="capture-hint" className="text-[11px] leading-5 text-ink-400">
          {t('quickCapture.hint')}
        </p>
        <button className="btn-primary" onClick={submit} disabled={capture.isPending} type="button">
          <Zap size={16} /> {capture.isPending ? t('quickCapture.submitting') : t('quickCapture.submit')}
        </button>
      </div>
    </Modal>
  );
}
