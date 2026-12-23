import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CalendarClock, LogOut, Palette, Plug, Sparkles, User as UserIcon } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { API_BASE, errorMessage, get, patch, signOut } from '../lib/api';
import { ErrorState, Field, LoadingBlock, PageHeader, useToast } from '../components/ui';
import AppearanceSettings from '../components/AppearanceSettings';
import LanguageSettings from '../components/LanguageSettings';
import LocationSettings from '../components/LocationSettings';
import WebhooksSettings from '../components/WebhooksSettings';
import OAuthClientsSettings from '../components/OAuthClientsSettings';
import AiSettingsCard from '../components/AiSettingsCard';
import { RankingWeightsCard } from '../components/RankingWeightsCard';
import { KnowledgeTransparencyCard } from '../components/KnowledgeTransparencyCard';
import PlanningProfilesCard from '../components/PlanningProfilesCard';
import { useAuth } from '../store/auth';
import type { User } from '../lib/types';

const TIMEZONES: string[] = (() => {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  try {
    return supported ? supported('timeZone') : [];
  } catch {
    return [];
  }
})();

/**
 * Settings, grouped by what the user came to change.
 *
 * One page with every card stacked was a wall: the timezone sat next to the
 * autonomy policy of a planning profile and the webhook secret. The page is now
 * five tabs — account, planning, assistant, appearance, integrations — and
 * `?tab=` keeps a tab linkable (deep links from the recovery card and the tests).
 */
const TABS = [
  { id: 'account', icon: UserIcon, labelKey: 'settings.tabs.account' },
  { id: 'planning', icon: CalendarClock, labelKey: 'settings.tabs.planning' },
  { id: 'assistant', icon: Sparkles, labelKey: 'settings.tabs.assistant' },
  { id: 'appearance', icon: Palette, labelKey: 'settings.tabs.appearance' },
  { id: 'integrations', icon: Plug, labelKey: 'settings.tabs.integrations' },
] as const;
type TabId = (typeof TABS)[number]['id'];
const TAB_IDS = TABS.map((tab) => tab.id) as readonly string[];

export default function Settings() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('tab');
  const tab: TabId = requested && TAB_IDS.includes(requested) ? (requested as TabId) : 'account';
  const setTab = (next: TabId) => {
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current);
        if (next === 'account') params.delete('tab');
        else params.set('tab', next);
        return params;
      },
      { replace: true },
    );
  };

  const me = useQuery({ queryKey: ['me'], queryFn: () => get<User>('/users/me') });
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

  // Tell the server, then leave. `signOut` clears local state even if the request
  // fails, so the navigation cannot strand a signed-in shell.
  const logout = async () => {
    await signOut();
    navigate('/login');
  };

  return (
    <div>
      <PageHeader title={t('settings.title')} subtitle={t('settings.subtitle')} />

      <div
        role="tablist"
        aria-label={t('settings.title')}
        className="mb-4 flex flex-wrap gap-1 rounded-2xl border border-ink-100 bg-white p-1 dark:bg-white/5"
        data-testid="settings-tabs"
      >
        {TABS.map(({ id, icon: Icon, labelKey }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`settings-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`settings-panel-${id}`}
            data-testid={`settings-tab-${id}`}
            className={clsx(
              'flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition',
              tab === id ? 'bg-primary-600 text-white shadow-sm' : 'text-ink-600 hover:bg-ink-50 dark:hover:bg-white/10',
            )}
            onClick={() => setTab(id)}
          >
            <Icon size={15} aria-hidden /> {t(labelKey)}
          </button>
        ))}
      </div>

      {tab === 'account' && (
        <div role="tabpanel" id="settings-panel-account" aria-labelledby="settings-tab-account" data-testid="settings-panel-account">
          <section className="card max-w-2xl p-5">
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
        </div>
      )}

      {tab === 'planning' && (
        <div
          role="tabpanel"
          id="settings-panel-planning"
          aria-labelledby="settings-tab-planning"
          data-testid="settings-panel-planning"
          className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]"
        >
          <PlanningProfilesCard timezone={form.timezone} />
          <RankingWeightsCard />
        </div>
      )}

      {tab === 'assistant' && (
        <div
          role="tabpanel"
          id="settings-panel-assistant"
          aria-labelledby="settings-tab-assistant"
          data-testid="settings-panel-assistant"
          className="grid items-start gap-4 lg:grid-cols-2"
        >
          <AiSettingsCard />
          <KnowledgeTransparencyCard />
        </div>
      )}

      {tab === 'appearance' && (
        <div
          role="tabpanel"
          id="settings-panel-appearance"
          aria-labelledby="settings-tab-appearance"
          data-testid="settings-panel-appearance"
          className="space-y-4"
        >
          <div className="grid gap-4 lg:grid-cols-2">
            <AppearanceSettings />
            <LanguageSettings />
          </div>
          <LocationSettings />
        </div>
      )}

      {tab === 'integrations' && (
        <div
          role="tabpanel"
          id="settings-panel-integrations"
          aria-labelledby="settings-tab-integrations"
          data-testid="settings-panel-integrations"
          className="space-y-4"
        >
          <WebhooksSettings />
          <OAuthClientsSettings />
          <section className="card p-5">
            <h2 className="mb-2 section-title">{t('settings.apiConnection')}</h2>
            <p className="text-xs text-ink-500">
              {t('settings.baseUrl')}{' '}
              <code dir="ltr" className="rounded bg-ink-50 px-1 py-0.5">
                {API_BASE}
              </code>
            </p>
            <p className="mt-1 text-[11px] text-ink-400">{t('settings.apiHint')}</p>
          </section>
        </div>
      )}
    </div>
  );
}
