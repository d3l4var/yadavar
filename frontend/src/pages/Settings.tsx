import { lazy, Suspense, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FileText, ListChecks, LogOut, ShieldCheck, Sparkles } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { API_BASE, errorMessage, get, patch, post, signOut } from '../lib/api';
import { Badge, ErrorState, Field, LoadingBlock, PageHeader, useToast } from '../components/ui';
import AppearanceSettings from '../components/AppearanceSettings';
import LanguageSettings from '../components/LanguageSettings';
import LocationSettings from '../components/LocationSettings';
import WebhooksSettings from '../components/WebhooksSettings';
import OAuthClientsSettings from '../components/OAuthClientsSettings';
import AiSettingsCard from '../components/AiSettingsCard';
import { RankingWeightsCard } from '../components/RankingWeightsCard';
import { KnowledgeTransparencyCard } from '../components/KnowledgeTransparencyCard';
import AiWorkbench from '../components/ai/AiWorkbench';
import { useAuth } from '../store/auth';
import type { PlanningMethodType, PlanningProfile, User } from '../lib/types';

const AuditLogPanel = lazy(() =>
  import('../components/audit/AuditLogPanel').then((module) => ({ default: module.AuditLogPanel })),
);

const METHOD_TYPES: PlanningMethodType[] = ['TIME_BLOCKING', 'MIT', 'POMODORO', 'EISENHOWER', 'ENERGY_BASED', 'FLEXIBLE'];

// A brand-new account has no planning profile at all, so capacity is unknown
// and every planning feature degrades to a guess. One click creates the rule
// the rest of the product depends on.
const WORKING_DAYS = Object.fromEntries(
  ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((day) => [day, [{ start: '09:00', end: '17:00' }]]),
);

const TIMEZONES: string[] = (() => {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  try {
    return supported ? supported('timeZone') : [];
  } catch {
    return [];
  }
})();

/** What the AI can do, in the user's words — moved here with the workbench. */
const AI_CAPABILITIES = [
  { icon: FileText, titleKey: 'ai.capSummarize', hintKey: 'ai.capSummarizeHint' },
  { icon: ListChecks, titleKey: 'ai.capLabels', hintKey: 'ai.capLabelsHint' },
  { icon: Sparkles, titleKey: 'ai.capActions', hintKey: 'ai.capActionsHint' },
];

export default function Settings() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const { user, setUser, clear } = useAuth();
  const navigate = useNavigate();
  const me = useQuery({ queryKey: ['me'], queryFn: () => get<User>('/users/me') });
  const profiles = useQuery({ queryKey: ['profiles'], queryFn: () => get<PlanningProfile[]>('/calendar/planning-profiles') });
  // Consent gates the workbench: the same switch AiSettingsCard writes, read
  // here so the panel above reflects it without prop drilling.
  const aiSettings = useQuery({ queryKey: ['ai-settings'], queryFn: () => get<{ enabled: boolean }>('/ai/settings') });
  const aiEnabled = aiSettings.data?.enabled === true;
  const [form, setForm] = useState({ display_name: '', timezone: 'Asia/Tehran' });

  useEffect(() => {
    if (me.data) setForm({ display_name: me.data.display_name ?? '', timezone: me.data.timezone });
  }, [me.data?.id]);

  const save = useMutation({
    mutationFn: () => patch<User>('/users/me', form),
    onSuccess: (updated) => {
      setUser(updated);
      void queryClient.invalidateQueries({ queryKey: ['me'] });
      notify(t('settings.savedToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const activate = useMutation({
    mutationFn: (id: string) => patch<PlanningProfile>(`/calendar/planning-profiles/${id}`, { is_active: true }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['profiles'] });
      notify(t('settings.activatedToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const createWorkingHours = useMutation({
    mutationFn: () =>
      post<PlanningProfile>('/calendar/planning-profiles', {
        name: t('settings.workingHoursName'),
        is_active: true,
        rules: [
          {
            rule_type: 'WORKING_HOURS',
            rule_value: { timezone: form.timezone || 'Asia/Tehran', days: WORKING_DAYS, daily_max_minutes: 480 },
          },
        ],
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['profiles'] });
      void queryClient.invalidateQueries({ queryKey: ['disruptions'] });
      notify(t('settings.createdToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  // One working-hours rule is enough: the button used to stay visible after the
  // first click, so every extra click deactivated the previous profile and left
  // another dead one behind.
  const hasWorkingHours = (profiles.data ?? []).some((profile) =>
    (profile.rules ?? []).some((rule) => rule.rule_type === 'WORKING_HOURS'),
  );

  // P2.5 — the method is a choice the user makes, not a row the engine ignores.
  // It lives on the active profile, and the PATCH replaces the whole list.
  const activeProfile = (profiles.data ?? []).find((profile) => profile.is_active) ?? null;
  const currentMethod = (activeProfile?.methods ?? []).find((entry) => entry.is_enabled)?.method_type as
    | PlanningMethodType
    | undefined;
  const [method, setMethod] = useState<PlanningMethodType>('TIME_BLOCKING');
  const [methodConfig, setMethodConfig] = useState({ max_items: 3, focus_minutes: 25, break_minutes: 5 });

  useEffect(() => {
    if (currentMethod) setMethod(currentMethod);
  }, [activeProfile?.id, currentMethod]);

  const saveMethod = useMutation({
    mutationFn: () =>
      patch<PlanningProfile>(`/calendar/planning-profiles/${activeProfile?.id}`, {
        methods: [
          {
            type: method,
            is_enabled: true,
            configuration:
              method === 'MIT'
                ? { max_items: methodConfig.max_items }
                : method === 'POMODORO'
                  ? { focus_minutes: methodConfig.focus_minutes, break_minutes: methodConfig.break_minutes }
                  : {},
          },
        ],
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['profiles'] });
      void queryClient.invalidateQueries({ queryKey: ['disruptions'] });
      notify(t('settings.methodSaved'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  // Tell the server, then leave. `signOut` clears local state even if the request
  // fails, so the navigation cannot strand a signed-in shell.
  const logout = async () => {
    await signOut();
    navigate('/login');
  };

  return (
    <div>
      <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="mb-3 section-title">{t('settings.profile')}</h2>
          {me.isLoading ? (
            <LoadingBlock />
          ) : me.isError ? (
            <ErrorState message={errorMessage(me.error)} onRetry={() => void me.refetch()} />
          ) : (
            <div className="space-y-3">
              <Field label={t('settings.email')}>
                <input className="input" value={me.data?.email ?? user?.email ?? ''} disabled dir="ltr" />
              </Field>
              <Field label={t('settings.displayName')}>
                <input className="input" value={form.display_name} onChange={(event) => setForm({ ...form, display_name: event.target.value })} />
              </Field>
              <Field label={t('settings.timezone')}>
                {/* Free text let a typo ("Asia/babol") reach the database and
                    break every local-date calculation. A datalist keeps the
                    value discoverable while still allowing an exact IANA zone. */}
                <input
                  className="input"
                  list="timezones"
                  value={form.timezone}
                  onChange={(event) => setForm({ ...form, timezone: event.target.value })}
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                />
                <datalist id="timezones">
                  {TIMEZONES.map((zone) => (
                    <option key={zone} value={zone} />
                  ))}
                </datalist>
              </Field>
              <div className="flex items-center gap-2">
                <button className="btn-primary" onClick={() => save.mutate()} disabled={save.isPending} type="button">
                  {t('settings.save')}
                </button>
                <button className="btn-ghost" onClick={logout} type="button">
                  <LogOut size={15} /> {t('settings.logout')}
                </button>
              </div>
            </div>
          )}
        </section>

        <section className="card p-5">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="section-title">{t('settings.planningProfiles')}</h2>
            <div className="flex-1" />
            {hasWorkingHours ? (
              <span className="text-[11px] text-ink-500">{t('settings.workingHoursSet')}</span>
            ) : (
              <button
                className="btn-soft px-3 py-1 text-xs"
                onClick={() => createWorkingHours.mutate()}
                disabled={createWorkingHours.isPending}
                type="button"
                data-testid="create-working-hours"
              >
                {t('settings.createWorkingHours')}
              </button>
            )}
          </div>
          {profiles.isLoading ? (
            <LoadingBlock />
          ) : profiles.isError ? (
            <ErrorState message={errorMessage(profiles.error)} onRetry={() => void profiles.refetch()} />
          ) : (
            <>
            {(profiles.data ?? []).length === 0 && (
              <p className="mb-2 text-xs text-ink-500">{t('settings.noProfiles')}</p>
            )}
            <ul className="space-y-2">
              {(profiles.data ?? []).map((profile) => (
                <li key={profile.id} className="rounded-xl border border-ink-100 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium">{profile.name}</p>
                    {profile.is_active ? (
                      <Badge tone="green">{t('settings.active')}</Badge>
                    ) : (
                      <button className="btn-ghost px-2 py-1 text-xs" onClick={() => activate.mutate(profile.id)} type="button">
                        {t('settings.activate')}
                      </button>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {(profile.methods ?? [])
                      .filter((method) => method.is_enabled)
                      .map((method) => (
                        <Badge key={method.method_type} tone="brand">
                          {t(`method.type.${method.method_type}`, { defaultValue: method.method_type })}
                        </Badge>
                      ))}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {(profile.autonomy_policies ?? []).map((policy) => (
                      <Badge
                        key={policy.change_type}
                        tone={policy.autonomy_level === 'AUTO' ? 'green' : policy.autonomy_level === 'FORBIDDEN' ? 'red' : 'amber'}
                      >
                        {t(`settings.autonomyChanges.${policy.change_type}`, { defaultValue: policy.change_type })}:{' '}
                        {t(`settings.autonomyLevels.${policy.autonomy_level}`, { defaultValue: policy.autonomy_level })}
                      </Badge>
                    ))}
                  </div>
                </li>
              ))}
            </ul>

            {activeProfile && (
              <div className="mt-3 rounded-xl border border-ink-100 p-3" data-testid="method-picker">
                <p className="mb-1 text-xs font-medium text-ink-700">{t('settings.methodTitle')}</p>
                <p className="mb-2 text-[11px] leading-5 text-ink-500">{t('settings.methodHint')}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    className="input w-auto min-w-0 flex-1"
                    value={method}
                    onChange={(event) => setMethod(event.target.value as PlanningMethodType)}
                    data-testid="method-select"
                  >
                    {METHOD_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {t(`method.type.${type}`)}
                      </option>
                    ))}
                  </select>
                  <button
                    className="btn-soft px-3 py-1 text-xs"
                    onClick={() => saveMethod.mutate()}
                    disabled={saveMethod.isPending}
                    type="button"
                    data-testid="save-method"
                  >
                    {t('settings.saveMethod')}
                  </button>
                </div>
                <p className="mt-2 text-[11px] leading-5 text-ink-500">{t(`method.hint.${method}`)}</p>
                {method === 'MIT' && (
                  <label className="mt-2 flex items-center gap-2 text-[11px] text-ink-600">
                    {t('method.maxItems')}
                    <input
                      className="input w-16"
                      type="number"
                      min={1}
                      max={10}
                      value={methodConfig.max_items}
                      onChange={(event) => setMethodConfig({ ...methodConfig, max_items: Number(event.target.value) })}
                      dir="ltr"
                    />
                  </label>
                )}
                {method === 'POMODORO' && (
                  <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-ink-600">
                    <label className="flex items-center gap-2">
                      {t('method.focus')}
                      <input
                        className="input w-16"
                        type="number"
                        min={5}
                        max={120}
                        value={methodConfig.focus_minutes}
                        onChange={(event) => setMethodConfig({ ...methodConfig, focus_minutes: Number(event.target.value) })}
                        dir="ltr"
                      />
                    </label>
                    <label className="flex items-center gap-2">
                      {t('method.break')}
                      <input
                        className="input w-16"
                        type="number"
                        min={0}
                        max={60}
                        value={methodConfig.break_minutes}
                        onChange={(event) => setMethodConfig({ ...methodConfig, break_minutes: Number(event.target.value) })}
                        dir="ltr"
                      />
                    </label>
                  </div>
                )}
              </div>
            )}
            </>
          )}
        </section>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <AppearanceSettings />
        <LanguageSettings />
      </div>

      {/* The location card is taller than the two above it (search + saved list),
          so it gets its own row instead of leaving a hole under the appearance
          card. */}
      <div className="mt-4">
        <LocationSettings />
      </div>

      {/* Outbound integration: the endpoints that receive our events. */}
      <WebhooksSettings />

      {/* Inbound integration: the apps the user lets act on their behalf. */}
      <OAuthClientsSettings />

      {/* AI: consent, workbench and the trail — the standalone AI page folded in
          here, because its controls *are* settings (consent, modules, proactive)
          and its answers float with the assistant on every page. One home for the
          switch, one honest copy of every privacy surface. */}
      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <section className="min-w-0 space-y-4">
          <AiWorkbench enabled={aiEnabled} />

          <div className="card p-5">
            <h2 className="section-title mb-3">{t('ai.whatItDoes')}</h2>
            <ul className="space-y-3">
              {AI_CAPABILITIES.map(({ icon: Icon, titleKey, hintKey }) => (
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

      <section className="card mt-4 p-5">
        <h2 className="mb-2 section-title">{t('settings.apiConnection')}</h2>
        <p className="text-xs text-ink-500">
          {t('settings.baseUrl')} <code dir="ltr" className="rounded bg-ink-50 px-1 py-0.5">{API_BASE}</code>
        </p>
        <p className="mt-1 text-[11px] text-ink-400">{t('settings.apiHint')}</p>
      </section>
    </div>
  );
}