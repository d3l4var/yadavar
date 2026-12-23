import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus, Save, Trash2, X } from 'lucide-react';
import clsx from 'clsx';
import { del, errorMessage, get, patch, post } from '../lib/api';
import { Badge, ErrorState, Field, LoadingBlock, Modal, useToast } from './ui';
import type { PlanningMethodType, PlanningProfile } from '../lib/types';

/**
 * Planning profiles — the rules that make «برنامه‌ریزی» behave the way its owner wants.
 *
 * A profile is two editable lists and a name:
 *   * methods  — how work is laid out (MIT، بلوک زمانی، انرژی‌محور، انعطاف‌پذیر، پومودورو، آیزنهاور);
 *   * autonomy — for each kind of change, what the engine may do on its own
 *                (خودکار / پیشنهاد / با تأیید تو / ممنوع).
 *
 * Every profile can be created, selected, renamed, activated and saved here; the
 * lists replace the stored ones on the server (a list means «this is my set»).
 */

const METHOD_TYPES: PlanningMethodType[] = ['MIT', 'TIME_BLOCKING', 'ENERGY_BASED', 'FLEXIBLE', 'POMODORO', 'EISENHOWER'];

export const CHANGE_TYPES = [
  'FLOATING_MOVE',
  'TIME_ADJUST',
  'TASK_SPLIT',
  'FIXED_CHANGE',
  'FIXED_RESCHEDULE',
  'DELETE',
  'PROTECTED_CHANGE',
] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];

const LEVELS = ['AUTO', 'SUGGEST', 'USER_APPROVAL', 'FORBIDDEN'] as const;
export type AutonomyLevel = (typeof LEVELS)[number];

/** Same defaults the server writes for a brand-new account. */
export const DEFAULT_LEVELS: Record<ChangeType, AutonomyLevel> = {
  FLOATING_MOVE: 'AUTO',
  TIME_ADJUST: 'AUTO',
  TASK_SPLIT: 'SUGGEST',
  FIXED_CHANGE: 'USER_APPROVAL',
  FIXED_RESCHEDULE: 'USER_APPROVAL',
  DELETE: 'USER_APPROVAL',
  PROTECTED_CHANGE: 'FORBIDDEN',
};

const WORKING_DAYS = Object.fromEntries(
  ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((day) => [day, [{ start: '09:00', end: '17:00' }]]),
);

const levelTone = (level: string): 'green' | 'amber' | 'red' | 'brand' =>
  level === 'AUTO' ? 'green' : level === 'FORBIDDEN' ? 'red' : level === 'SUGGEST' ? 'brand' : 'amber';

export default function PlanningProfilesCard({ timezone }: { timezone: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const profiles = useQuery({ queryKey: ['profiles'], queryFn: () => get<PlanningProfile[]>('/calendar/planning-profiles') });
  const list = useMemo(() => profiles.data ?? [], [profiles.data]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = list.find((profile) => profile.id === selectedId) ?? null;

  // Seed the selection when profiles arrive or the selected one disappears.
  useEffect(() => {
    if (!list.length) {
      if (selectedId) setSelectedId(null);
      return;
    }
    if (!selectedId || !list.some((profile) => profile.id === selectedId)) {
      setSelectedId((list.find((profile) => profile.is_active) ?? list[0]).id);
    }
  }, [list, selectedId]);

  const [name, setName] = useState('');
  const [method, setMethod] = useState<PlanningMethodType>('TIME_BLOCKING');
  const [methodConfig, setMethodConfig] = useState({ max_items: 3, focus_minutes: 25, break_minutes: 5 });
  const [autonomy, setAutonomy] = useState<Record<ChangeType, AutonomyLevel>>(DEFAULT_LEVELS);

  useEffect(() => {
    if (!selected) return;
    setName(selected.name);
    const enabled = (selected.methods ?? []).find((entry) => entry.is_enabled);
    setMethod((enabled?.method_type as PlanningMethodType) ?? 'TIME_BLOCKING');
    const config = (enabled?.configuration ?? {}) as { max_items?: number; focus_minutes?: number; break_minutes?: number };
    setMethodConfig({
      max_items: config.max_items ?? 3,
      focus_minutes: config.focus_minutes ?? 25,
      break_minutes: config.break_minutes ?? 5,
    });
    const stored = new Map((selected.autonomy_policies ?? []).map((policy) => [policy.change_type, policy.autonomy_level]));
    setAutonomy(
      Object.fromEntries(
        CHANGE_TYPES.map((type) => [type, (stored.get(type) as AutonomyLevel | undefined) ?? DEFAULT_LEVELS[type]]),
      ) as Record<ChangeType, AutonomyLevel>,
    );
  }, [selected?.id]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['profiles'] });
    void queryClient.invalidateQueries({ queryKey: ['disruptions'] });
  };

  const activate = useMutation({
    mutationFn: (id: string) => patch<PlanningProfile>(`/calendar/planning-profiles/${id}`, { is_active: true }),
    onSuccess: () => {
      invalidate();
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
            rule_value: { timezone: timezone || 'Asia/Tehran', days: WORKING_DAYS, daily_max_minutes: 480 },
          },
        ],
      }),
    onSuccess: () => {
      invalidate();
      notify(t('settings.createdToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const saveName = useMutation({
    mutationFn: () => patch<PlanningProfile>(`/calendar/planning-profiles/${selectedId}`, { name: name.trim() }),
    onSuccess: () => {
      invalidate();
      notify(t('settings.profiles.saved'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const saveMethod = useMutation({
    mutationFn: () =>
      patch<PlanningProfile>(`/calendar/planning-profiles/${selectedId}`, {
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
      invalidate();
      notify(t('settings.methodSaved'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const saveAutonomy = useMutation({
    mutationFn: () =>
      patch<PlanningProfile>(`/calendar/planning-profiles/${selectedId}`, {
        autonomy_policies: CHANGE_TYPES.map((type) => ({ change_type: type, autonomy_level: autonomy[type] })),
      }),
    onSuccess: () => {
      invalidate();
      notify(t('settings.profiles.autonomySaved'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  // A new profile starts from the same defaults the server gives a fresh account.
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<{ name: string; method: PlanningMethodType; autonomy: Record<ChangeType, AutonomyLevel> }>({
    name: '',
    method: 'MIT',
    autonomy: DEFAULT_LEVELS,
  });
  const openCreate = () => {
    setDraft({ name: '', method: 'MIT', autonomy: DEFAULT_LEVELS });
    setCreating(true);
  };
  const createProfile = useMutation({
    mutationFn: () =>
      post<PlanningProfile>('/calendar/planning-profiles', {
        name: draft.name.trim(),
        methods: [{ type: draft.method, is_enabled: true, configuration: {} }],
        autonomy_policies: CHANGE_TYPES.map((type) => ({ change_type: type, autonomy_level: draft.autonomy[type] })),
      }),
    // Await the refetch before selecting the new profile: selecting earlier lets
    // the "not in the list" effect snap back to the active profile.
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ['profiles'] });
      void queryClient.invalidateQueries({ queryKey: ['disruptions'] });
      setCreating(false);
      setSelectedId(created.id);
      notify(t('settings.profiles.created'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  // Deleting is only offered for a non-active profile: the engine always needs an
  // active one, and the server refuses otherwise.
  const [deleteOpen, setDeleteOpen] = useState(false);
  const removeProfile = useMutation({
    mutationFn: () => del(`/calendar/planning-profiles/${selectedId}`),
    onSuccess: () => {
      invalidate();
      setDeleteOpen(false);
      setSelectedId(null);
      notify(t('settings.profiles.deleted'), 'info');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const hasWorkingHours = list.some((profile) => (profile.rules ?? []).some((rule) => rule.rule_type === 'WORKING_HOURS'));

  return (
    <section className="card p-5" data-testid="planning-profiles">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="section-title">{t('settings.planningProfiles')}</h2>
        <div className="flex-1" />
        {hasWorkingHours ? (
          <span className="text-[11px] text-ink-500">{t('settings.workingHoursSet')}</span>
        ) : (
          <button
            className="btn-ghost px-3 py-1 text-xs"
            onClick={() => createWorkingHours.mutate()}
            disabled={createWorkingHours.isPending}
            type="button"
            data-testid="create-working-hours"
          >
            {t('settings.createWorkingHours')}
          </button>
        )}
        <button className="btn-soft px-3 py-1 text-xs" onClick={openCreate} type="button" data-testid="create-profile">
          <Plus size={13} /> {t('settings.profiles.create')}
        </button>
      </div>
      <p className="mb-3 text-[11px] leading-5 text-ink-500">{t('settings.profiles.activeHint')}</p>

      {profiles.isLoading ? (
        <LoadingBlock />
      ) : profiles.isError ? (
        <ErrorState message={errorMessage(profiles.error)} onRetry={() => void profiles.refetch()} />
      ) : (
        <>
          {creating && (
            <div className="mb-3 rounded-xl border border-primary-100 bg-primary-50/50 p-3" data-testid="new-profile-form">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-xs font-semibold text-primary-800">{t('settings.profiles.create')}</p>
                <button className="text-ink-400 hover:text-ink-600" onClick={() => setCreating(false)} type="button" aria-label={t('common.cancel')}>
                  <X size={14} />
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <Field label={t('settings.profiles.name')}>
                  <input
                    className="input"
                    data-testid="new-profile-name"
                    placeholder={t('settings.profiles.namePlaceholder')}
                    value={draft.name}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  />
                </Field>
                <Field label={t('settings.methodTitle')}>
                  <select
                    className="input"
                    data-testid="new-profile-method"
                    value={draft.method}
                    onChange={(event) => setDraft({ ...draft, method: event.target.value as PlanningMethodType })}
                  >
                    {METHOD_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {t(`method.type.${type}`)}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                {CHANGE_TYPES.map((type) => (
                  <label key={type} className="flex items-center justify-between gap-2 rounded-lg bg-white px-2 py-1 text-[11px] text-ink-600">
                    <span>{t(`settings.autonomyChanges.${type}`)}</span>
                    <select
                      className="input w-auto px-1 py-0.5 text-[11px]"
                      data-testid={`new-autonomy-${type}`}
                      value={draft.autonomy[type]}
                      onChange={(event) =>
                        setDraft({ ...draft, autonomy: { ...draft.autonomy, [type]: event.target.value as AutonomyLevel } })
                      }
                    >
                      {LEVELS.map((level) => (
                        <option key={level} value={level}>
                          {t(`settings.autonomyLevels.${level}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <div className="mt-3 flex justify-end gap-2">
                <button className="btn-ghost px-3 py-1 text-xs" onClick={() => setCreating(false)} type="button">
                  {t('common.cancel')}
                </button>
                <button
                  className="btn-primary px-3 py-1 text-xs"
                  data-testid="new-profile-submit"
                  disabled={!draft.name.trim() || createProfile.isPending}
                  onClick={() => createProfile.mutate()}
                  type="button"
                >
                  {t('settings.profiles.create')}
                </button>
              </div>
            </div>
          )}

          {list.length === 0 && <p className="mb-2 text-xs text-ink-500">{t('settings.noProfiles')}</p>}

          <ul className="space-y-2">
            {list.map((profile) => {
              const isSelected = profile.id === selectedId;
              const activeMethod = (profile.methods ?? []).find((entry) => entry.is_enabled);
              return (
                <li
                  key={profile.id}
                  className={clsx(
                    'flex items-start gap-2 rounded-xl border p-3 transition',
                    isSelected ? 'border-primary-300 bg-primary-50/50 dark:bg-primary-500/10' : 'border-ink-100 hover:border-ink-200',
                  )}
                >
                  {/* The row is selectable; activate is a sibling button, not a control
                      nested inside another button (invalid and double-firing). */}
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-start"
                    data-testid={`profile-select-${profile.id}`}
                    aria-pressed={isSelected}
                    onClick={() => setSelectedId(profile.id)}
                  >
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-medium">{profile.name}</p>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {activeMethod ? (
                        <Badge tone="brand">{t(`method.type.${activeMethod.method_type}`, { defaultValue: activeMethod.method_type })}</Badge>
                      ) : (
                        <span className="text-[10px] text-ink-400">{t('settings.profiles.noMethod')}</span>
                      )}
                      {(profile.rules ?? []).length > 0 && (
                        <Badge tone="ink">{t('settings.profiles.ruleCount', { count: (profile.rules ?? []).length })}</Badge>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {(profile.autonomy_policies ?? []).slice(0, 7).map((policy) => (
                        <Badge key={policy.change_type} tone={levelTone(policy.autonomy_level)}>
                          {t(`settings.autonomyChanges.${policy.change_type}`, { defaultValue: policy.change_type })}:{' '}
                          {t(`settings.autonomyLevels.${policy.autonomy_level}`, { defaultValue: policy.autonomy_level })}
                        </Badge>
                      ))}
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    {profile.is_active ? (
                      <Badge tone="green">{t('settings.active')}</Badge>
                    ) : (
                      <button
                        type="button"
                        className="btn-ghost px-2 py-1 text-xs"
                        data-testid={`activate-profile-${profile.id}`}
                        disabled={activate.isPending}
                        onClick={() => activate.mutate(profile.id)}
                      >
                        {t('settings.activate')}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          {selected && (
            <div className="mt-4 space-y-4 rounded-xl border border-ink-100 p-3" data-testid="profile-editor">
              <div className="flex flex-wrap items-end gap-2">
                <Field label={t('settings.profiles.name')}>
                  <input
                    className="input"
                    data-testid="profile-name-input"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </Field>
                <button
                  className="btn-soft px-3 py-1 text-xs"
                  data-testid="save-profile"
                  disabled={!name.trim() || saveName.isPending}
                  onClick={() => saveName.mutate()}
                  type="button"
                >
                  <Save size={13} /> {t('settings.profiles.save')}
                </button>
                {!selected.is_active && (
                  <button
                    className="btn-ghost ms-auto px-3 py-1 text-xs text-red-600 hover:bg-red-50"
                    data-testid="delete-profile"
                    onClick={() => setDeleteOpen(true)}
                    type="button"
                  >
                    <Trash2 size={13} /> {t('settings.profiles.delete')}
                  </button>
                )}
              </div>

              <div className="rounded-xl border border-ink-100 p-3" data-testid="method-picker">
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

              <div className="rounded-xl border border-ink-100 p-3" data-testid="autonomy-matrix">
                <p className="mb-1 text-xs font-medium text-ink-700">{t('settings.profiles.autonomyTitle')}</p>
                <p className="mb-2 text-[11px] leading-5 text-ink-500">{t('settings.profiles.autonomyHint')}</p>
                <div className="space-y-1.5">
                  {CHANGE_TYPES.map((type) => (
                    <div key={type} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-ink-50 px-2 py-1.5 text-[11px] text-ink-700">
                      <span className="min-w-0 flex-1">{t(`settings.autonomyChanges.${type}`)}</span>
                      <select
                        className="input w-auto px-2 py-1 text-[11px]"
                        data-testid={`autonomy-select-${type}`}
                        aria-label={t('settings.profiles.levelAria', { change: t(`settings.autonomyChanges.${type}`) })}
                        value={autonomy[type]}
                        onChange={(event) => setAutonomy({ ...autonomy, [type]: event.target.value as AutonomyLevel })}
                      >
                        {LEVELS.map((level) => (
                          <option key={level} value={level}>
                            {t(`settings.autonomyLevels.${level}`)}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex justify-end">
                  <button
                    className="btn-primary px-3 py-1 text-xs"
                    data-testid="save-autonomy"
                    disabled={saveAutonomy.isPending}
                    onClick={() => saveAutonomy.mutate()}
                    type="button"
                  >
                    <Save size={13} /> {t('settings.profiles.saveAutonomy')}
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={t('settings.profiles.deleteTitle')}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setDeleteOpen(false)} type="button">
              {t('common.cancel')}
            </button>
            <button
              className="btn-danger"
              data-testid="profile-delete-confirm"
              disabled={removeProfile.isPending}
              onClick={() => removeProfile.mutate()}
              type="button"
            >
              {t('settings.profiles.delete')}
            </button>
          </>
        }
      >
        <p className="text-xs leading-6 text-ink-600">
          {t('settings.profiles.deleteBody', { name: selected?.name ?? '' })}
        </p>
      </Modal>
    </section>
  );
}
