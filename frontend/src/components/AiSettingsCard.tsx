import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { EyeOff, ShieldCheck, Sparkles } from 'lucide-react';
import clsx from 'clsx';
import { del, errorMessage, get, patch, post, put, qs } from '../lib/api';
import { useToast } from './ui';

/**
 * BYOK — the caller's own AI provider as the server describes it.
 * `source: 'user'` is their row, `'server'` the deployment key, `'none'` neither.
 * The key itself never arrives here; only its last four characters.
 */
interface ProviderView {
  source: 'user' | 'server' | 'none';
  base_url?: string;
  model?: string;
  key_hint?: string;
  verified_at?: string;
  server_configured?: boolean;
}

/**
 * P2.6 consent, P3.3 the switches underneath it, and A3.1 the proactive
 * suggestions switch beside them.
 *
 * Off by default, and the text says plainly where the analysis happens: on the
 * server, by a local extractive method, with no text leaving the machine. A
 * privacy setting that hides its own mechanism is not a setting, it is a hope.
 *
 * The checkbox keeps its own state: it is controlled by a query, and a click
 * that only re-renders after the round trip looks ignored (React reverts the
 * native state, and a scripted click reports "did not change its state").
 *
 * The module switches exist because one switch for the whole account is honest
 * but blunt: wanting note summaries is not the same as wanting an AI to decide
 * the week. The dashboard beneath them reports what the AI actually did — counted
 * from the audit log by the server, not remembered here.
 *
 * The proactive switch is deliberately NOT gated on the master consent: "may the
 * app nudge me without being asked?" is a different question from "may AI read my
 * notes?" — the server's sweep reads only preferences.ai.proactive, and a switch
 * the server ignores would be a lie with a handle. Its text carries the whole
 * contract the sweep enforces: the two rules, quiet hours, the 24h cap, and the
 * promise that nothing is changed on the user's behalf.
 */

type AiModule = 'NOTES_ANALYSIS' | 'TASK_PLANNING' | 'DAILY_REVIEW' | 'DISCOVERY_MATCH' | 'EVENT_PREP';

const MODULES: AiModule[] = ['NOTES_ANALYSIS', 'TASK_PLANNING', 'DAILY_REVIEW', 'DISCOVERY_MATCH', 'EVENT_PREP'];

interface AiSettings {
  enabled: boolean;
  /** A3.1 — independent of `enabled`; the sweep reads this key only. */
  proactive: boolean;
  modules: Record<AiModule, boolean>;
  provider: string;
  updated_at: string | null;
}

/** A3.6 — what the assistant is made of, reported by the server, not guessed here. */
interface AgentCapabilities {
  planner: string;
  external: { configured: boolean; model: string | null; sends: string };
  tools: { read: number; write: number };
}

interface PrivacyDashboard {
  ai: { enabled: boolean; modules: Record<AiModule, boolean>; provider: string; model: string };
  notes: { total: number; private: number; standard: number; public: number };
  audit_30d: { reads: number; writes: number; denials: number };
  recent_denials: { at: string; target: string | null; reason: string | null; code: string | null }[];
}

export default function AiSettingsCard() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [pending, setPending] = useState<boolean | null>(null);
  const [proactivePending, setProactivePending] = useState<boolean | null>(null);
  const [conversePending, setConversePending] = useState<boolean | null>(null);

  const settings = useQuery({ queryKey: ['ai-settings'], queryFn: () => get<AiSettings>('/ai/settings') });
  const capabilities = useQuery({
    queryKey: ['agent-capabilities'],
    queryFn: () => get<AgentCapabilities>('/agent/capabilities'),
  });
  const dashboard = useQuery({
    queryKey: ['privacy-dashboard'],
    queryFn: () => get<PrivacyDashboard>('/users/me/privacy-dashboard'),
  });
  // AX-4 — the separate converse consent (agent.converse). Stored on
  // users.preferences, not in /ai/settings: two permissions, two endpoints.
  const converse = useQuery({
    queryKey: ['agent-converse-consent'],
    queryFn: () => get<{ enabled: boolean }>('/agent/converse-consent'),
  });

  const toggle = useMutation({
    mutationFn: (enabled: boolean) => patch<AiSettings>('/ai/settings', { enabled }),
    onSuccess: (result) => {
      queryClient.setQueryData(['ai-settings'], result);
      setPending(null);
      void queryClient.invalidateQueries({ queryKey: ['privacy-dashboard'] });
      notify(result.enabled ? t('ai.enabledToast') : t('ai.disabledToast'), 'success');
    },
    onError: (error) => {
      setPending(null);
      notify(errorMessage(error), 'error');
    },
  });

  const toggleModule = useMutation({
    mutationFn: (input: { module: AiModule; enabled: boolean }) => patch<AiSettings>('/ai/settings/modules', input),
    onSuccess: (result) => {
      queryClient.setQueryData(['ai-settings'], result);
      void queryClient.invalidateQueries({ queryKey: ['privacy-dashboard'] });
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const toggleProactive = useMutation({
    // Its own key on the same settings resource: the server refuses a body with
    // neither field, so this cannot silently reset the master consent.
    mutationFn: (proactive: boolean) => patch<AiSettings>('/ai/settings', { proactive }),
    onSuccess: (result) => {
      queryClient.setQueryData(['ai-settings'], result);
      setProactivePending(null);
      notify(result.proactive ? t('ai.proactiveOnToast') : t('ai.proactiveOffToast'), 'success');
    },
    onError: (error) => {
      setProactivePending(null);
      notify(errorMessage(error), 'error');
    },
  });

  const toggleConverse = useMutation({
    mutationFn: (enabled: boolean) => post<{ enabled: boolean }>('/agent/converse-consent', { enabled }),
    onSuccess: (result) => {
      queryClient.setQueryData(['agent-converse-consent'], result);
      setConversePending(null);
      notify(result.enabled ? t('ai.converseOnToast') : t('ai.converseOffToast'), 'success');
    },
    onError: (error) => {
      setConversePending(null);
      notify(errorMessage(error), 'error');
    },
  });

  const enabled = pending ?? settings.data?.enabled ?? false;
  const proactive = proactivePending ?? settings.data?.proactive ?? false;
  const converseOn = conversePending ?? converse.data?.enabled ?? false;

  // --- BYOK: the user's own provider -----------------------------------------
  const provider = useQuery({
    queryKey: ['ai-provider'],
    queryFn: () => get<ProviderView>('/ai/provider'),
  });
  const [providerUrl, setProviderUrl] = useState('');
  const [providerKey, setProviderKey] = useState('');
  const [providerModel, setProviderModel] = useState('');
  const [providerModelOptions, setProviderModelOptions] = useState<string[]>([]);
  const [providerError, setProviderError] = useState<string | null>(null);

  useEffect(() => {
    if (provider.data?.source === 'user' && provider.data.base_url && !providerUrl) {
      setProviderUrl(provider.data.base_url);
    }
    if (provider.data?.source === 'user' && provider.data.model && !providerModel) {
      setProviderModel(provider.data.model);
    }
  }, [provider.data, providerUrl, providerModel]);

  const modelsMutation = useMutation({
    mutationFn: () =>
      get<{ models: string[] }>(
        `/ai/provider/models${qs({ base_url: providerUrl.trim(), api_key: providerKey.trim() })}`,
      ),
    onSuccess: (result) => {
      setProviderModelOptions(result.models);
      setProviderError(null);
      if (!result.models.includes(providerModel)) setProviderModel(result.models[0] ?? '');
      notify(t('ai.providerModelsFound', { count: result.models.length }), 'success');
    },
    onError: (error) => {
      setProviderModelOptions([]);
      setProviderError(errorMessage(error));
    },
  });

  const saveProvider = useMutation({
    mutationFn: () =>
      put<ProviderView>('/ai/provider', {
        base_url: providerUrl.trim(),
        api_key: providerKey.trim() || undefined,
        model: providerModel,
      }),
    onSuccess: (result) => {
      queryClient.setQueryData(['ai-provider'], result);
      setProviderKey('');
      setProviderError(null);
      notify(t('ai.providerSaved'), 'success');
    },
    onError: (error) => setProviderError(errorMessage(error)),
  });

  const removeProvider = useMutation({
    mutationFn: () => del<ProviderView>('/ai/provider'),
    onSuccess: (result) => {
      queryClient.setQueryData(['ai-provider'], result);
      setProviderModelOptions([]);
      setProviderError(null);
      notify(t('ai.providerRemoved'), 'success');
    },
    onError: (error) => setProviderError(errorMessage(error)),
  });

  const providerSource = provider.data?.source ?? 'none';
  const modules = settings.data?.modules;
  const stats = dashboard.data;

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
      {/*
        A3.6 — the line that makes the privacy claim checkable. It is read from the
        server's own configuration, so it cannot drift from what the service does.
      */}
      <p
        className={clsx(
          'mt-1 text-[11px]',
          capabilities.data?.external.configured
            ? 'text-amber-700 dark:text-amber-300'
            : 'text-emerald-700 dark:text-emerald-300',
        )}
        data-testid="ai-external"
      >
        {capabilities.data?.external.configured
          ? t('ai.externalOn', { model: capabilities.data.external.model ?? '—' })
          : t('ai.externalOff')}
      </p>

      <fieldset className="mt-4" data-testid="ai-modules">
        <legend className="mb-1 text-xs text-ink-600">{t('ai.modulesTitle')}</legend>
        <p className="mb-2 text-[10px] leading-4 text-ink-500">{t('ai.modulesHint')}</p>
        <ul className="space-y-1.5">
          {MODULES.map((module) => {
            const on = modules?.[module] ?? false;
            return (
              <li key={module} className="flex items-center justify-between gap-3">
                <span className="text-[11px] text-ink-700">{t(`ai.modules.${module}`)}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={t(`ai.modules.${module}`)}
                  data-testid={`ai-module-${module}`}
                  disabled={!enabled || toggleModule.isPending}
                  onClick={() => toggleModule.mutate({ module, enabled: !on })}
                  className={clsx(
                    'relative h-5 w-9 shrink-0 rounded-full transition',
                    on ? 'bg-primary-600' : 'bg-ink-300',
                    !enabled && 'opacity-40',
                  )}
                >
                  <span
                    className={clsx(
                      'absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all',
                      on ? 'start-4.5' : 'start-0.5',
                    )}
                  />
                </button>
              </li>
            );
          })}
        </ul>
        {!enabled && <p className="mt-2 text-[10px] text-ink-500">{t('ai.modulesNeedConsent')}</p>}
      </fieldset>

      <fieldset className="mt-4" data-testid="ai-proactive">
        <legend className="mb-1 text-xs text-ink-600">{t('ai.proactiveTitle')}</legend>
        <p className="mb-2 text-[10px] leading-4 text-ink-500">{t('ai.proactiveHint')}</p>
        <label className="flex items-center gap-2 text-xs text-ink-700">
          <button
            type="button"
            role="switch"
            aria-checked={proactive}
            aria-label={t('ai.proactiveTitle')}
            data-testid="ai-proactive-switch"
            disabled={settings.isLoading || toggleProactive.isPending}
            onClick={() => {
              // Same contract as the consent checkbox: state first, request second.
              setProactivePending(!proactive);
              toggleProactive.mutate(!proactive);
            }}
            className={clsx(
              'relative h-5 w-9 shrink-0 rounded-full transition',
              proactive ? 'bg-primary-600' : 'bg-ink-300',
            )}
          >
            <span
              className={clsx(
                'absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all',
                proactive ? 'start-4.5' : 'start-0.5',
              )}
            />
          </button>
          {t('ai.proactiveConsent')}
        </label>
        <p className="mt-2 text-[10px] leading-4 text-ink-500">{t('ai.proactiveRules')}</p>
        <p className="mt-1 text-[10px] leading-4 text-ink-500">{t('ai.proactiveLimits')}</p>
        <p className="mt-1 text-[10px] leading-4 text-ink-500" data-testid="ai-proactive-promise">
          {t('ai.proactiveNothingChanged')}
        </p>
      </fieldset>

      <fieldset className="mt-4" data-testid="ai-converse">
        <legend className="mb-1 text-xs text-ink-600">{t('ai.converseTitle')}</legend>
        <p className="mb-2 text-[10px] leading-4 text-ink-500">{t('ai.converseHint')}</p>
        <label className="flex items-center gap-2 text-xs text-ink-700">
          <button
            type="button"
            role="switch"
            aria-checked={converseOn}
            aria-label={t('ai.converseTitle')}
            data-testid="ai-converse-switch"
            disabled={!enabled || settings.isLoading || converse.isLoading || toggleConverse.isPending}
            onClick={() => {
              setConversePending(!converseOn);
              toggleConverse.mutate(!converseOn);
            }}
            className={clsx(
              'relative h-5 w-9 shrink-0 rounded-full transition',
              converseOn ? 'bg-primary-600' : 'bg-ink-300',
              !enabled && 'opacity-40',
            )}
          >
            <span
              className={clsx(
                'absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all',
                converseOn ? 'start-4.5' : 'start-0.5',
              )}
            />
          </button>
          {t('ai.converseConsent')}
        </label>
        {!enabled && <p className="mt-2 text-[10px] text-ink-500">{t('ai.converseNeedsAi')}</p>}
      </fieldset>

      <fieldset className="mt-4 rounded-xl border border-ink-200 p-3" data-testid="ai-provider-form">
        <legend className="px-1 text-xs text-ink-600">{t('ai.providerTitle')}</legend>
        <p className="mb-2 text-[10px] leading-4 text-ink-500">{t('ai.providerHint')}</p>
        <p className="mb-2 text-[11px] text-ink-600" data-testid="ai-provider-source">
          {providerSource === 'user'
            ? t('ai.providerSourceUser', { hint: provider.data?.key_hint ?? '', model: provider.data?.model ?? '' })
            : providerSource === 'server'
              ? t('ai.providerSourceServer')
              : t('ai.providerSourceNone')}
        </p>
        <div className="grid gap-2">
          <label className="text-[10px] text-ink-500" htmlFor="provider-url">
            {t('ai.providerUrlLabel')}
          </label>
          <input
            id="provider-url"
            data-testid="provider-url"
            className="input text-xs"
            dir="ltr"
            placeholder="https://api.openrouter.ai/api/v1"
            value={providerUrl}
            onChange={(event) => setProviderUrl(event.target.value)}
          />
          <label className="text-[10px] text-ink-500" htmlFor="provider-key">
            {t('ai.providerKeyLabel')}
          </label>
          <input
            id="provider-key"
            data-testid="provider-key"
            className="input text-xs"
            dir="ltr"
            type="password"
            autoComplete="off"
            placeholder={providerSource === 'user' ? t('ai.providerKeyKeep') : 'sk-...'}
            value={providerKey}
            onChange={(event) => setProviderKey(event.target.value)}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn-ghost px-3 py-1 text-xs"
              data-testid="provider-models-button"
              disabled={!providerUrl.trim() || !providerKey.trim() || modelsMutation.isPending}
              onClick={() => modelsMutation.mutate()}
            >
              {t('ai.providerFetchModels')}
            </button>
            {providerModelOptions.length > 0 && (
              <select
                data-testid="provider-model"
                className="input text-xs"
                dir="ltr"
                value={providerModel}
                onChange={(event) => setProviderModel(event.target.value)}
              >
                <option value="">{t('ai.providerModelPlaceholder')}</option>
                {providerModelOptions.map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary px-3 py-1 text-xs"
              data-testid="provider-save"
              disabled={!providerUrl.trim() || !providerModel || saveProvider.isPending}
              onClick={() => saveProvider.mutate()}
            >
              {t('ai.providerSave')}
            </button>
            <button
              type="button"
              className="btn-ghost px-3 py-1 text-xs"
              data-testid="provider-remove"
              disabled={providerSource !== 'user' || removeProvider.isPending}
              onClick={() => removeProvider.mutate()}
            >
              {t('ai.providerRemove')}
            </button>
          </div>
          {providerError && (
            <p className="text-[10px] text-red-600" data-testid="provider-error">
              {providerError}
            </p>
          )}
        </div>
      </fieldset>

      {stats && (
        <div className="mt-4 rounded-xl border border-ink-200 p-3" data-testid="privacy-dashboard">
          <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-ink-700">
            <ShieldCheck size={13} className="text-emerald-600" aria-hidden />
            {t('ai.privacy.title')}
          </h3>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
            <dt className="text-ink-500">{t('ai.privacy.notes')}</dt>
            <dd className="text-end text-ink-700" data-testid="privacy-notes">
              {t('ai.privacy.notesValue', { private: stats.notes.private, total: stats.notes.total })}
            </dd>
            <dt className="text-ink-500">{t('ai.privacy.reads')}</dt>
            <dd className="text-end text-ink-700" data-testid="privacy-reads">
              {stats.audit_30d.reads}
            </dd>
            <dt className="text-ink-500">{t('ai.privacy.writes')}</dt>
            <dd className="text-end text-ink-700">{stats.audit_30d.writes}</dd>
            <dt className="text-ink-500">{t('ai.privacy.denials')}</dt>
            <dd className="text-end text-ink-700" data-testid="privacy-denials">
              {stats.audit_30d.denials}
            </dd>
          </dl>
          {stats.recent_denials.length > 0 && (
            <p className="mt-2 flex items-start gap-1.5 text-[10px] leading-4 text-ink-500" data-testid="privacy-last-denial">
              <EyeOff size={11} className="mt-0.5 shrink-0" aria-hidden />
              {t('ai.privacy.lastDenial', { reason: stats.recent_denials[0].reason ?? '—' })}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
