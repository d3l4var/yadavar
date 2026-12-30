import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CalendarPlus, Check, Clock, ListChecks, MapPin, Pencil, Trash2, Users, X } from 'lucide-react';
import { del, errorMessage, get, patch, post } from '../lib/api';
import { Badge, Drawer, ErrorState, LoadingBlock, Modal, useToast } from './ui';
import EventFields, { type EventDraft } from './EventFields';
import { labelColor, solid } from '../lib/color';
import { UNLABELED_EVENT_COLOR } from '../lib/palette';
import { eventStatusLabel, fmtDate, fmtDateTime, fmtTime, toLocalInput } from '../lib/format';
import type { Event } from '../lib/types';

const PREP_SUGGESTIONS = ['CHECKLIST', 'MATERIALS', 'TRAVEL'];
const FOLLOWUP_SUGGESTIONS = ['THANK_YOU', 'SUMMARY', 'NEXT_STEP'];
const TEMPLATE_LABEL_KEY: Record<string, string> = {
  CHECKLIST: 'eventDetail.tplChecklist',
  MATERIALS: 'eventDetail.tplMaterials',
  TRAVEL: 'eventDetail.tplTravel',
  THANK_YOU: 'eventDetail.tplThankYou',
  SUMMARY: 'eventDetail.tplSummary',
  NEXT_STEP: 'eventDetail.tplNextStep',
};

/**
 * An event, read in place — the same drawer shape as a block.
 *
 * It also shows what the list cannot: attendees, and the preparation/follow-up
 * templates the event carries.
 */
export default function EventDetailPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attendeeName, setAttendeeName] = useState('');
  const [attendeeEmail, setAttendeeEmail] = useState('');
  const [prepName, setPrepName] = useState('');
  const [followupName, setFollowupName] = useState('');

  const event = useQuery({
    queryKey: ['event', id],
    queryFn: () => get<Event>(`/events/${id}`),
    enabled: !!id,
  });

  const openEdit = () => {
    const data = event.data;
    if (!data) return;
    setError(null);
    setDraft({
      title: data.title,
      event_type: data.event_type ?? 'MEETING',
      commitment_status: data.commitment_status ?? 'TENTATIVE',
      start_at: data.start_at ? toLocalInput(new Date(data.start_at)) : '',
      end_at: data.end_at ? toLocalInput(new Date(data.end_at)) : '',
      all_day: data.all_day ?? false,
      location: data.location ?? '',
      description: data.description ?? '',
      label_ids: (data.labels ?? []).map((label) => label.id),
    });
    setEditing(true);
  };

  const update = useMutation({
    mutationFn: () =>
      patch<Event>(`/events/${id}`, {
        title: draft?.title,
        event_type: draft?.event_type,
        commitment_status: draft?.commitment_status,
        // null clears both ends; the server rejects a half-cleared range (400).
        start_at: draft?.start_at ? new Date(draft.start_at).toISOString() : null,
        end_at: draft?.end_at ? new Date(draft.end_at).toISOString() : null,
        all_day: draft?.all_day ?? false,
        // null clears the field; an empty string used to be swallowed as undefined
        // and the old location/description stayed forever.
        location: draft?.location.trim() ? draft!.location.trim() : null,
        description: draft?.description.trim() ? draft!.description : null,
        label_ids: draft?.label_ids ?? [],
        // An explicit edit is allowed to move a confirmed event back to tentative.
        requires_confirmation: true,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      setEditing(false);
      notify(t('events.savedToast'), 'success');
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const remove = useMutation({
    mutationFn: () => del(`/events/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      notify(t('events.deletedToast'), 'info');
      onClose();
    },
    onError: (err) => notify(errorMessage(err), 'error'),
  });

  // Attendees live on the event (event_attendees). PATCH replaces the list, so
  // adding is "existing + new" and removing is "existing without one".
  const saveAttendees = useMutation({
    mutationFn: (next: Array<{ name: string; email?: string }>) => patch<Event>(`/events/${id}`, { attendees: next }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['event', id] });
      void queryClient.invalidateQueries({ queryKey: ['events'] });
      notify(t('eventDetail.attendeesSaved'), 'success');
    },
    onError: (err) => notify(errorMessage(err), 'error'),
  });

  // Preparation / follow-up templates are upserted by template_type; toggling one
  // off is the same endpoint with is_enabled: false.
  const saveTemplate = useMutation({
    mutationFn: (body: { kind: 'preparations' | 'followups'; template_type: string; is_enabled: boolean }) =>
      post(`/events/${id}/${body.kind}`, { template_type: body.template_type, is_enabled: body.is_enabled }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['event', id] });
      void queryClient.invalidateQueries({ queryKey: ['events'] });
    },
    onError: (err) => notify(errorMessage(err), 'error'),
  });

  // The board row offers this; the drawer did not, so an event opened from the
  // board (or after editing its time) had no path to the calendar from here.
  const addCalendar = useMutation({
    mutationFn: () => post<unknown>(`/events/${id}/add-to-calendar`, {}),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      notify(t('events.addedToCalendarToast'), 'success');
    },
    onError: (err) => notify(errorMessage(err), 'error'),
  });

  const confirm = useMutation({
    mutationFn: () => post<Event>(`/events/${id}/confirm`, {}),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      notify(t('events.confirmedToast'), 'success');
    },
    onError: (err) => notify(errorMessage(err), 'error'),
  });

  const cancel = useMutation({
    mutationFn: () => post<Event>(`/events/${id}/cancel`, {}),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      notify(t('events.canceledToast'), 'info');
    },
    onError: (err) => notify(errorMessage(err), 'error'),
  });

  const data = event.data;
  const colour = labelColor(data?.labels) ?? UNLABELED_EVENT_COLOR;
  const preparations = data?.event_preparations ?? [];
  const followups = data?.event_followups ?? [];
  const attendees = data?.event_attendees ?? [];
  const isCanceled = data?.status === 'CANCELED';
  const templateLabel = (type: string) => {
    const key = TEMPLATE_LABEL_KEY[type];
    return key ? t(key) : type;
  };
  const renderTemplateGroup = (
    kind: 'preparations' | 'followups',
    items: Array<{ id?: string; template_type: string; is_enabled: boolean }>,
    suggestions: string[],
    prefix: 'prep' | 'followup',
    value: string,
    setValue: (next: string) => void,
    titleKey: string,
  ) => {
    const enabled = items.filter((item) => item.is_enabled);
    const disabled = items.filter((item) => !item.is_enabled);
    const addCustom = () => {
      const name = value.trim().toUpperCase();
      if (!name) return;
      saveTemplate.mutate({ kind, template_type: name, is_enabled: true });
      setValue('');
    };
    return (
      <div className="space-y-1.5">
        <p className="text-[11px] font-medium text-ink-500">{t(titleKey)}</p>
        <div className="flex flex-wrap gap-1">
          {enabled.map((item) => (
            <span
              key={item.id ?? item.template_type}
              className="inline-flex items-center gap-1 rounded-full bg-primary-50 px-2 py-0.5 text-[11px] text-primary-700 dark:bg-primary-500/15 dark:text-primary-300"
              data-testid={`${prefix}-enabled-${item.template_type}`}
            >
              {templateLabel(item.template_type)}
              <button
                type="button"
                className="text-primary-500 hover:text-red-600"
                aria-label={t('eventDetail.templateRemoveAria', { name: templateLabel(item.template_type) })}
                disabled={saveTemplate.isPending}
                onClick={() => saveTemplate.mutate({ kind, template_type: item.template_type, is_enabled: false })}
                data-testid={`${prefix}-toggle-${item.template_type}`}
              >
                <X size={12} />
              </button>
            </span>
          ))}
          {disabled.map((item) => (
            <button
              key={item.id ?? item.template_type}
              type="button"
              className="rounded-full border border-dashed border-ink-200 px-2 py-0.5 text-[11px] text-ink-500 hover:border-primary-300"
              disabled={saveTemplate.isPending}
              onClick={() => saveTemplate.mutate({ kind, template_type: item.template_type, is_enabled: true })}
              data-testid={`${prefix}-toggle-${item.template_type}`}
            >
              + {templateLabel(item.template_type)}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {suggestions
            .filter((tpl) => !items.some((item) => item.template_type === tpl))
            .map((tpl) => (
              <button
                key={tpl}
                type="button"
                className="btn-soft px-2 py-0.5 text-[11px]"
                disabled={saveTemplate.isPending}
                onClick={() => saveTemplate.mutate({ kind, template_type: tpl, is_enabled: true })}
                data-testid={`${prefix}-suggest-${tpl}`}
              >
                + {templateLabel(tpl)}
              </button>
            ))}
          <input
            className="input h-8 w-36 py-0.5 text-[11px]"
            data-testid={`${prefix}-input`}
            placeholder={t('eventDetail.templateCustom')}
            aria-label={kind === 'preparations' ? t('eventDetail.prepCustomAria') : t('eventDetail.followupCustomAria')}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addCustom();
              }
            }}
          />
          <button
            type="button"
            className="btn-ghost px-2 py-0.5 text-[11px]"
            data-testid={`${prefix}-add`}
            disabled={!value.trim() || saveTemplate.isPending}
            onClick={addCustom}
          >
            {t('common.add')}
          </button>
        </div>
      </div>
    );
  };
  const emailTrimmed = attendeeEmail.trim();
  const emailValid = !emailTrimmed || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailTrimmed);
  const addAttendee = () => {
    const name = attendeeName.trim();
    if (!name || !emailValid) return;
    const next = attendees.map((a) => ({ name: a.name, email: a.email ?? undefined }));
    next.push({ name, email: emailTrimmed || undefined });
    saveAttendees.mutate(next);
    setAttendeeName('');
    setAttendeeEmail('');
  };
  const removeAttendee = (index: number) => {
    const next = attendees
      .filter((_, position) => position !== index)
      .map((a) => ({ name: a.name, email: a.email ?? undefined }));
    saveAttendees.mutate(next);
  };

  return (
    <Drawer open onClose={onClose} title={data?.title ?? t('events.editTitle')}>
      <div data-testid="event-detail" className="space-y-4">
        {event.isLoading ? (
          <LoadingBlock />
        ) : event.isError ? (
          <ErrorState message={errorMessage(event.error)} onRetry={() => void event.refetch()} />
        ) : data ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="ink">{t(`events.types.${data.event_type}`, { defaultValue: data.event_type })}</Badge>
              <Badge tone={data.commitment_status === 'CONFIRMED' ? 'green' : 'amber'}>
                {data.commitment_status === 'CONFIRMED' ? t('events.confirmed') : t('events.tentative')}
              </Badge>
              <Badge tone={isCanceled ? 'red' : 'brand'}>{eventStatusLabel(data.status) || data.status}</Badge>
            </div>

            <div className="flex flex-wrap gap-2">
              {!isCanceled && !data.calendar_entry_id && data.start_at && data.end_at && (
                <button
                  className="btn-soft"
                  onClick={() => addCalendar.mutate()}
                  disabled={addCalendar.isPending}
                  type="button"
                  data-testid="event-add-calendar"
                >
                  <CalendarPlus size={15} /> {t('events.calendarBtn')}
                </button>
              )}
              {!isCanceled && data.commitment_status !== 'CONFIRMED' && (
                <button className="btn-soft" onClick={() => confirm.mutate()} type="button" data-testid="event-confirm">
                  <Check size={15} /> {t('events.approve')}
                </button>
              )}
              {!isCanceled && (
                <button className="btn-ghost" onClick={() => cancel.mutate()} type="button" data-testid="event-cancel">
                  <X size={15} /> {t('events.cancelBtn')}
                </button>
              )}
              <button className="btn-soft" onClick={openEdit} type="button" data-testid="event-edit-page">
                <Pencil size={15} /> {t('entryDetail.edit')}
              </button>
              <button
                className="btn-danger"
                onClick={() => {
                  if (window.confirm(t('events.deleteConfirm'))) remove.mutate();
                }}
                disabled={remove.isPending}
                type="button"
                data-testid="event-delete"
              >
                <Trash2 size={15} /> {t('common.delete')}
              </button>
            </div>

            <dl className="grid gap-3 sm:grid-cols-2">
              <div>
                <dt className="text-[11px] font-medium text-ink-500">{t('entryDetail.time')}</dt>
                <dd className="mt-0.5 flex items-center gap-1.5 text-sm text-ink-800" dir="ltr">
                  <Clock size={14} className="text-ink-400" aria-hidden />
                  {data.all_day
                    ? `${data.start_at ? fmtDate(data.start_at) : '—'} · ${t('events.allDay')}`
                    : data.start_at
                      ? `${fmtDate(data.start_at)} · ${fmtTime(data.start_at)}`
                      : '—'}
                  {!data.all_day && data.end_at ? `–${fmtTime(data.end_at)}` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-ink-500">{t('entryDetail.location')}</dt>
                <dd className="mt-0.5 flex items-center gap-1.5 text-sm text-ink-800">
                  <MapPin size={14} className="text-ink-400" aria-hidden />
                  {data.location || '—'}
                </dd>
              </div>
            </dl>

            <div>
              <h3 className="text-[11px] font-medium text-ink-500">{t('entryDetail.description')}</h3>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-ink-700">{data.description || '—'}</p>
            </div>

            <div>
              <h3 className="text-[11px] font-medium text-ink-500">{t('entryDetail.labels')}</h3>
              <div className="mt-1 flex flex-wrap gap-1.5" data-testid="event-labels">
                {(data.labels ?? []).length ? (
                  data.labels.map((label) => (
                    <span
                      key={label.id}
                      className="inline-flex items-center gap-1 rounded-full border border-ink-200 px-2 py-0.5 text-[11px] text-ink-600 dark:border-white/20 dark:text-ink-600"
                    >
                      {label.color && (
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: solid(label.color) ?? undefined }}
                          aria-hidden
                        />
                      )}
                      {label.name}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-ink-400">{t('entryDetail.noLabels')}</span>
                )}
              </div>
            </div>

            <section
              className="rounded-xl border border-ink-100 p-3"
              style={{ borderInlineStartWidth: 3, borderInlineStartStyle: 'solid', borderInlineStartColor: solid(colour) ?? undefined }}
              data-testid="event-people"
            >
              <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink-600">
                <Users size={14} aria-hidden /> {t('eventDetail.attendees')}
                <span className="text-ink-400">({attendees.length})</span>
              </h3>
              {attendees.length ? (
                <ul className="space-y-1 text-sm text-ink-800">
                  {attendees.map((attendee, index) => (
                    <li key={attendee.id ?? `${attendee.name}-${index}`} className="flex items-center justify-between gap-2">
                      <span className="min-w-0 flex-1 truncate">
                        {attendee.name}
                        {attendee.email && <span className="ms-1 text-[10px] text-ink-400" dir="ltr">{attendee.email}</span>}
                      </span>
                      <button
                        type="button"
                        className="rounded-lg p-1 text-ink-400 hover:bg-red-50 hover:text-red-600"
                        aria-label={t('eventDetail.attendeeRemoveAria', { name: attendee.name })}
                        disabled={saveAttendees.isPending}
                        onClick={() => removeAttendee(index)}
                        data-testid={`attendee-remove-${index}`}
                      >
                        <X size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-ink-400">{t('eventDetail.noAttendees')}</p>
              )}

              <div className="mt-2 space-y-1.5 border-t border-ink-100 pt-2">
                <div className="flex flex-wrap items-end gap-2">
                  <label className="min-w-0 flex-1 text-[11px] text-ink-600">
                    {t('eventDetail.attendeeName')}
                    <input
                      className="input mt-1 py-1 text-xs"
                      data-testid="attendee-name"
                      value={attendeeName}
                      onChange={(event) => setAttendeeName(event.target.value)}
                    />
                  </label>
                  <label className="min-w-0 flex-1 text-[11px] text-ink-600">
                    {t('eventDetail.attendeeEmail')}
                    <input
                      className="input mt-1 py-1 text-xs"
                      dir="ltr"
                      data-testid="attendee-email"
                      value={attendeeEmail}
                      onChange={(event) => setAttendeeEmail(event.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn-soft px-3 py-1 text-xs"
                    data-testid="attendee-add"
                    disabled={!attendeeName.trim() || !emailValid || saveAttendees.isPending}
                    onClick={addAttendee}
                  >
                    <Users size={13} /> {t('eventDetail.attendeeAdd')}
                  </button>
                </div>
                {!emailValid && (
                  <p className="text-[11px] text-red-600" role="alert" data-testid="attendee-email-error">
                    {t('eventDetail.attendeeEmailInvalid')}
                  </p>
                )}
              </div>

            </section>

            <section className="rounded-xl border border-ink-100 p-3" data-testid="event-templates">
              <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink-600">
                <ListChecks size={14} aria-hidden /> {t('eventDetail.templates')}
              </h3>
              {renderTemplateGroup(
                'preparations',
                preparations,
                PREP_SUGGESTIONS,
                'prep',
                prepName,
                setPrepName,
                'eventDetail.preparations',
              )}
              <div className="my-2 h-px bg-ink-100" />
              {renderTemplateGroup(
                'followups',
                followups,
                FOLLOWUP_SUGGESTIONS,
                'followup',
                followupName,
                setFollowupName,
                'eventDetail.followups',
              )}
            </section>
          </>
        ) : null}
      </div>

      <Modal
        open={editing}
        onClose={() => setEditing(false)}
        title={t('events.editTitle')}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setEditing(false)} type="button">
              {t('common.cancel')}
            </button>
            <button
              className="btn-primary"
              onClick={() => update.mutate()}
              disabled={!draft?.title || update.isPending}
              type="button"
              data-testid="event-save"
            >
              {t('common.save')}
            </button>
          </>
        }
      >
        {draft && (
          <div className="space-y-3">
            <EventFields value={draft} autoFocus onChange={setDraft} />
            {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
          </div>
        )}
      </Modal>
    </Drawer>
  );
}
