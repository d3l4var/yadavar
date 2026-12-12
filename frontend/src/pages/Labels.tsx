import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus, Tag, X } from 'lucide-react';
import { del, errorMessage, get, post, qs } from '../lib/api';
import {
  Badge,
  EmptyState,
  ErrorState,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  useToast,
} from '../components/ui';
import { FAMILY_COLORS, FAMILY_KEYS, entityTypeLabel, familyLabel } from '../lib/format';
import { LABEL_PRESET_COLORS, labelColorProblem, reservedNeutral } from '../lib/palette';
import type {
  CalendarEntry,
  Event,
  Label,
  LabeledEntityType,
  LabelEntities,
  LabelFamily,
  Note,
  Task,
} from '../lib/types';

interface EntityOption {
  id: string;
  label: string;
}

export default function Labels() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState<{ name: string; family: LabelFamily; color: string }>({
    name: '',
    family: 'SUBJECT',
    color: FAMILY_COLORS.SUBJECT,
  });
  // The five neutral colours belong to unlabelled items; a label may not take one.
  const colorProblem = labelColorProblem(form.color);

  const [selected, setSelected] = useState<Label | null>(null);
  const [assignType, setAssignType] = useState<LabeledEntityType>('TASK');
  const [assignId, setAssignId] = useState('');

  const labels = useQuery({ queryKey: ['labels'], queryFn: () => get<Label[]>('/labels') });
  const entities = useQuery({
    queryKey: ['label-entities', selected?.id],
    queryFn: () => get<LabelEntities>(`/labels/${selected?.id}/entities`),
    enabled: !!selected,
  });
  const tasks = useQuery({
    queryKey: ['label-picker-tasks'],
    queryFn: () => get<Task[]>('/tasks?limit=100'),
    enabled: !!selected && assignType === 'TASK',
  });
  const notes = useQuery({
    queryKey: ['label-picker-notes'],
    queryFn: () => get<Note[]>('/notes?limit=100'),
    enabled: !!selected && assignType === 'NOTE',
  });
  const events = useQuery({
    queryKey: ['label-picker-events'],
    queryFn: () => get<Event[]>('/events?limit=100'),
    enabled: !!selected && assignType === 'EVENT',
  });
  const entries = useQuery({
    queryKey: ['label-picker-entries'],
    queryFn: () => get<CalendarEntry[]>('/calendar/entries?limit=100'),
    enabled: !!selected && assignType === 'CALENDAR_ENTRY',
  });

  const create = useMutation({
    mutationFn: () => post<Label>('/labels', form),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['labels'] });
      setCreateOpen(false);
      setForm({ name: '', family: 'SUBJECT', color: FAMILY_COLORS.SUBJECT });
      notify(t('labels.createdToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const assign = useMutation({
    mutationFn: () => post(`/labels/${selected?.id}/assign`, { entity_type: assignType, entity_id: assignId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['label-entities', selected?.id] });
      setAssignId('');
      notify(t('labels.assignedToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const unassign = useMutation({
    mutationFn: ({ entityType, entityId }: { entityType: LabeledEntityType; entityId: string }) =>
      del(`/labels/${selected?.id}/assign${qs({ entity_type: entityType, entity_id: entityId })}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['label-entities', selected?.id] });
      notify(t('labels.unassignedToast'), 'info');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const grouped = useMemo(() => {
    const map = new Map<string, Label[]>();
    for (const label of labels.data ?? []) {
      const list = map.get(label.family) ?? [];
      list.push(label);
      map.set(label.family, list);
    }
    return Array.from(map.entries());
  }, [labels.data]);

  const pickerOptions: EntityOption[] = useMemo(() => {
    if (assignType === 'TASK') return (tasks.data ?? []).map((item) => ({ id: item.id, label: item.title }));
    if (assignType === 'NOTE')
      return (notes.data ?? []).map((item) => ({ id: item.id, label: item.title || item.content.slice(0, 60) }));
    if (assignType === 'EVENT') return (events.data ?? []).map((item) => ({ id: item.id, label: item.title }));
    if (assignType === 'CALENDAR_ENTRY')
      return (entries.data ?? []).map((item) => ({ id: item.id, label: item.title }));
    return [];
  }, [assignType, tasks.data, notes.data, events.data, entries.data]);

  const pickerLoading =
    (assignType === 'TASK' && tasks.isLoading) ||
    (assignType === 'NOTE' && notes.isLoading) ||
    (assignType === 'EVENT' && events.isLoading) ||
    (assignType === 'CALENDAR_ENTRY' && entries.isLoading);

  const entityGroups: { key: LabeledEntityType; items: EntityOption[] }[] = [
    { key: 'NOTE', items: (entities.data?.entities.notes ?? []).map((item) => ({ id: item.id, label: item.title || item.content.slice(0, 60) })) },
    { key: 'TASK', items: (entities.data?.entities.tasks ?? []).map((item) => ({ id: item.id, label: item.title })) },
    { key: 'EVENT', items: (entities.data?.entities.events ?? []).map((item) => ({ id: item.id, label: item.title })) },
    {
      key: 'CALENDAR_ENTRY',
      items: (entities.data?.entities.calendar_entries ?? []).map((item) => ({ id: item.id, label: item.title })),
    },
  ];

  return (
    <div>
      <PageHeader
        title={t('labels.title')}
        subtitle={t('labels.subtitle')}
        actions={
          <button className="btn-primary" onClick={() => setCreateOpen(true)} type="button">
            <Plus size={16} /> {t('labels.newLabel')}
          </button>
        }
      />

      {labels.isLoading ? (
        <LoadingBlock />
      ) : labels.isError ? (
        <ErrorState message={errorMessage(labels.error)} onRetry={() => void labels.refetch()} />
      ) : grouped.length ? (
        <div className="space-y-5">
          {grouped.map(([family, list]) => (
            <section key={family}>
              <h2 className="mb-2 text-xs font-semibold text-ink-500">{familyLabel(family) || family}</h2>
              <div className="flex flex-wrap gap-2">
                {list.map((label) => (
                  <button
                    key={label.id}
                    onClick={() => {
                      setSelected(label);
                      setAssignId('');
                    }}
                    className="card flex items-center gap-2 px-3 py-2 text-sm hover:shadow-md"
                    type="button"
                  >
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: label.color ?? FAMILY_COLORS[label.family] }} />
                    {label.name}
                    {label.workflow_enabled && <Badge tone="violet">{t('common.workflow')}</Badge>}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <EmptyState title={t('labels.noLabels')} hint={t('labels.noLabelsHint')} />
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t('labels.newLabelTitle')}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setCreateOpen(false)} type="button">
              {t('common.cancel')}
            </button>
            <button
              className="btn-primary"
              onClick={() => create.mutate()}
              disabled={!form.name.trim() || !!colorProblem || create.isPending}
              type="button"
            >
              {t('common.submit')}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label={t('labels.name')}>
            <input className="input" data-autofocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('labels.family')}>
              <select
                className="input"
                value={form.family}
                onChange={(event) => {
                  const family = event.target.value as LabelFamily;
                  // A family's default colour is only a starting point; if it
                  // happens to be one of the reserved neutrals, start from a
                  // tinted preset instead so the form is valid immediately.
                  const preset = reservedNeutral(FAMILY_COLORS[family]) ? LABEL_PRESET_COLORS[0] : FAMILY_COLORS[family];
                  setForm({ ...form, family, color: preset });
                }}
              >
                {FAMILY_KEYS.map((value) => (
                  <option key={value} value={value}>
                    {familyLabel(value)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('labels.color')} hint={t('labels.colorHint')}>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  className="input h-10 w-16 p-1"
                  value={form.color}
                  onChange={(event) => setForm({ ...form, color: event.target.value })}
                  aria-label={t('labels.color')}
                  data-testid="label-color"
                />
                <div className="flex gap-1">
                  {LABEL_PRESET_COLORS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setForm({ ...form, color: preset })}
                      aria-label={preset}
                      aria-pressed={form.color.toLowerCase() === preset.toLowerCase()}
                      className="h-6 w-6 rounded-full border border-ink-200 dark:border-white/25"
                      style={{ backgroundColor: preset }}
                    />
                  ))}
                </div>
              </div>
            </Field>
          </div>
          {colorProblem && (
            <p className="text-xs text-red-600" role="alert" data-testid="label-color-error">
              {t('labels.reservedColor')}
            </p>
          )}
        </div>
      </Modal>

      <Modal open={!!selected} onClose={() => setSelected(null)} title={t('labels.labelTitle', { name: selected?.name ?? '' })} wide>
        <div className="space-y-4">
          <div className="rounded-xl border border-ink-100 p-3">
            <h3 className="mb-2 text-xs font-semibold text-ink-600">{t('labels.addEntity')}</h3>
            <div className="flex flex-wrap items-end gap-2">
              <Field label={t('common.type')}>
                <select
                  className="input w-40"
                  value={assignType}
                  onChange={(event) => {
                    setAssignType(event.target.value as LabeledEntityType);
                    setAssignId('');
                  }}
                >
                  {(['TASK', 'NOTE', 'EVENT', 'CALENDAR_ENTRY'] as LabeledEntityType[]).map((type) => (
                    <option key={type} value={type}>
                      {entityTypeLabel(type)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('labels.entity')}>
                <select className="input min-w-[220px]" value={assignId} onChange={(event) => setAssignId(event.target.value)}>
                  <option value="">{pickerLoading ? t('common.loading') : t('labels.selectEntity')}</option>
                  {pickerOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </Field>
              <button className="btn-primary" onClick={() => assign.mutate()} disabled={!assignId || assign.isPending} type="button">
                {t('common.add')}
              </button>
            </div>
          </div>

          {entities.isLoading ? (
            <LoadingBlock />
          ) : entities.isError ? (
            <ErrorState message={errorMessage(entities.error)} onRetry={() => void entities.refetch()} />
          ) : (
            <div className="space-y-3">
              {entityGroups.map((group) => (
                <section key={group.key}>
                  <h3 className="mb-1 flex items-center gap-1 text-xs font-semibold text-ink-500">
                    <Tag size={13} /> {entityTypeLabel(group.key)} ({group.items.length})
                  </h3>
                  {group.items.length ? (
                    <ul className="space-y-1 text-sm">
                      {group.items.map((item) => (
                        <li key={item.id} className="flex items-center justify-between rounded-lg bg-ink-50 px-2 py-1.5">
                          <span className="truncate">{item.label}</span>
                          <button
                            className="text-red-500 hover:text-red-700"
                            onClick={() => unassign.mutate({ entityType: group.key, entityId: item.id })}
                            aria-label={t('labels.deleteFromLabelAria', { name: item.label })}
                            type="button"
                          >
                            <X size={14} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[11px] text-ink-400">{t('common.empty')}</p>
                  )}
                </section>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}