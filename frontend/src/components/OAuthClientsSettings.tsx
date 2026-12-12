import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { KeyRound, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import { del, errorMessage, get, post } from '../lib/api';
import { useToast } from './ui';

/**
 * P3.4 — registering an OAuth app, from the user's side.
 *
 * The client secret is shown exactly once, in a panel that stays until the user
 * dismisses it, because there is no second chance: the server keeps a hash, not
 * the secret. Saying that plainly is the whole design — a "copy" button that
 * silently fails to be the only copy would be worse than no button.
 *
 * Scopes are chosen from the server's list rather than typed, so a user cannot
 * grant something the API does not understand.
 */

interface OAuthClient {
  id: string;
  name: string;
  client_id: string;
  redirect_uris: string[];
  scopes: string[];
  is_active: boolean;
  created_at: string;
}

interface CreatedClient extends OAuthClient {
  client_secret: string;
}

/**
 * Scope ids are protocol, not prose: a user should read "read tasks", not
 * `tasks.read`. The raw id stays in the tooltip and in the API, and the visible
 * text is translated — which also keeps the UI audit (it flags dotted identifiers
 * as untranslated keys) honest.
 */
const SCOPE_LABEL: Record<string, string> = {
  'tasks.read': 'scopeTasksRead',
  'tasks.write': 'scopeTasksWrite',
  'calendar.read': 'scopeCalendarRead',
  'calendar.write': 'scopeCalendarWrite',
  'notes.read': 'scopeNotesRead',
  'planning.read': 'scopePlanningRead',
};

export default function OAuthClientsSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [name, setName] = useState('');
  const [redirects, setRedirects] = useState('');
  const [scopes, setScopes] = useState<string[]>(['tasks.read']);
  const [created, setCreated] = useState<CreatedClient | null>(null);

  const list = useQuery({ queryKey: ['oauth-clients'], queryFn: () => get<OAuthClient[]>('/integrations/oauth/clients') });
  const available = useQuery({ queryKey: ['oauth-scopes'], queryFn: () => get<{ scopes: string[] }>('/oauth/scopes') });

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['oauth-clients'] });

  const create = useMutation({
    mutationFn: () =>
      post<CreatedClient>('/integrations/oauth/clients', {
        name: name.trim(),
        redirect_uris: redirects
          .split(/[\s,]+/)
          .map((value) => value.trim())
          .filter(Boolean),
        scopes,
      }),
    onSuccess: (result) => {
      setCreated(result);
      setName('');
      setRedirects('');
      setScopes(['tasks.read']);
      invalidate();
      toast.notify(t('settings.oauthClients.created'), 'success');
    },
    onError: (error) => toast.notify(errorMessage(error), 'error'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => del(`/integrations/oauth/clients/${id}`),
    onSuccess: () => {
      invalidate();
      toast.notify(t('settings.oauthClients.deleted'), 'success');
    },
    onError: (error) => toast.notify(errorMessage(error), 'error'),
  });

  const rows = list.data ?? [];
  const scopeOptions = available.data?.scopes ?? [];
  const redirectList = redirects.split(/[\s,]+/).filter(Boolean);
  const canSubmit = name.trim().length > 0 && redirectList.length > 0 && scopes.length > 0;

  const toggleScope = (scope: string) => {
    setScopes((current) => (current.includes(scope) ? current.filter((value) => value !== scope) : [...current, scope]));
  };

  return (
    <section className="card mt-4 p-5" data-testid="oauth-clients-settings">
      <h2 className="section-title flex items-center gap-2">
        <KeyRound size={15} className="text-primary-600" aria-hidden />
        {t('settings.oauthClients.title')}
      </h2>
      <p className="mt-1 text-[11px] leading-5 text-ink-500">{t('settings.oauthClients.hint')}</p>

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <label className="block text-xs">
          <span className="mb-1 block text-ink-600">{t('settings.oauthClients.name')}</span>
          <input
            className="input w-full"
            data-testid="oauth-client-name"
            placeholder={t('settings.oauthClients.namePlaceholder')}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="block text-xs">
          <span className="mb-1 block text-ink-600">{t('settings.oauthClients.redirects')}</span>
          <input
            className="input w-full"
            data-testid="oauth-client-redirects"
            dir="ltr"
            placeholder="https://app.example/callback"
            value={redirects}
            onChange={(event) => setRedirects(event.target.value)}
          />
          <span className="mt-1 block text-[10px] text-ink-500">{t('settings.oauthClients.redirectsHint')}</span>
        </label>
      </div>

      <fieldset className="mt-3">
        <legend className="mb-1 text-xs text-ink-600">{t('settings.oauthClients.scopes')}</legend>
        <div className="flex flex-wrap gap-1.5" data-testid="oauth-scopes">
          {scopeOptions.map((scope) => {
            const selected = scopes.includes(scope);
            return (
              <button
                key={scope}
                type="button"
                aria-pressed={selected}
                data-testid={`oauth-scope-${scope}`}
                onClick={() => toggleScope(scope)}
                title={scope}
                className={clsx(
                  'rounded-full border px-2.5 py-1 text-[11px] transition',
                  selected
                    ? 'border-primary-500 bg-primary-50 text-primary-700 dark:border-primary-500/40 dark:bg-primary-500/15 dark:text-primary-600'
                    : 'border-ink-200 text-ink-600 hover:border-ink-300',
                )}
              >
                {t(`settings.oauthClients.${SCOPE_LABEL[scope] ?? 'scopeTasksRead'}`)}
              </button>
            );
          })}
        </div>
      </fieldset>

      <button
        type="button"
        className="btn btn-primary mt-3 inline-flex items-center gap-1.5"
        data-testid="oauth-client-add"
        disabled={!canSubmit || create.isPending}
        onClick={() => create.mutate()}
      >
        <Plus size={14} aria-hidden />
        {t('settings.oauthClients.add')}
      </button>

      {created && (
        <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-500/40 dark:bg-amber-500/10" data-testid="oauth-client-secret">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
            <ShieldAlert size={13} aria-hidden />
            {t('settings.oauthClients.secretOnce')}
          </p>
          <dl className="mt-2 space-y-1 text-[11px]">
            <div className="flex gap-2">
              <dt className="w-24 shrink-0 text-ink-500">{t('settings.oauthClients.clientId')}</dt>
              <dd className="min-w-0 break-all font-mono" dir="ltr">{created.client_id}</dd>
            </div>
            <div className="flex gap-2">
              <dt className="w-24 shrink-0 text-ink-500">{t('settings.oauthClients.clientSecret')}</dt>
              <dd className="min-w-0 break-all font-mono" dir="ltr">{created.client_secret}</dd>
            </div>
          </dl>
          <button
            type="button"
            className="btn btn-ghost mt-2 text-[11px]"
            data-testid="oauth-client-secret-dismiss"
            onClick={() => setCreated(null)}
          >
            {t('settings.oauthClients.dismiss')}
          </button>
        </div>
      )}

      <ul className="mt-4 space-y-2" data-testid="oauth-client-list">
        {rows.length === 0 && <li className="text-xs text-ink-500">{t('settings.oauthClients.empty')}</li>}
        {rows.map((row) => (
          <li key={row.id} data-testid={`oauth-client-row-${row.id}`} className="rounded-lg border border-ink-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium">{row.name}</span>
              <button
                type="button"
                className="btn btn-ghost inline-flex items-center gap-1 text-[11px] text-red-600"
                data-testid={`oauth-client-delete-${row.id}`}
                onClick={() => remove.mutate(row.id)}
              >
                <Trash2 size={13} aria-hidden />
                {t('settings.oauthClients.delete')}
              </button>
            </div>
            <p className="mt-1 break-all font-mono text-[10px] text-ink-500" dir="ltr">{row.client_id}</p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {row.scopes.map((scope) => (
                <span
                  key={scope}
                  title={scope}
                  className="rounded-full bg-ink-100 px-2 py-0.5 text-[10px] text-ink-600 dark:bg-white/10 dark:text-ink-600"
                >
                  {t(`settings.oauthClients.${SCOPE_LABEL[scope] ?? 'scopeTasksRead'}`)}
                </span>
              ))}
            </div>
            <p className="mt-1 break-all text-[10px] text-ink-500" dir="ltr">{row.redirect_uris.join(' · ')}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}