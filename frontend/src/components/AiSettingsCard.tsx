import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import { errorMessage, get, patch } from '../lib/api';
import { useToast } from './ui';

/**
 * P2.6 — the consent switch.
 *
 * Off by default, and the text says plainly where the analysis happens: on the
 * server, by a local extractive method, with no text leaving the machine. A
 * privacy setting that hides its own mechanism is not a setting, it is a hope.
 *
 * The checkbox keeps its own state: it is controlled by a query, and a click
 * that only re-renders after the round trip looks ignored (React reverts the
 * native state, and a scripted click reports "did not change its state").
 */

interface AiSettings {
  enabled: boolean;
  provider: string;
  updated_at: string | null;
}

export default function AiSettingsCard() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [pending, setPending] = useState<boolean | null>(null);

  const settings = useQuery({ queryKey: ['ai-settings'], queryFn: () => get<AiSettings>('/ai/settings') });

  const toggle = useMutation({
    mutationFn: (enabled: boolean) => patch<AiSettings>('/ai/settings', { enabled }),
    onSuccess: (result) => {
      queryClient.setQueryData(['ai-settings'], result);
      setPending(null);
      notify(result.enabled ? t('ai.enabledToast') : t('ai.disabledToast'), 'success');
    },
    onError: (error) => {
      setPending(null);
      notify(errorMessage(error), 'error');
    },
  });

  const enabled = pending ?? settings.data?.enabled ?? false;

  return (
    <section className="card p-5" data-testid="ai-settings">
      <div className="mb-2 flex items-center gap-2">
        <Sparkles size={15} className="text-primary-600" aria-hidden />
        <h2 className="section-title">{t('ai.title')}</h2>
      </div>
      <p className="mb-3 text-[11px] leading-5 text-ink-500">{t('ai.hint')}</p>
      <label className="flex items-center gap-2 text-xs text-ink-700">
        <input
          type="checkbox"
          className="h-4 w-4"
          checked={enabled}
          disabled={settings.isLoading || toggle.isPending}
          onChange={(event) => {
            // State first, request second: the box must answer the click.
            setPending(event.target.checked);
            toggle.mutate(event.target.checked);
          }}
          data-testid="ai-consent"
        />
        {t('ai.consent')}
      </label>
      <p className="mt-2 text-[11px] text-ink-400" data-testid="ai-provider">
        {t('ai.provider', { provider: settings.data?.provider ?? 'local-extractive' })}
      </p>
    </section>
  );
}
