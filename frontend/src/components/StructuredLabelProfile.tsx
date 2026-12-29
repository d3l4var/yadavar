import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { errorMessage, get, put } from '../lib/api';
import { Field, useToast } from '../components/ui';

type TemplateKey = 'learning' | 'healthcare' | 'exercise' | 'food';
type Template = { key: TemplateKey; name: string; family: string; color: string; description: string; schema_version: number };
type Profile = { label_id: string; template_key: TemplateKey; schema_version: number; preferences: Record<string, unknown> };
type Props = { labelId: string; templateKey?: string };

const definitions: Record<TemplateKey, { fields: Array<{ key: string; kind: 'text' | 'list' | 'choice' | 'multi'; options?: string[] }> }> = {
  learning: { fields: [{ key: 'education_level', kind: 'text' }, { key: 'field', kind: 'text' }, { key: 'languages', kind: 'list' }, { key: 'interests', kind: 'list' }, { key: 'study_formats', kind: 'choice', options: ['reading', 'video', 'audio', 'practice', 'group'] }] },
  healthcare: { fields: [{ key: 'appointment_reminder_style', kind: 'choice', options: ['gentle', 'standard', 'advance'] }, { key: 'preferred_contact_method', kind: 'choice', options: ['phone', 'message', 'email'] }] },
  exercise: { fields: [{ key: 'preferred_activities', kind: 'list' }, { key: 'experience_level', kind: 'choice', options: ['beginner', 'intermediate', 'advanced'] }, { key: 'equipment', kind: 'list' }, { key: 'training_formats', kind: 'choice', options: ['solo', 'coach', 'group', 'class', 'outdoor'] }] },
  food: { fields: [{ key: 'cuisines', kind: 'list' }, { key: 'flavor_preferences', kind: 'list' }, { key: 'cooking_skill', kind: 'choice', options: ['beginner', 'intermediate', 'advanced'] }, { key: 'kitchen_equipment', kind: 'list' }, { key: 'budget_band', kind: 'choice', options: ['low', 'medium', 'high'] }] },
};

export function StructuredLabelCatalog() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { notify } = useToast();
  const templates = useQuery({ queryKey: ['label-templates'], queryFn: () => get<Template[]>('/labels/templates') });
  const create = useMutation({
    mutationFn: (key: TemplateKey) => import('../lib/api').then(({ post }) => post<{ label: { id: string } }>('/labels/templates/' + key + '/instantiate')),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ['labels'] }); notify(t('labels.profileCreated'), 'success'); },
    onError: (error) => notify(errorMessage(error), 'error'),
  });
  return <section className="card mb-4 p-4" aria-labelledby="structured-label-templates">
    <h2 id="structured-label-templates" className="mb-1 text-sm font-semibold text-ink-800">{t('labels.templatesTitle')}</h2>
    <p className="mb-3 text-xs text-ink-500">{t('labels.templatesHint')}</p>
    {templates.isLoading ? <p className="text-xs text-ink-500">{t('common.loading')}</p> : templates.isError ? <p role="alert" className="text-xs text-red-600">{errorMessage(templates.error)}</p> : <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      {(templates.data ?? []).map((item) => <button key={item.key} type="button" disabled={create.isPending} onClick={() => create.mutate(item.key)} className="rounded-xl border border-ink-100 p-3 text-start transition hover:border-primary-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500">
        <span className="mb-2 block h-1 w-10 rounded-full" style={{ backgroundColor: item.color }} />
        <span className="block text-sm font-semibold text-ink-800">{item.name}</span>
        <span className="mt-1 block text-xs leading-5 text-ink-500">{item.description}</span>
      </button>)}
    </div>}
  </section>;
}

export default function StructuredLabelProfile({ labelId, templateKey }: Props) {
  const { t } = useTranslation();
  const { notify } = useToast();
  const client = useQueryClient();
  const validKey = templateKey && Object.prototype.hasOwnProperty.call(definitions, templateKey) ? templateKey as TemplateKey : null;
  const profile = useQuery({ queryKey: ['label-profile', labelId], queryFn: () => get<Profile>(`/labels/${labelId}/profile`), enabled: !!validKey });
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [listInput, setListInput] = useState<Record<string, string>>({});
  const values = useMemo(() => ({ ...(profile.data?.preferences ?? {}), ...draft }), [profile.data, draft]);
  const save = useMutation({
    mutationFn: () => put<Profile>(`/labels/${labelId}/profile`, draft),
    onSuccess: (next) => { setDraft({}); client.setQueryData(['label-profile', labelId], next); notify(t('labels.profileSaved'), 'success'); },
    onError: (error) => notify(errorMessage(error), 'error'),
  });
  if (!validKey) return null;
  if (profile.isLoading) return <p className="text-xs text-ink-500">{t('common.loading')}</p>;
  if (profile.isError) return <p className="text-xs text-red-600" role="alert">{errorMessage(profile.error)}</p>;
  if (profile.data?.template_key !== validKey || profile.data?.schema_version !== 1) return <p className="text-xs text-red-600" role="alert">{t('labels.profileUnsupported')}</p>;
  const fields = definitions[validKey].fields;
  const labelFor = (key: string) => t(`labels.profileFields.${key}`);
  const optionsFor = (key: string, value: string) => t(`labels.profileOptions.${key}.${value}`);
  return <section className="rounded-xl border border-ink-100 p-3" data-testid="structured-label-profile">
    <details className="group">
      <summary className="cursor-pointer list-none text-sm font-semibold text-ink-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500">{t('labels.profileTitle')} <span className="ms-2 text-xs font-normal text-ink-500">{t('labels.profileHint')}</span></summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {fields.map((field) => <Field key={field.key} label={labelFor(field.key)} hint={field.kind === 'list' ? t('labels.listHint') : field.kind === 'multi' ? t('labels.multiHint') : undefined}>
          {field.kind === 'list' ? <div>
            <div className="flex gap-2">
              <input className="input min-w-0 flex-1" value={listInput[field.key] ?? ''} aria-label={labelFor(field.key)} onChange={(e) => setListInput((old) => ({ ...old, [field.key]: e.target.value }))} onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); const value = (listInput[field.key] ?? '').trim(); const current = Array.isArray(values[field.key]) ? values[field.key] as string[] : []; if (value && !current.includes(value)) setDraft((old) => ({ ...old, [field.key]: [...current, value] })); setListInput((old) => ({ ...old, [field.key]: '' })); }
              }} />
              <button type="button" className="btn-secondary shrink-0" onClick={() => { const value = (listInput[field.key] ?? '').trim(); const current = Array.isArray(values[field.key]) ? values[field.key] as string[] : []; if (value && !current.includes(value)) setDraft((old) => ({ ...old, [field.key]: [...current, value] })); setListInput((old) => ({ ...old, [field.key]: '' })); }}>{t('labels.addValue')}</button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(Array.isArray(values[field.key]) ? values[field.key] as string[] : []).map((value) => <span key={value} className="inline-flex items-center gap-1 rounded-full bg-ink-50 px-2 py-1 text-xs text-ink-700">{value}<button type="button" className="rounded-full text-ink-500 hover:text-red-600" aria-label={t('labels.removeValueAria', { value })} onClick={() => setDraft((old) => ({ ...old, [field.key]: (Array.isArray(values[field.key]) ? values[field.key] as string[] : []).filter((item) => item !== value) }))}>×</button></span>)}
            </div>
          </div> : field.kind === 'multi' ? <div className="flex flex-wrap gap-2">
            {(field.options ?? []).map((option) => { const selected = Array.isArray(values[field.key]) ? values[field.key] as string[] : []; return <label key={option} className="flex items-center gap-1.5 rounded-lg border border-ink-100 px-2 py-1.5 text-xs"><input type="checkbox" checked={selected.includes(option)} onChange={(e) => setDraft((old) => ({ ...old, [field.key]: e.target.checked ? [...selected, option] : selected.filter((item) => item !== option) }))} />{optionsFor(field.key, option)}</label>; })}
          </div> : field.kind === 'choice' ? <select className="input" value={String(values[field.key] ?? '')} onChange={(e) => setDraft((old) => ({ ...old, [field.key]: e.target.value || undefined }))}><option value="">{t('common.optional')}</option>{(field.options ?? []).map((option) => <option key={option} value={option}>{optionsFor(field.key, option)}</option>)}</select> : <input className="input" value={String(values[field.key] ?? '')} onChange={(e) => setDraft((old) => ({ ...old, [field.key]: e.target.value.trim() ? e.target.value : undefined }))} />}
        </Field>)}
      </div>
      <div className="mt-3 flex justify-end"><button type="button" className="btn-primary" disabled={save.isPending || Object.keys(draft).length === 0} onClick={() => save.mutate()}>{save.isPending ? t('common.loading') : t('common.saveChanges')}</button></div>
    </details>
  </section>;
}
