import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, FlaskConical, Plus, Trash2, Webhook } from 'lucide-react';
import clsx from 'clsx';
import { del, errorMessage, get, post } from '../lib/api';
import { useToast } from './ui';

/**
 * Webhooks: the outbound half of the integration surface.
 *
 * The signing secret is shown once, at creation, and never again — the server
 * keeps it encrypted and returns only a fingerprint. That is why the form asks
 * for a secret the user already knows instead of generating one and displaying
 * it: a value we cannot show later must not be a value we invented.
 */

interface WebhookRow {
  webhook_id: string;
  url: string;
  events: string[];
  is_active: boolean;
  failure_count: number;
  last_delivery_at: string | null;
  last_status: number | null;
  secret_fingerprint: string;
  created_at: string;
}

const MIN_SECRET = 16;

export default function WebhooksSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [events, setEvents] = useState<string[]>(['task.created']);

  const list = useQuery({
    queryKey: ['webhooks'],
    queryFn: () => get<WebhookRow[]>('/integrations/webhooks'),
  });

  const available = useQuery({
    queryKey: ['webhook-events'],
    queryFn: () => get<{ events: string[] }>('/integrations/webhooks/events'),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['webhooks'] });
  };

  const create = useMutation({
    mutationFn: () => post<WebhookRow>('/integrations/webhooks', { url: url.trim(), events, secret }),
    onSuccess: () => {
      setUrl('');
      setSecret('');
      setEvents(['task.created']);
      invalidate();
      toast.notify(t('settings.webhooks.added'), 'success');
    },
    onError: (error) => toast.notify(errorMessage(error), 'error'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => del(`/integrations/webhooks/${id}`),
    onSuccess: () => {
      invalidate();
      toast.notify(t('settings.webhooks.deleted'), 'success');
    },
    onError: (error) => toast.notify(errorMessage(error), 'error'),
  });

  const test = useMutation({
    mutationFn: (id: string) => post<{ status: string; response_status: number | null; error: string | null }>(`/integrations/webhooks/${id}/test`),
    onSuccess: (result) => {
      invalidate();
      if (result.status === 'DELIVERED') toast.notify(t('settings.webhooks.testDelivered', { status: result.response_status }), 'success');
      else toast.notify(t('settings.webhooks.testFailed', { reason: result.error ?? '—' }), 'error');
    },
    onError: (error) => toast.notify(errorMessage(error), 'error'),
  });

  const rows = list.data ?? [];
  const eventOptions = available.data?.events ?? [];
  const canSubmit = url.trim().length > 0 && events.length > 0 && secret.length >= MIN_SECRET;

  const toggleEvent = (event: string) => {
    setEvents((current) => (current.includes(event) ? current.filter((value) => value !== event) : [...current, event]));
  };

  return (
    <section className="card mt-4 p-5" data-testid="webhooks-settings">
      <h2 className="section-title flex items-center gap-2">
        <Webhook size={15} className="text-primary-600" aria-hidden />
        {t('settings.webhooks.title')}
      </h2>
      <p className="mt-1 text-[11px] leading-5 text-ink-500">{t('settings.webhooks.hint')}</p>

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <label className="block text-xs">
          <span className="mb-1 block text-ink-600">{t('settings.webhooks.url')}</span>
          <input
            className="input w-full"
            data-testid="webhook-url"
            dir="ltr"
            placeholder="https://example.com/yadavar"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        </label>
        <label className="block text-xs">
          <span className="mb-1 block text-ink-600">{t('settings.webhooks.secret')}</span>
          <input
            className="input w-full"
            data-testid="webhook-secret"
            dir="ltr"
            type="password"
            autoComplete="new-password"
            placeholder={t('settings.webhooks.secretPlaceholder')}
            value={secret}
            onChange={(event) => setSecret(event.target.value)}
          />
          <span className="mt-1 block text-[10px] text-ink-500">{t('settings.webhooks.secretHint', { min: MIN_SECRET })}</span>
        </label>
      </div>

      <fieldset className="mt-3">
        <legend className="mb-1 text-xs text-ink-600">{t('settings.webhooks.events')}</legend>
        <div className="flex flex-wrap gap-1.5" data-testid="webhook-events">
          {eventOptions.map((event) => {
            const selected = events.includes(event);
            return (
              <button
                key={event}
                type="button"
                aria-pressed={selected}
                data-testid={`webhook-event-${event}`}
                onClick={() => toggleEvent(event)}
                className={clsx(
                  'rounded-full border px-2.5 py-1 text-[11px] transition',
                  selected
                    ? 'border-primary-500 bg-primary-50 text-primary-700 dark:border-primary-500/40 dark:bg-primary-500/15 dark:text-primary-600'
                    : 'border-ink-200 text-ink-600 hover:border-ink-300',
                )}
              >
                {event}
              </button>
            );
          })}
        </div>
      </fieldset>

      <button
        type="button"
        className="btn btn-primary mt-3 inline-flex items-center gap-1.5"
        data-testid="webhook-add"
        disabled={!canSubmit || create.isPending}
        onClick={() => create.mutate()}
      >
        <Plus size={14} aria-hidden />
        {t('settings.webhooks.add')}
      </button>

      <ul className="mt-4 space-y-2" data-testid="webhook-list">
        {rows.length === 0 && <li className="text-xs text-ink-500">{t('settings.webhooks.empty')}</li>}
        {rows.map((row) => (
          <li key={row.webhook_id} data-testid={`webhook-row-${row.webhook_id}`} className="rounded-lg border border-ink-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 break-all text-xs font-medium" dir="ltr">
                {row.url}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  className="btn btn-ghost inline-flex items-center gap-1 text-[11px]"
                  data-testid={`webhook-test-${row.webhook_id}`}
                  onClick={() => test.mutate(row.webhook_id)}
                >
                  <FlaskConical size={13} aria-hidden />
                  {t('settings.webhooks.test')}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost inline-flex items-center gap-1 text-[11px] text-red-600"
                  data-testid={`webhook-delete-${row.webhook_id}`}
                  onClick={() => remove.mutate(row.webhook_id)}
                >
                  <Trash2 size={13} aria-hidden />
                  {t('settings.webhooks.delete')}
                </button>
              </div>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {row.events.map((event) => (
                <span key={event} className="rounded-full bg-ink-100 px-2 py-0.5 text-[10px] text-ink-600 dark:bg-white/10 dark:text-ink-600" dir="ltr">
                  {event}
                </span>
              ))}
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px] text-ink-500">
              <span dir="ltr">
                {t('settings.webhooks.fingerprint')}: <code>{row.secret_fingerprint}</code>
              </span>
              {row.is_active ? (
                <span className="inline-flex items-center gap-1 text-emerald-600">
                  <CheckCircle2 size={11} aria-hidden />
                  {t('settings.webhooks.active')}
                </span>
              ) : (
                <span className="text-red-600">{t('settings.webhooks.inactive', { count: row.failure_count })}</span>
              )}
              {row.last_status !== null && <span dir="ltr">HTTP {row.last_status}</span>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}