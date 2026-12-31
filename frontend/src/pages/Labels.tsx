import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Pencil, Plus, Search, Tag, Trash2, X } from 'lucide-react';
import clsx from 'clsx';
import { del, errorMessage, get, patch, post, qs } from '../lib/api';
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
import StructuredLabelProfile, { StructuredLabelCatalog } from '../components/StructuredLabelProfile';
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

type LabelForm = { name: string; family: LabelFamily; color: string; description: string };

const familyColor = (family: string): string =>
  FAMILY_COLORS[family as LabelFamily] ?? FAMILY_COLORS.CUSTOM;

const familyOrder = (family: string): number => {
  const index = FAMILY_KEYS.indexOf(family as LabelFamily);
  return index === -1 ? FAMILY_KEYS.length : index;
};

/**
 * Labels board.
 *
 * The old page was a flat pile of chips; a label's category, colour and use were
 * each one glance away. The board is now grouped by family in cards (colour
 * stripe = the family's colour, count = labels in it), every label row carries
 * its own swatch, usage count and description, the toolbar searches and filters
 * by family, and a label can be edited or deleted from the row — or previewed
 * while you build it.
 */
export default function Labels() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const emptyForm = (family: LabelFamily = 'SUBJECT'): LabelForm => {
    const preset = reservedNeutral(FAMILY_COLORS[family]) ? LABEL_PRESET_COLORS[0] : FAMILY_COLORS[family];
    return { name: '', family, color: preset, description: '' };
  };

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Label | null>(null);
  const [form, setFormState] = useState<LabelForm>(() => emptyForm());
  // Submit reads the form through this ref. A click can land before React commits
  // the state update from the last keystroke; the mutation then closed over the
  // previous form and saved the old value (the CI label-edit test failed under
  // load with the old description still in the PATCH body).
  const formRef = useRef<LabelForm>(form);
  const setForm = (next: LabelForm) => {
    formRef.current = next;
    setFormState(next);
  };
  const [deleting, setDeleting] = useState<Label | null>(null);
  const [query, setQuery] = useState('');
  const [familyFilter, setFamilyFilter] = useState<LabelFamily | 'ALL'>('ALL');
  // The five neutral colours belong to unlabelled items; a label may not take one.
  const colorProblem = labelColorProblem(form.color);

  const [selected, setSelected] = useState<Label | null>(null);
  const [assignType, setAssignType] = useState<LabeledEntityType>('TASK');
  const [assignId, setAssignId] = useState('');

  const labels = useQuery({ queryKey: ['labels'], queryFn: () => get<Label[]>('/labels') });
  const all = useMemo(() => labels.data ?? [], [labels.data]);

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

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm(familyFilter === 'ALL' ? 'SUBJECT' : familyFilter));
    setFormOpen(true);
  };

  const openEdit = (label: Label) => {
    setEditing(label);
    setForm({
      name: label.name,
      family: label.family,
      color: label.color ?? emptyForm(label.family).color,
      description: label.description ?? '',
    });
    setFormOpen(true);
  };

  const save = useMutation({
    mutationFn: () => {
      const current = formRef.current;
      const payload = {
        name: current.name.trim(),
        family: current.family,
        color: current.color,
        // Editing sends null when emptied; creating sends undefined (nothing to clear).
        description: current.description.trim() ? current.description : editing ? null : undefined,
      };
      return editing ? patch<Label>(`/labels/${editing.id}`, payload) : post<Label>('/labels', payload);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['labels'] });
      setFormOpen(false);
      notify(t(editing ? 'labels.updatedToast' : 'labels.createdToast'), 'success');
      setEditing(null);
      setForm(emptyForm());
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => del(`/labels/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['labels'] });
      if (selected && deleting && selected.id === deleting.id) setSelected(null);
      setDeleting(null);
      notify(t('labels.deletedToast'), 'info');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const assign = useMutation({
    mutationFn: () => post(`/labels/${selected?.id}/assign`, { entity_type: assignType, entity_id: assignId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['label-entities', selected?.id] });
      void queryClient.invalidateQueries({ queryKey: ['labels'] });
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
      void queryClient.invalidateQueries({ queryKey: ['labels'] });
      notify(t('labels.unassignedToast'), 'info');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const stats = useMemo(() => {
    const inUse = all.filter((label) => (label.usage_count ?? 0) > 0).length;
    const links = all.reduce((sum, label) => sum + (label.usage_count ?? 0), 0);
    const families = new Set(all.map((label) => label.family)).size;
    return { total: all.length, inUse, links, families };
  }, [all]);

  const familyCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const label of all) map.set(label.family, (map.get(label.family) ?? 0) + 1);
    return map;
  }, [all]);

  const grouped = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = all.filter((label) => {
      if (familyFilter !== 'ALL' && label.family !== familyFilter) return false;
      if (!needle) return true;
      return (
        label.name.toLowerCase().includes(needle) || (label.description ?? '').toLowerCase().includes(needle)
      );
    });
    const map = new Map<string, Label[]>();
    for (const label of filtered) {
      const list = map.get(label.family) ?? [];
      list.push(label);
      map.set(label.family, list);
    }
    return Array.from(map.entries())
      .sort((a, b) => familyOrder(a[0]) - familyOrder(b[0]))
      .map(([family, list]) => [family, [...list].sort((a, b) => a.name.localeCompare(b.name, 'fa'))] as [string, Label[]]);
  }, [all, query, familyFilter]);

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

  const previewColor = colorProblem ? FAMILY_COLORS.SUBJECT : form.color;

  return (
    <div>
      <PageHeader
        title={t('labels.title')}
        subtitle={t('labels.subtitle')}
        actions={
          <button className="btn-primary" onClick={openCreate} type="button">
            <Plus size={16} /> {t('labels.newLabel')}
          </button>
        }
      />

      <StructuredLabelCatalog />

      {labels.isLoading ? (
        <LoadingBlock />
      ) : labels.isError ? (
        <ErrorState message={errorMessage(labels.error)} onRetry={() => void labels.refetch()} />
      ) : all.length === 0 ? (
        <EmptyState title={t('labels.noLabels')} hint={t('labels.noLabelsHint')} />
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="label-stats">
            {[
              { key: 'total', label: t('labels.statTotal'), value: stats.total },
              { key: 'inUse', label: t('labels.statInUse'), value: stats.inUse },
              { key: 'links', label: t('labels.statLinks'), value: stats.links },
              { key: 'families', label: t('labels.statFamilies'), value: stats.families },
            ].map(({ key, label, value }) => (
              <div key={key} className="card px-4 py-3" data-testid={`label-stat-${key}`}>
                <p className="text-[10px] text-ink-500">{label}</p>
                <p className="mt-0.5 text-xl font-semibold text-ink-800">{value.toLocaleString('fa-IR')}</p>
              </div>
            ))}
          </div>

          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search
                size={14}
                className="pointer-events-none absolute top-1/2 start-3 -translate-y-1/2 text-ink-400"
                aria-hidden
              />
              <input
                className="input ps-8"
                data-testid="label-search"
                placeholder={t('labels.searchPlaceholder')}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label={t('labels.searchPlaceholder')}
              />
            </div>
            <div className="flex flex-wrap gap-1" role="group" aria-label={t('labels.family')}>
              <button
                type="button"
                className={clsx(
                  'rounded-full px-3 py-1 text-[11px] transition',
                  familyFilter === 'ALL' ? 'bg-primary-600 text-white' : 'bg-ink-50 text-ink-600 hover:bg-ink-100',
                )}
                data-testid="family-filter-ALL"
                aria-pressed={familyFilter === 'ALL'}
                onClick={() => setFamilyFilter('ALL')}
              >
                {t('labels.filterAll')}
              </button>
              {FAMILY_KEYS.filter((family) => (familyCounts.get(family) ?? 0) > 0).map((family) => (
                <button
                  key={family}
                  type="button"
                  className={clsx(
                    'flex items-center gap-1 rounded-full px-3 py-1 text-[11px] transition',
                    familyFilter === family
                      ? 'font-medium text-ink-800'
                      : 'bg-ink-50 text-ink-600 hover:bg-ink-100',
                  )}
                  // Active chip = a tint of the family colour with theme ink on it:
                  // white on the brighter family colours falls below AA.
                  style={
                    familyFilter === family
                      ? { backgroundColor: `${familyColor(family)}26`, boxShadow: `inset 0 0 0 1px ${familyColor(family)}99` }
                      : undefined
                  }
                  data-testid={`family-filter-${family}`}
                  aria-pressed={familyFilter === family}
                  onClick={() => setFamilyFilter(family)}
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: familyColor(family) }} />
                  {familyLabel(family)} ({familyCounts.get(family) ?? 0})
                </button>
              ))}
            </div>
          </div>

          {grouped.length === 0 ? (
            <EmptyState title={t('labels.noMatch')} hint={t('labels.noMatchHint')} />
          ) : (
            <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="label-board">
              {grouped.map(([family, list]) => {
                const accent = familyColor(family);
                return (
                  <section
                    key={family}
                    className="card overflow-hidden"
                    data-testid={`label-family-${family}`}
                    aria-label={familyLabel(family)}
                  >
                    <header
                      className="flex items-center gap-2 px-4 py-3"
                      style={{ backgroundColor: `${accent}1a`, borderBottom: `1px solid ${accent}33` }}
                    >
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: accent }} />
                      <h2 className="text-xs font-semibold text-ink-800">{familyLabel(family) || family}</h2>
                      <span className="ms-auto rounded-full bg-white/70 px-2 py-0.5 text-[10px] text-ink-600 dark:bg-white/10 dark:text-ink-300">
                        {list.length.toLocaleString('fa-IR')}
                      </span>
                    </header>
                    <ul className="divide-y divide-ink-50">
                      {list.map((label) => {
                        const color = label.color ?? accent;
                        return (
                          <li key={label.id} className="group flex items-center gap-1 px-3 py-2">
                            <button
                              type="button"
                              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg text-start"
                              data-testid={`label-card-${label.id}`}
                              onClick={() => {
                                setSelected(label);
                                setAssignId('');
                              }}
                            >
                              <span
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
                                style={{ backgroundColor: `${color}1f`, color, border: `1px solid ${color}55` }}
                                aria-hidden
                              >
                                <Tag size={14} />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex flex-wrap items-center gap-1">
                                  <span className="truncate text-sm font-medium text-ink-800">{label.name}</span>
                                  {label.workflow_enabled && <Badge tone="violet">{t('common.workflow')}</Badge>}
                                </span>
                                <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-ink-500">
                                  <span data-testid={`label-usage-${label.id}`}>
                                    {t('labels.usageCount', { n: (label.usage_count ?? 0).toLocaleString('fa-IR') })}
                                  </span>
                                  {label.description && (
                                    <span className="max-w-[180px] truncate" title={label.description}>
                                      {label.description}
                                    </span>
                                  )}
                                </span>
                              </span>
                            </button>
                            <div className="flex items-center gap-0.5 opacity-70 transition group-hover:opacity-100 focus-within:opacity-100">
                              <button
                                type="button"
                                className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-50 hover:text-primary-600"
                                data-testid={`label-edit-${label.id}`}
                                aria-label={t('labels.editLabelAria', { name: label.name })}
                                onClick={() => openEdit(label)}
                              >
                                <Pencil size={14} />
                              </button>
                              <button
                                type="button"
                                className="rounded-lg p-1.5 text-ink-400 hover:bg-red-50 hover:text-red-600"
                                data-testid={`label-delete-${label.id}`}
                                aria-label={t('labels.deleteLabelAria', { name: label.name })}
                                onClick={() => setDeleting(label)}
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? t('labels.editLabelTitle') : t('labels.newLabelTitle')}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setFormOpen(false)} type="button">
              {t('common.cancel')}
            </button>
            <button
              className="btn-primary"
              onClick={() => save.mutate()}
              disabled={!form.name.trim() || !!colorProblem || save.isPending}
              type="button"
            >
              {t('common.submit')}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          {/* What the label will look like on the board, built as you type. */}
          <div className="rounded-xl border border-ink-100 p-3" data-testid="label-preview">
            <p className="mb-2 text-[10px] text-ink-400">{t('labels.preview')}</p>
            <div className="flex items-center gap-2.5">
              <span
                className="flex h-8 w-8 items-center justify-center rounded-xl"
                style={{ backgroundColor: `${previewColor}1f`, color: previewColor, border: `1px solid ${previewColor}55` }}
                aria-hidden
              >
                <Tag size={14} />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-ink-800">
                  {form.name.trim() || familyLabel(form.family)}
                </p>
                <p className="text-[10px] text-ink-500">
                  {familyLabel(form.family)}
                  {form.description.trim() ? ` · ${form.description.trim()}` : ''}
                </p>
              </div>
            </div>
          </div>
          <Field label={t('labels.name')}>
            <input
              className="input"
              data-autofocus
              data-testid="label-name"
              value={form.name}
              onChange={(event) => setForm({ ...formRef.current, name: event.target.value })}
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('labels.family')}>
              <select
                className="input"
                data-testid="label-family"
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
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="color"
                  className="input h-10 w-16 p-1"
                  value={form.color}
                  onChange={(event) => setForm({ ...form, color: event.target.value })}
                  aria-label={t('labels.color')}
                  data-testid="label-color"
                />
                <div className="flex flex-wrap gap-1.5">
                  {LABEL_PRESET_COLORS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setForm({ ...form, color: preset })}
                      aria-label={preset}
                      aria-pressed={form.color.toLowerCase() === preset.toLowerCase()}
                      className={clsx(
                        'h-7 w-7 rounded-full border transition',
                        form.color.toLowerCase() === preset.toLowerCase()
                          ? 'ring-2 ring-primary-400 ring-offset-1 border-transparent'
                          : 'border-ink-200 dark:border-white/25',
                      )}
                      style={{ backgroundColor: preset }}
                    />
                  ))}
                </div>
              </div>
            </Field>
          </div>
          <Field label={t('labels.description')}>
            <textarea
              className="input min-h-16"
              data-testid="label-description"
              placeholder={t('labels.descriptionPlaceholder')}
              value={form.description}
              // Reads the ref, not the render closure: two edits in one tick
              // (a clear then a keystroke) must not drop the first one.
              onChange={(event) => setForm({ ...formRef.current, description: event.target.value })}
            />
          </Field>
          {colorProblem && (
            <p className="text-xs text-red-600" role="alert" data-testid="label-color-error">
              {t('labels.reservedColor')}
            </p>
          )}
        </div>
      </Modal>

      <Modal
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={t('labels.deleteLabelTitle')}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setDeleting(null)} type="button">
              {t('common.cancel')}
            </button>
            <button
              className="btn-danger"
              data-testid="label-delete-confirm"
              disabled={remove.isPending}
              onClick={() => deleting && remove.mutate(deleting.id)}
              type="button"
            >
              {t('labels.confirmDelete')}
            </button>
          </>
        }
      >
        <p className="text-xs leading-6 text-ink-600">
          {t('labels.deleteLabelBody', { name: deleting?.name ?? '', n: (deleting?.usage_count ?? 0).toLocaleString('fa-IR') })}
        </p>
      </Modal>

      <Modal open={!!selected} onClose={() => setSelected(null)} title={t('labels.labelTitle', { name: selected?.name ?? '' })} wide>
        <div className="space-y-4">
          {selected && (
            <div className="flex items-start gap-3 rounded-xl border border-ink-100 p-3" data-testid="label-detail-header">
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{
                  backgroundColor: `${selected.color ?? FAMILY_COLORS[selected.family]}1f`,
                  color: selected.color ?? FAMILY_COLORS[selected.family],
                  border: `1px solid ${selected.color ?? FAMILY_COLORS[selected.family]}55`,
                }}
                aria-hidden
              >
                <Tag size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="brand">{familyLabel(selected.family)}</Badge>
                  {selected.workflow_enabled && <Badge tone="violet">{t('common.workflow')}</Badge>}
                  <span className="text-[11px] text-ink-500" data-testid="label-detail-usage">
                    {t('labels.usageCount', { n: (selected.usage_count ?? 0).toLocaleString('fa-IR') })}
                  </span>
                </div>
                {selected.description && <p className="mt-1 text-xs leading-5 text-ink-600">{selected.description}</p>}
              </div>
              <button
                type="button"
                className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-50 hover:text-primary-600"
                aria-label={t('labels.editLabelAria', { name: selected.name })}
                onClick={() => {
                  setSelected(null);
                  openEdit(selected);
                }}
              >
                <Pencil size={14} />
              </button>
            </div>
          )}
          {selected?.template_key && <StructuredLabelProfile key={selected.id} labelId={selected.id} templateKey={selected.template_key} />}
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
