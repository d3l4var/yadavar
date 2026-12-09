import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import {
  CalendarClock,
  FileText,
  Folder,
  FolderPlus,
  Lock,
  Paperclip,
  Plus,
  Search,
  Trash2,
  Wand2,
} from 'lucide-react';
import clsx from 'clsx';
import { apiUpload, del, errorMessage, get, patch, post, qs } from '../lib/api';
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
import { fmtDateTime, toDateInput, toLocalInput } from '../lib/format';
import type {
  Attachment,
  Calendar,
  Note,
  NoteFolder,
  NoteSearchHit,
  NoteTemplateType,
  PrivacyLevel,
} from '../lib/types';

const PRIVACY: Record<PrivacyLevel, string> = { PUBLIC: 'عمومی', STANDARD: 'استاندارد', PRIVATE: 'خصوصی' };
const TEMPLATES: Record<NoteTemplateType, string> = {
  TEXT: 'متنی',
  RESEARCH: 'پژوهشی',
  IDEA: 'ایده',
  MEETING: 'جلسه',
  JOURNAL: 'روزانه',
};

interface NoteDraft {
  title: string;
  content: string;
  privacy_level: PrivacyLevel;
  template_type: NoteTemplateType;
  folder_id: string;
}

export default function Notes() {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [folderId, setFolderId] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('note'));
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newNote, setNewNote] = useState({ title: '', content: '', privacy_level: 'PUBLIC' as PrivacyLevel });
  const [folderOpen, setFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [dailyDate, setDailyDate] = useState(toDateInput(new Date()));
  const [convertOpen, setConvertOpen] = useState(false);
  const [convertText, setConvertText] = useState('');
  const [convertTitle, setConvertTitle] = useState('');
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleForm, setScheduleForm] = useState({ task_title: '', calendar_id: '', start_at: '', end_at: '' });
  const fileRef = useRef<HTMLInputElement>(null);

  const notes = useQuery({
    queryKey: ['notes', folderId],
    queryFn: () => get<Note[]>(`/notes${qs({ limit: 100, folder_id: folderId })}`),
  });
  const folders = useQuery({ queryKey: ['note-folders'], queryFn: () => get<NoteFolder[]>('/notes/folders') });
  const calendars = useQuery({ queryKey: ['calendars'], queryFn: () => get<Calendar[]>('/calendar/calendars') });
  const hits = useQuery({
    queryKey: ['note-search', searchTerm],
    queryFn: () => get<NoteSearchHit[]>(`/notes/search${qs({ q: searchTerm })}`),
    enabled: searchTerm.length > 0,
  });
  const detail = useQuery({
    queryKey: ['note', selectedId],
    queryFn: () => get<Note>(`/notes/${selectedId}`),
    enabled: !!selectedId,
  });
  const attachments = useQuery({
    queryKey: ['attachments', selectedId],
    queryFn: () => get<Attachment[]>(`/notes/${selectedId}/attachments`),
    enabled: !!selectedId,
  });

  useEffect(() => {
    const noteId = searchParams.get('note');
    if (noteId) setSelectedId(noteId);
  }, [searchParams]);

  useEffect(() => {
    if (detail.data) {
      setDraft({
        title: detail.data.title ?? '',
        content: detail.data.content,
        privacy_level: detail.data.privacy_level,
        template_type: detail.data.template_type,
        folder_id: detail.data.folder_id ?? '',
      });
    }
  }, [detail.data?.id, detail.data?.updated_at]);

  const selectNote = (id: string) => {
    setSelectedId(id);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.set('note', id);
      return next;
    });
  };

  const invalidate = () => queryClient.invalidateQueries();

  const create = useMutation({
    mutationFn: () => post<Note>('/notes', { ...newNote, title: newNote.title || undefined }),
    onSuccess: (note) => {
      void invalidate();
      setCreateOpen(false);
      setNewNote({ title: '', content: '', privacy_level: 'PUBLIC' });
      selectNote(note.id);
      notify('یادداشت ذخیره شد.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const save = useMutation({
    mutationFn: () =>
      patch<Note>(`/notes/${selectedId}`, {
        title: draft?.title || undefined,
        content: draft?.content,
        privacy_level: draft?.privacy_level,
        template_type: draft?.template_type,
        folder_id: draft?.folder_id ? draft.folder_id : null,
      }),
    onSuccess: () => {
      void invalidate();
      notify('ذخیره شد.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => del(`/notes/${id}`),
    onSuccess: () => {
      void invalidate();
      setSelectedId(null);
      notify('یادداشت حذف شد.', 'info');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const createFolder = useMutation({
    mutationFn: () => post<NoteFolder>('/notes/folders', { name: folderName }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['note-folders'] });
      setFolderOpen(false);
      setFolderName('');
      notify('پوشه ساخته شد.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const daily = useMutation({
    mutationFn: () => get<Note>(`/notes/daily/${dailyDate}`),
    onSuccess: (note) => {
      void invalidate();
      selectNote(note.id);
      notify('یادداشت روزانه باز شد.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const convertToTask = useMutation({
    mutationFn: () =>
      post(`/notes/${selectedId}/convert-to-task`, {
        selected_text: convertText,
        title: convertTitle || undefined,
      }),
    onSuccess: () => {
      void invalidate();
      setConvertOpen(false);
      notify('وظیفه از یادداشت ساخته شد.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const convertAndSchedule = useMutation({
    mutationFn: () =>
      post(`/notes/${selectedId}/convert-and-schedule`, {
        task_title: scheduleForm.task_title,
        calendar_id: scheduleForm.calendar_id,
        start_at: new Date(scheduleForm.start_at).toISOString(),
        end_at: new Date(scheduleForm.end_at).toISOString(),
      }),
    onSuccess: () => {
      void invalidate();
      setScheduleOpen(false);
      notify('وظیفه ساخته و در تقویم زمان‌بندی شد.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return apiUpload<Attachment>(`/notes/${selectedId}/attachments`, form);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['attachments', selectedId] });
      notify('پیوست اضافه شد.', 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const removeAttachment = useMutation({
    mutationFn: (id: string) => del(`/attachments/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['attachments', selectedId] });
      notify('پیوست حذف شد.', 'info');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const openConvert = () => {
    if (!draft) return;
    const selection = window.getSelection()?.toString() ?? '';
    setConvertText(selection || draft.content.slice(0, 300));
    setConvertTitle(draft.title || draft.content.split('\n')[0]?.slice(0, 80) || '');
    setConvertOpen(true);
  };

  const openSchedule = () => {
    if (!draft) return;
    const start = new Date();
    start.setMinutes(0, 0, 0);
    start.setHours(start.getHours() + 1);
    setScheduleForm({
      task_title: draft.title || draft.content.split('\n')[0]?.slice(0, 80) || 'وظیفه از یادداشت',
      calendar_id: calendars.data?.[0]?.id ?? '',
      start_at: toLocalInput(start),
      end_at: toLocalInput(new Date(start.getTime() + 30 * 60 * 1000)),
    });
    setScheduleOpen(true);
  };

  const list = useMemo(() => notes.data ?? [], [notes.data]);
  const note = detail.data;

  return (
    <div>
      <PageHeader
        title="یادداشت‌ها"
        subtitle="حافظه بیرونی — هر فکری، بدون تصمیم دربارهٔ کاربردش"
        actions={
          <div className="flex flex-wrap gap-2">
            <button className="btn-soft" onClick={() => daily.mutate()} disabled={daily.isPending} type="button">
              <CalendarClock size={16} /> یادداشت روز
            </button>
            <button className="btn-primary" onClick={() => setCreateOpen(true)} type="button">
              <Plus size={16} /> یادداشت
            </button>
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search size={16} className="absolute right-3 top-2.5 text-ink-400" />
          <input
            className="input pr-9"
            placeholder="جست‌وجو در یادداشت‌ها…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') setSearchTerm(search.trim());
            }}
            aria-label="جست‌وجوی یادداشت"
          />
        </div>
        <button className="btn-soft" onClick={() => setSearchTerm(search.trim())} type="button">
          جست‌وجو
        </button>
        <label className="flex items-center gap-1 text-xs text-ink-500">
          روزانه:
          <input
            type="date"
            className="input w-36 py-1"
            value={dailyDate}
            onChange={(event) => setDailyDate(event.target.value)}
            aria-label="تاریخ یادداشت روزانه"
          />
        </label>
        {searchTerm && (
          <button
            className="btn-ghost text-xs"
            onClick={() => {
              setSearchTerm('');
              setSearch('');
            }}
            type="button"
          >
            پاک کردن جست‌وجو
          </button>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-[180px_280px_minmax(0,1fr)]">
        <aside className="card h-fit p-2">
          <div className="mb-1 flex items-center justify-between px-2 py-1">
            <span className="text-xs font-semibold text-ink-500">پوشه‌ها</span>
            <button className="btn-ghost p-1" onClick={() => setFolderOpen(true)} aria-label="پوشه جدید" type="button">
              <FolderPlus size={15} />
            </button>
          </div>
          <button
            className={clsx('w-full rounded-lg px-2 py-1.5 text-right text-sm', !folderId ? 'bg-primary-50 text-primary-700' : 'hover:bg-ink-50')}
            onClick={() => setFolderId('')}
            type="button"
          >
            همه یادداشت‌ها
          </button>
          {(folders.data ?? []).map((folder) => (
            <button
              key={folder.id}
              className={clsx(
                'flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-right text-sm',
                folderId === folder.id ? 'bg-primary-50 text-primary-700' : 'hover:bg-ink-50',
              )}
              onClick={() => setFolderId(folder.id)}
              type="button"
            >
              <Folder size={14} /> <span className="truncate">{folder.name}</span>
            </button>
          ))}
        </aside>

        <section className="space-y-2">
          {searchTerm ? (
            <>
              <p className="px-1 text-xs text-ink-500">نتایج «{searchTerm}»</p>
              {hits.isLoading ? (
                <LoadingBlock />
              ) : hits.isError ? (
                <ErrorState message={errorMessage(hits.error)} onRetry={() => void hits.refetch()} />
              ) : (hits.data ?? []).length ? (
                hits.data?.map((hit) => (
                  <button
                    key={hit.note_id}
                    onClick={() => selectNote(hit.note_id)}
                    className={clsx('card w-full p-3 text-right', selectedId === hit.note_id && 'ring-2 ring-primary-200')}
                    type="button"
                  >
                    <p className="truncate text-sm font-medium">{hit.title ?? 'بدون عنوان'}</p>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-5 text-ink-500">{hit.snippet}</p>
                  </button>
                ))
              ) : (
                <EmptyState title="نتیجه‌ای یافت نشد" hint="عبارت دیگری را امتحان کن." />
              )}
            </>
          ) : notes.isLoading ? (
            <LoadingBlock />
          ) : notes.isError ? (
            <ErrorState message={errorMessage(notes.error)} onRetry={() => void notes.refetch()} />
          ) : list.length ? (
            list.map((item) => (
              <button
                key={item.id}
                onClick={() => selectNote(item.id)}
                className={clsx('card w-full p-3 text-right transition hover:shadow-md', selectedId === item.id && 'ring-2 ring-primary-200')}
                type="button"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-medium">{item.title || 'بدون عنوان'}</p>
                  {item.privacy_level === 'PRIVATE' && <Lock size={13} className="text-ink-400" />}
                </div>
                <p className="mt-1 line-clamp-2 text-[11px] leading-5 text-ink-500">{item.content}</p>
                <p className="mt-1 text-[10px] text-ink-300">{fmtDateTime(item.updated_at)}</p>
              </button>
            ))
          ) : (
            <EmptyState title="اولین یادداشت خود را ثبت کنید" hint="هر فکری، بدون دسته‌بندی." />
          )}
        </section>

        <section className="card min-h-[420px] p-5">
          {!selectedId ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-ink-400">
              <FileText size={28} />
              <p className="text-sm">یک یادداشت را انتخاب کن</p>
            </div>
          ) : detail.isLoading ? (
            <LoadingBlock />
          ) : detail.isError ? (
            <ErrorState message={errorMessage(detail.error)} onRetry={() => void detail.refetch()} />
          ) : note && draft ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="brand">{TEMPLATES[note.template_type]}</Badge>
                <Badge tone={note.privacy_level === 'PRIVATE' ? 'red' : 'ink'}>{PRIVACY[note.privacy_level]}</Badge>
                <span className="text-[11px] text-ink-400">{fmtDateTime(note.updated_at)}</span>
                {note.is_pinned && <Badge tone="amber">سنجاق‌شده</Badge>}
              </div>
              <input
                className="input text-base font-semibold"
                value={draft.title}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                placeholder="عنوان"
                aria-label="عنوان یادداشت"
              />
              <textarea
                className="input min-h-[280px] leading-7"
                value={draft.content}
                onChange={(event) => setDraft({ ...draft, content: event.target.value })}
                aria-label="متن یادداشت"
              />
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="حریم خصوصی" hint="یادداشت خصوصی از جست‌وجو خارج می‌شود.">
                  <select
                    className="input"
                    value={draft.privacy_level}
                    onChange={(event) => setDraft({ ...draft, privacy_level: event.target.value as PrivacyLevel })}
                  >
                    {Object.entries(PRIVACY).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="قالب">
                  <select
                    className="input"
                    value={draft.template_type}
                    onChange={(event) => setDraft({ ...draft, template_type: event.target.value as NoteTemplateType })}
                  >
                    {Object.entries(TEMPLATES).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="پوشه">
                  <select
                    className="input"
                    value={draft.folder_id}
                    onChange={(event) => setDraft({ ...draft, folder_id: event.target.value })}
                  >
                    <option value="">بدون پوشه</option>
                    {(folders.data ?? []).map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  <button className="btn-soft" onClick={openConvert} type="button">
                    <Wand2 size={15} /> تبدیل به وظیفه
                  </button>
                  <button className="btn-soft" onClick={openSchedule} type="button">
                    <CalendarClock size={15} /> تبدیل و زمان‌بندی
                  </button>
                  <button className="btn-ghost" onClick={() => fileRef.current?.click()} type="button">
                    <Paperclip size={15} /> پیوست
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    className="hidden"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) upload.mutate(file);
                      event.target.value = '';
                    }}
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    className="btn-danger px-3 py-1.5 text-xs"
                    onClick={() => {
                      if (window.confirm('این یادداشت حذف شود؟')) remove.mutate(note.id);
                    }}
                    type="button"
                  >
                    <Trash2 size={14} /> حذف
                  </button>
                  <button className="btn-primary" onClick={() => save.mutate()} disabled={save.isPending} type="button">
                    ذخیره
                  </button>
                </div>
              </div>

              <section className="border-t border-ink-100 pt-3">
                <h3 className="mb-2 flex items-center gap-1 text-xs font-semibold text-ink-600">
                  <Paperclip size={14} /> پیوست‌ها
                </h3>
                {attachments.isLoading ? (
                  <LoadingBlock label="در حال خواندن پیوست‌ها…" />
                ) : (attachments.data ?? []).length ? (
                  <ul className="space-y-1 text-xs">
                    {attachments.data?.map((attachment) => (
                      <li key={attachment.id} className="flex items-center justify-between rounded-lg bg-ink-50 px-2 py-1.5">
                        <span className="truncate">{attachment.file_name}</span>
                        <span className="flex items-center gap-2 text-ink-400">
                          {Math.round(attachment.file_size / 1024)} KB
                          <button
                            className="text-red-500 hover:text-red-700"
                            onClick={() => removeAttachment.mutate(attachment.id)}
                            aria-label={`حذف ${attachment.file_name}`}
                            type="button"
                          >
                            <Trash2 size={13} />
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-ink-400">پیوستی ندارد.</p>
                )}
              </section>
            </div>
          ) : null}
        </section>
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="یادداشت جدید"
        footer={
          <>
            <button className="btn-ghost" onClick={() => setCreateOpen(false)} type="button">
              انصراف
            </button>
            <button
              className="btn-primary"
              onClick={() => create.mutate()}
              disabled={!newNote.content.trim() || create.isPending}
              type="button"
            >
              ثبت
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="عنوان (اختیاری)">
            <input
              className="input"
              value={newNote.title}
              onChange={(event) => setNewNote({ ...newNote, title: event.target.value })}
            />
          </Field>
          <Field label="متن">
            <textarea
              className="input min-h-[160px]"
              data-autofocus
              value={newNote.content}
              onChange={(event) => setNewNote({ ...newNote, content: event.target.value })}
            />
          </Field>
          <Field label="حریم خصوصی">
            <select
              className="input"
              value={newNote.privacy_level}
              onChange={(event) => setNewNote({ ...newNote, privacy_level: event.target.value as PrivacyLevel })}
            >
              {Object.entries(PRIVACY).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </Modal>

      <Modal
        open={folderOpen}
        onClose={() => setFolderOpen(false)}
        title="پوشه جدید"
        footer={
          <>
            <button className="btn-ghost" onClick={() => setFolderOpen(false)} type="button">
              انصراف
            </button>
            <button className="btn-primary" onClick={() => createFolder.mutate()} disabled={!folderName.trim()} type="button">
              ساخت
            </button>
          </>
        }
      >
        <Field label="نام پوشه">
          <input className="input" data-autofocus value={folderName} onChange={(event) => setFolderName(event.target.value)} />
        </Field>
      </Modal>

      <Modal
        open={convertOpen}
        onClose={() => setConvertOpen(false)}
        title="تبدیل به وظیفه"
        footer={
          <>
            <button className="btn-ghost" onClick={() => setConvertOpen(false)} type="button">
              انصراف
            </button>
            <button className="btn-primary" onClick={() => convertToTask.mutate()} disabled={!convertText.trim()} type="button">
              ایجاد وظیفه
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="متن انتخاب‌شده">
            <textarea className="input min-h-[100px]" value={convertText} onChange={(event) => setConvertText(event.target.value)} />
          </Field>
          <Field label="عنوان وظیفه">
            <input className="input" value={convertTitle} onChange={(event) => setConvertTitle(event.target.value)} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        title="تبدیل و زمان‌بندی"
        footer={
          <>
            <button className="btn-ghost" onClick={() => setScheduleOpen(false)} type="button">
              انصراف
            </button>
            <button
              className="btn-primary"
              onClick={() => convertAndSchedule.mutate()}
              disabled={!scheduleForm.task_title || !scheduleForm.calendar_id || convertAndSchedule.isPending}
              type="button"
            >
              ایجاد و زمان‌بندی
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="عنوان وظیفه">
            <input
              className="input"
              data-autofocus
              value={scheduleForm.task_title}
              onChange={(event) => setScheduleForm({ ...scheduleForm, task_title: event.target.value })}
            />
          </Field>
          <Field label="تقویم">
            <select
              className="input"
              value={scheduleForm.calendar_id}
              onChange={(event) => setScheduleForm({ ...scheduleForm, calendar_id: event.target.value })}
            >
              {(calendars.data ?? []).map((calendar) => (
                <option key={calendar.id} value={calendar.id}>
                  {calendar.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="شروع">
              <input
                type="datetime-local"
                className="input"
                value={scheduleForm.start_at}
                onChange={(event) => setScheduleForm({ ...scheduleForm, start_at: event.target.value })}
              />
            </Field>
            <Field label="پایان">
              <input
                type="datetime-local"
                className="input"
                value={scheduleForm.end_at}
                onChange={(event) => setScheduleForm({ ...scheduleForm, end_at: event.target.value })}
              />
            </Field>
          </div>
        </div>
      </Modal>
    </div>
  );
}
