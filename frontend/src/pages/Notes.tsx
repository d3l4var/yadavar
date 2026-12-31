import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import AiWorkbench from '../components/ai/AiWorkbench';
import BlockLabelFields from '../components/BlockLabelFields';
import { RelationsPanel } from '../components/RelationsPanel';
import {
  CalendarClock,
  Check,
  CheckSquare,
  FileText,
  Folder,
  FolderPlus,
  History,
  Lock,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import clsx from 'clsx';
import { edgeTint, labelColor, solid } from '../lib/color';
import { apiUpload, del, errorMessage, get, getPage, patch, post, qs } from '../lib/api';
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
import { fmtDateTime, privacyLabel, templateLabel, toDateInput, toLocalInput } from '../lib/format';
import type {
  Attachment,
  Calendar,
  Note,
  NoteFolder,
  NoteSearchHit,
  NoteTemplateType,
  PrivacyLevel,
} from '../lib/types';

const PRIVACY_LEVELS: PrivacyLevel[] = ['PUBLIC', 'STANDARD', 'PRIVATE'];
const TEMPLATE_TYPES: NoteTemplateType[] = ['TEXT', 'RESEARCH', 'IDEA', 'MEETING', 'JOURNAL'];

interface NoteDraft {
  title: string;
  content: string;
  privacy_level: PrivacyLevel;
  template_type: NoteTemplateType;
  folder_id: string;
}

interface NoteRevision {
  id: string;
  note_id: string;
  title: string | null;
  content: string;
  privacy_level: PrivacyLevel;
  template_type: NoteTemplateType;
  created_at: string;
}

export default function Notes() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [folderId, setFolderId] = useState('');
  // Ticked rows for a bulk action (archive / move to a folder).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Selection is a mode: a toggle turns the list into a picker, a click on a row
  // selects it, and the row's own controls stop responding until the mode ends.
  const [selecting, setSelecting] = useState(false);
  const [bulkFolder, setBulkFolder] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('note'));
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newNote, setNewNote] = useState({ title: '', content: '', privacy_level: 'PUBLIC' as PrivacyLevel });
  const [newBlockLabels, setNewBlockLabels] = useState<{ labelIds: string[]; blockId: string | null }>({ labelIds: [], blockId: null });
  const [editBlockLabels, setEditBlockLabels] = useState<{ labelIds: string[]; blockId: string | null }>({ labelIds: [], blockId: null });
  const [folderOpen, setFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [dailyDate, setDailyDate] = useState(toDateInput(new Date()));
  const [convertOpen, setConvertOpen] = useState(false);
  const [convertText, setConvertText] = useState('');
  const [convertTitle, setConvertTitle] = useState('');
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleForm, setScheduleForm] = useState({ task_title: '', calendar_id: '', start_at: '', end_at: '' });
  const fileRef = useRef<HTMLInputElement>(null);
  const [aiSummary, setAiSummary] = useState<{ summary: string; confidence: number } | null>(null);

  // Keyset-paginated (#123 P2): the list used to stop at 100 rows.
  const notes = useInfiniteQuery({
    queryKey: ['notes', folderId],
    queryFn: ({ pageParam }) => getPage<Note>(`/notes${qs({ limit: 100, folder_id: folderId, cursor: pageParam })}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.has_more ? last.cursor : null),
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
  const revisions = useQuery({
    queryKey: ['note-revisions', selectedId],
    queryFn: () => get<NoteRevision[]>(`/notes/${selectedId}/revisions${qs({ limit: 20 })}`),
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
      setEditBlockLabels({
        labelIds: (detail.data.labels ?? []).map((label) => label.id),
        blockId: (detail.data as { block?: { id: string } | null }).block?.id ?? null,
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
    mutationFn: () =>
      post<Note>('/notes', {
        ...newNote,
        title: newNote.title || undefined,
        label_ids: newBlockLabels.labelIds.length ? newBlockLabels.labelIds : undefined,
        block_id: newBlockLabels.blockId,
      }),
    onSuccess: (note) => {
      void invalidate();
      setCreateOpen(false);
      setNewNote({ title: '', content: '', privacy_level: 'PUBLIC' });
      setNewBlockLabels({ labelIds: [], blockId: null });
      selectNote(note.id);
      notify(t('notes.createdToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const save = useMutation({
    mutationFn: () =>
      patch<Note>(`/notes/${selectedId}`, {
        // Title is nullable on PATCH: an emptied title clears instead of being ignored.
        title: draft ? (draft.title.trim() ? draft.title.trim() : null) : undefined,
        content: draft?.content,
        privacy_level: draft?.privacy_level,
        template_type: draft?.template_type,
        folder_id: draft?.folder_id ? draft.folder_id : null,
        label_ids: editBlockLabels.labelIds,
        block_id: editBlockLabels.blockId,
      }),
    onSuccess: () => {
      void invalidate();
      notify(t('notes.savedToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => del(`/notes/${id}`),
    onSuccess: () => {
      void invalidate();
      setSelectedId(null);
      notify(t('notes.deletedToast'), 'info');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  // N-001..N-008 — restore an old state; the server records the current one
  // first, so a restore is itself undoable from the same list.
  const restore = useMutation({
    mutationFn: (revisionId: string) => post<Note>(`/notes/${selectedId}/revisions/${revisionId}/restore`, {}),
    onSuccess: () => {
      void invalidate();
      notify(t('notes.restoredToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  // P2.6 — analysis is offered only when consent is on; the API refuses anyway,
  // but a button that always fails is not a feature.
  const aiSettings = useQuery({ queryKey: ['ai-settings'], queryFn: () => get<{ enabled: boolean }>('/ai/settings') });

  const analyze = useMutation({
    mutationFn: () => post<{ result: { summary: string }; confidence: number }>(`/notes/${selectedId}/analyze`, {}),
    onSuccess: (result) => {
      setAiSummary({ summary: result.result.summary ?? '', confidence: result.confidence });
      void queryClient.invalidateQueries({ queryKey: ['note-analysis', selectedId] });
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const purgeAnalysis = useMutation({
    mutationFn: () => del(`/notes/${selectedId}/analysis`),
    onSuccess: () => {
      setAiSummary(null);
      notify(t('ai.purgedToast'), 'info');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const createFolder = useMutation({
    mutationFn: () => post<NoteFolder>('/notes/folders', { name: folderName }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['note-folders'] });
      setFolderOpen(false);
      setFolderName('');
      notify(t('notes.folderCreatedToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const daily = useMutation({
    mutationFn: () => get<Note>(`/notes/daily/${dailyDate}`),
    onSuccess: (note) => {
      void invalidate();
      selectNote(note.id);
      notify(t('notes.dailyOpenedToast'), 'success');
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
      notify(t('notes.convertedToast'), 'success');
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
      notify(t('notes.convertedScheduledToast'), 'success');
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
      notify(t('notes.attachmentAddedToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const removeAttachment = useMutation({
    mutationFn: (id: string) => del(`/attachments/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['attachments', selectedId] });
      notify(t('notes.attachmentRemovedToast'), 'info');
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
      task_title: draft.title || draft.content.split('\n')[0]?.slice(0, 80) || t('notes.taskFromNote'),
      calendar_id: calendars.data?.[0]?.id ?? '',
      start_at: toLocalInput(start),
      end_at: toLocalInput(new Date(start.getTime() + 30 * 60 * 1000)),
    });
    setScheduleOpen(true);
  };

  const list = useMemo(() => notes.data?.pages.flatMap((page) => page.data) ?? [], [notes.data]);

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allSelected = list.length > 0 && list.every((item) => selected.has(item.id));
  const selectAll = () => setSelected(new Set(list.map((item) => item.id)));

  // A ticked note that the filter or a refetch removed is not actionable.
  useEffect(() => {
    setSelected((current) => {
      const visible = new Set(list.map((item) => item.id));
      const next = new Set([...current].filter((id) => visible.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [list]);

  const removeFolder = useMutation({
    mutationFn: (id: string) => del(`/notes/folders/${id}`),
    onSuccess: (_result, id) => {
      void queryClient.invalidateQueries();
      // The deleted folder must not stay the active filter.
      if (folderId === id) setFolderId('');
      notify(t('notes.folderDeletedToast'), 'info');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const bulk = useMutation({
    mutationFn: (payload: { action: 'delete' | 'folder' }) =>
      post<{ affected: number }>('/notes/bulk', {
        action: payload.action,
        ids: [...selected],
        ...(payload.action === 'folder' ? { folder_id: bulkFolder || null } : {}),
      }),
    onSuccess: (result, payload) => {
      void queryClient.invalidateQueries();
      setSelected(new Set());
      setSelecting(false);
      notify(
        payload.action === 'delete'
          ? t('notes.bulkDeletedToast', { count: result.affected })
          : t('notes.bulkMovedToast', { count: result.affected }),
        'success',
      );
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });
  const note = detail.data;

  return (
    <div>
      <PageHeader
        title={t('notes.title')}
        subtitle={t('notes.subtitle')}
        actions={
          <div className="flex flex-wrap gap-2">
            <button className="btn-soft" onClick={() => daily.mutate()} disabled={daily.isPending} type="button">
              <CalendarClock size={16} /> {t('notes.daily')}
            </button>
            <button className="btn-primary" onClick={() => setCreateOpen(true)} type="button">
              <Plus size={16} /> {t('notes.newNote')}
            </button>
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search size={16} className="absolute right-3 top-2.5 text-ink-400" />
          <input
            className="input pe-9"
            placeholder={t('notes.searchPlaceholder')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') setSearchTerm(search.trim());
            }}
            aria-label={t('notes.searchAria')}
          />
        </div>
        <button className="btn-soft" onClick={() => setSearchTerm(search.trim())} type="button">
          {t('notes.search')}
        </button>
        <label className="flex items-center gap-1 text-xs text-ink-500">
          {t('notes.dailyLabel')}
          <input
            type="date"
            className="input w-36 py-1"
            value={dailyDate}
            onChange={(event) => setDailyDate(event.target.value)}
            aria-label={t('notes.dailyDateAria')}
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
            {t('notes.clearSearch')}
          </button>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-[180px_280px_minmax(0,1fr)]">
        <aside className="card h-fit p-2">
          <div className="mb-1 flex items-center justify-between px-2 py-1">
            <span className="text-xs font-semibold text-ink-500">{t('notes.folders')}</span>
            <button className="btn-ghost p-1" onClick={() => setFolderOpen(true)} aria-label={t('notes.newFolderAria')} type="button">
              <FolderPlus size={15} />
            </button>
          </div>
          <button
            className={clsx('w-full rounded-lg px-2 py-1.5 text-end text-sm', !folderId ? 'bg-primary-50 text-primary-700' : 'hover:bg-ink-50')}
            onClick={() => setFolderId('')}
            type="button"
          >
            {t('notes.allNotes')}
          </button>
          {(folders.data ?? []).map((folder) => (
            <div
              key={folder.id}
              className={clsx(
                'flex items-center gap-1 rounded-lg',
                folderId === folder.id ? 'bg-primary-50 text-primary-700' : 'hover:bg-ink-50',
              )}
            >
              <button
                className="flex min-w-0 flex-1 items-center gap-1.5 px-2 py-1.5 text-end text-sm"
                onClick={() => setFolderId(folder.id)}
                type="button"
              >
                <Folder size={14} aria-hidden /> <span className="truncate" title={folder.name}>{folder.name}</span>
              </button>
              <button
                className="me-1 rounded p-1 text-ink-400 transition hover:text-red-600"
                onClick={() => {
                  if (window.confirm(t('notes.deleteFolderConfirm', { name: folder.name }))) removeFolder.mutate(folder.id);
                }}
                disabled={removeFolder.isPending}
                aria-label={t('notes.deleteFolderAria', { name: folder.name })}
                title={t('notes.deleteFolderAria', { name: folder.name })}
                type="button"
                data-testid={`folder-delete-${folder.id}`}
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </aside>

        <section className="space-y-2">
          {searchTerm ? (
            <>
              <p className="px-1 text-xs text-ink-500">{t('notes.results', { term: searchTerm })}</p>
              {hits.isLoading ? (
                <LoadingBlock />
              ) : hits.isError ? (
                <ErrorState message={errorMessage(hits.error)} onRetry={() => void hits.refetch()} />
              ) : (hits.data ?? []).length ? (
                hits.data?.map((hit) => (
                  <button
                    key={hit.note_id}
                    onClick={() => selectNote(hit.note_id)}
                    className={clsx('card w-full p-3 text-end', selectedId === hit.note_id && 'ring-2 ring-primary-200')}
                    type="button"
                  >
                    <p className="truncate text-sm font-medium">{hit.title ?? t('notes.noTitle')}</p>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-5 text-ink-500">{hit.snippet}</p>
                  </button>
                ))
              ) : (
                <EmptyState title={t('notes.noResults')} hint={t('notes.noResultsHint')} />
              )}
            </>
          ) : notes.isLoading ? (
            <LoadingBlock />
          ) : notes.isError ? (
            <ErrorState message={errorMessage(notes.error)} onRetry={() => void notes.refetch()} />
          ) : list.length ? (
            <>
              <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-ink-100 bg-ink-50/60 px-3 py-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelecting((current) => !current);
                    setSelected(new Set());
                  }}
                  aria-pressed={selecting}
                  className={clsx(
                    'flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs transition',
                    selecting
                      ? 'bg-primary-600 font-semibold text-white'
                      : 'text-ink-600 hover:bg-primary-50 hover:text-primary-700',
                  )}
                  data-testid="notes-select-mode"
                >
                  <CheckSquare size={14} aria-hidden />
                  {selecting ? t('notes.selectExit') : t('notes.selectMode')}
                </button>

                {selecting && (
                  <div className="flex flex-wrap items-center gap-2" data-testid="notes-bulk-bar">
                    <button
                      type="button"
                      className="btn-ghost px-2 py-1 text-xs"
                      onClick={() => (allSelected ? setSelected(new Set()) : selectAll())}
                      data-testid="notes-select-all"
                    >
                      {allSelected ? t('notes.clearSelection') : t('notes.selectAll')}
                    </button>
                    <span className="text-xs font-medium text-ink-700">
                      {t('notes.selectedCount', { count: selected.size })}
                    </span>
                    <select
                      className="input h-8 max-w-[170px] py-1 text-xs"
                      value={bulkFolder}
                      onChange={(event) => setBulkFolder(event.target.value)}
                      aria-label={t('notes.bulkFolder')}
                      data-testid="notes-bulk-folder"
                    >
                      <option value="">{t('notes.noFolder')}</option>
                      {(folders.data ?? []).map((folder) => (
                        <option key={folder.id} value={folder.id}>
                          {folder.name}
                        </option>
                      ))}
                    </select>
                    <button
                      className="btn-soft px-2 py-1 text-xs"
                      onClick={() => bulk.mutate({ action: 'folder' })}
                      disabled={bulk.isPending || !selected.size}
                      type="button"
                      data-testid="notes-bulk-apply"
                    >
                      {t('notes.bulkApply')}
                    </button>
                    <button
                      className="btn-danger px-2 py-1 text-xs"
                      onClick={() => {
                        if (window.confirm(t('notes.bulkDeleteConfirm', { count: selected.size }))) {
                          bulk.mutate({ action: 'delete' });
                        }
                      }}
                      disabled={bulk.isPending || !selected.size}
                      type="button"
                      data-testid="notes-bulk-delete"
                    >
                      <Trash2 size={14} /> {t('common.delete')}
                    </button>
                  </div>
                )}
              </div>

              {list.map((item) => (
                <div
                  key={item.id}
                  className={clsx(
                    'card relative flex items-start gap-2 p-3 transition',
                    selecting && 'cursor-pointer hover:border-primary-300',
                    selectedId === item.id && !selecting && 'ring-2 ring-primary-200',
                    selected.has(item.id) && 'ring-1 ring-emerald-400',
                  )}
                  // The note's own label colour marks the row in the list.
                  style={edgeTint(labelColor(item.labels))}
                  onClick={selecting ? () => toggle(item.id) : undefined}
                  aria-selected={selecting ? selected.has(item.id) : undefined}
                  data-testid={`note-row-${item.id}`}
                >
                  {/* In selection mode the row's own controls stop responding. */}
                  <button
                    className={clsx(
                      'min-w-0 flex-1 text-end transition',
                      selecting && 'pointer-events-none',
                      selecting && selected.has(item.id) && 'opacity-60 blur-[1.5px]',
                    )}
                    onClick={() => selectNote(item.id)}
                    type="button"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-sm font-medium">{item.title || t('notes.noTitle')}</p>
                      {item.privacy_level === 'PRIVATE' && <Lock size={13} className="text-ink-400" />}
                    </div>
                    <p className="mt-1 line-clamp-2 text-end text-[11px] leading-5 text-ink-500">{item.content}</p>
                    {!!item.labels?.length && (
                      <p className="mt-1 flex flex-wrap gap-1">
                        {item.labels.slice(0, 3).map((label) => (
                          <span
                            key={label.id}
                            className="inline-flex items-center gap-1 rounded-full border border-ink-200 px-1.5 text-[10px] text-ink-600 dark:border-white/20 dark:text-ink-600"
                          >
                            {label.color && (
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{ backgroundColor: solid(label.color) ?? undefined }}
                                aria-hidden
                              />
                            )}
                            {label.name}
                          </span>
                        ))}
                      </p>
                    )}
                    <p className="mt-1 text-end text-[10px] text-ink-400">{fmtDateTime(item.updated_at)}</p>
                  </button>
                  {selecting && selected.has(item.id) && (
                    <span
                      className="pointer-events-none absolute inset-0 flex items-center justify-center"
                      aria-hidden
                      data-testid={`note-selected-${item.id}`}
                    >
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500 text-white shadow-sm ring-2 ring-white/70">
                        <Check size={16} />
                      </span>
                    </span>
                  )}
                </div>
              ))}
              {notes.hasNextPage && (
                <button
                  className="btn-soft mt-3 w-full"
                  data-testid="notes-load-more"
                  onClick={() => void notes.fetchNextPage()}
                  disabled={notes.isFetchingNextPage}
                  type="button"
                >
                  {notes.isFetchingNextPage ? t('common.loading') : t('common.loadMore')}
                </button>
              )}
            </>
          ) : (
            <EmptyState title={t('notes.firstNote')} hint={t('notes.firstNoteHint')} />
          )}
        </section>

        <section className="card min-h-[420px] p-5">
          {!selectedId ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-ink-400">
              <FileText size={28} />
              <p className="text-sm">{t('notes.selectNote')}</p>
            </div>
          ) : detail.isLoading ? (
            <LoadingBlock />
          ) : detail.isError ? (
            <ErrorState message={errorMessage(detail.error)} onRetry={() => void detail.refetch()} />
          ) : note && draft ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="brand">{templateLabel(note.template_type)}</Badge>
                <Badge tone={note.privacy_level === 'PRIVATE' ? 'red' : 'ink'}>{privacyLabel(note.privacy_level)}</Badge>
                <span className="text-[11px] text-ink-400">{fmtDateTime(note.updated_at)}</span>
                {note.is_pinned && <Badge tone="amber">{t('notes.pinned')}</Badge>}
              </div>
              {!!note.labels?.length && (
                <div className="flex flex-wrap gap-1" data-testid="note-labels">
                  {note.labels.map((label) => (
                    <span
                      key={label.id}
                      className="inline-flex items-center gap-1 rounded-full border border-ink-200 px-2 py-0.5 text-[10px] text-ink-600 dark:border-white/20 dark:text-ink-600"
                    >
                      {label.color && (
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: solid(label.color) ?? undefined }}
                          aria-hidden
                        />
                      )}
                      {label.name}
                    </span>
                  ))}
                </div>
              )}
              <BlockLabelFields
                value={editBlockLabels}
                onChange={setEditBlockLabels}
                calendars={calendars.data}
              />
              <input
                className="input text-end text-base font-semibold"
                value={draft.title}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                placeholder={t('notes.titlePlaceholder')}
                aria-label={t('notes.titleAria')}
              />
              <textarea
                className="input min-h-[280px] text-end leading-7"
                value={draft.content}
                onChange={(event) => setDraft({ ...draft, content: event.target.value })}
                aria-label={t('notes.contentAria')}
              />
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label={t('notes.privacy')} hint={t('notes.privacyHint')}>
                  <select
                    className="input"
                    value={draft.privacy_level}
                    onChange={(event) => setDraft({ ...draft, privacy_level: event.target.value as PrivacyLevel })}
                  >
                    {PRIVACY_LEVELS.map((value) => (
                      <option key={value} value={value}>
                        {privacyLabel(value)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t('notes.template')}>
                  <select
                    className="input"
                    value={draft.template_type}
                    onChange={(event) => setDraft({ ...draft, template_type: event.target.value as NoteTemplateType })}
                  >
                    {TEMPLATE_TYPES.map((value) => (
                      <option key={value} value={value}>
                        {templateLabel(value)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t('notes.folder')}>
                  <select
                    className="input"
                    value={draft.folder_id}
                    onChange={(event) => setDraft({ ...draft, folder_id: event.target.value })}
                  >
                    <option value="">{t('notes.noFolder')}</option>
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
                    <Wand2 size={15} /> {t('notes.convertToTask')}
                  </button>
                  <button className="btn-soft" onClick={openSchedule} type="button">
                    <CalendarClock size={15} /> {t('notes.convertAndSchedule')}
                  </button>
                  <button className="btn-ghost" onClick={() => fileRef.current?.click()} type="button">
                    <Paperclip size={15} /> {t('notes.attach')}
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
                      if (window.confirm(t('notes.deleteConfirm'))) remove.mutate(note.id);
                    }}
                    type="button"
                  >
                    <Trash2 size={14} /> {t('common.delete')}
                  </button>
                  <button className="btn-primary" onClick={() => save.mutate()} disabled={save.isPending} type="button">
                    {t('common.save')}
                  </button>
                </div>
              </div>

              <section className="border-t border-ink-100 pt-3">
                <RelationsPanel entityType="NOTE" entityId={note.id} />
              </section>

              <section className="border-t border-ink-100 pt-3" data-testid="note-ai">
                <h3 className="mb-2 flex items-center gap-1 text-xs font-semibold text-ink-600">
                  <Sparkles size={14} /> {t('ai.noteTitle')}
                </h3>
                {draft.privacy_level === 'PRIVATE' ? (
                  <p className="text-[11px] leading-5 text-ink-500">{t('ai.privateNote')}</p>
                ) : !aiSettings.data?.enabled ? (
                  <>
                    <p className="text-[11px] leading-5 text-ink-500">{t('ai.consentOff')}</p>
                    <Link
                      to="/settings?tab=assistant"
                      className="btn-soft mt-2 inline-flex items-center px-3 py-1 text-xs"
                      data-testid="ai-consent-link"
                    >
                      {t('ai.consentLink')}
                    </Link>
                  </>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        className="btn-soft px-3 py-1 text-xs"
                        onClick={() => analyze.mutate()}
                        disabled={analyze.isPending}
                        type="button"
                        data-testid="analyze-note"
                      >
                        <Sparkles size={13} /> {t('ai.analyze')}
                      </button>
                      {(aiSummary || analyze.isPending) && (
                        <button
                          className="btn-ghost px-2 py-1 text-[11px]"
                          onClick={() => purgeAnalysis.mutate()}
                          disabled={purgeAnalysis.isPending}
                          type="button"
                          data-testid="purge-analysis"
                        >
                          {t('ai.purge')}
                        </button>
                      )}
                    </div>
                    {aiSummary && (
                      <div className="mt-2 rounded-lg bg-ink-50 p-2.5 text-[11px] leading-5 text-ink-600" data-testid="ai-summary">
                        <p>{aiSummary.summary || t('ai.empty')}</p>
                        <p className="mt-1 text-ink-400">{t('ai.confidence', { value: Math.round(aiSummary.confidence * 100) })}</p>
                      </div>
                    )}
                    {/* The workbench is the analysis UI for this note (it used to be a
                        separate block at the bottom of the page, and before that in
                        Settings). It starts on the open note and can pick another. */}
                    <div className="mt-4">
                      <AiWorkbench enabled presetNoteId={note.id} presetNote={{ id: note.id, title: note.title ?? '', privacy_level: note.privacy_level }} />
                    </div>
                  </>
                )}
              </section>

              <section className="border-t border-ink-100 pt-3" data-testid="note-history">
                <h3 className="mb-2 flex items-center gap-1 text-xs font-semibold text-ink-600">
                  <History size={14} /> {t('notes.history')}
                </h3>
                {revisions.isLoading ? (
                  <LoadingBlock label={t('notes.readingHistory')} />
                ) : (revisions.data ?? []).length ? (
                  <ul className="space-y-1 text-xs">
                    {(revisions.data ?? []).map((rev) => (
                      <li
                        key={rev.id}
                        className="flex items-start justify-between gap-2 rounded-lg bg-ink-50 px-2 py-1.5"
                        data-testid={`note-revision-${rev.id}`}
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-ink-700">{rev.title || t('notes.noTitle')}</p>
                          <p className="truncate text-[11px] text-ink-400">{rev.content.slice(0, 80)}</p>
                          <p className="text-[10px] text-ink-400">{fmtDateTime(rev.created_at)}</p>
                        </div>
                        <button
                          className="btn-ghost shrink-0 px-2 py-1 text-[11px]"
                          onClick={() => {
                            if (window.confirm(t('notes.restoreConfirm'))) restore.mutate(rev.id);
                          }}
                          disabled={restore.isPending}
                          type="button"
                          data-testid={`note-revision-restore-${rev.id}`}
                        >
                          <RotateCcw size={12} /> {t('notes.restore')}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-ink-400">{t('notes.noHistory')}</p>
                )}
              </section>

              <section className="border-t border-ink-100 pt-3">
                <h3 className="mb-2 flex items-center gap-1 text-xs font-semibold text-ink-600">
                  <Paperclip size={14} /> {t('notes.attachments')}
                </h3>
                {attachments.isLoading ? (
                  <LoadingBlock label={t('notes.readingAttachments')} />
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
                            aria-label={t('notes.removeAttachmentAria', { name: attachment.file_name })}
                            type="button"
                          >
                            <Trash2 size={13} />
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-ink-400">{t('notes.noAttachments')}</p>
                )}
              </section>
            </div>
          ) : null}
        </section>
      </div>

      {/* With no note open there is no analysis section to embed the workbench in;
          show it on its own so the notes page still offers the analysis. */}
      {!selectedId && (
        <div className="mt-4">
          <AiWorkbench enabled={aiSettings.data?.enabled === true} />
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t('notes.newNoteTitle')}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setCreateOpen(false)} type="button">
              {t('common.cancel')}
            </button>
            <button
              className="btn-primary"
              onClick={() => create.mutate()}
              disabled={!newNote.content.trim() || create.isPending}
              type="button"
            >
              {t('common.submit')}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label={t('notes.titleOptional')}>
            <input
              className="input"
              value={newNote.title}
              onChange={(event) => setNewNote({ ...newNote, title: event.target.value })}
            />
          </Field>
          <Field label={t('notes.content')}>
            <textarea
              className="input min-h-[160px]"
              data-autofocus
              value={newNote.content}
              onChange={(event) => setNewNote({ ...newNote, content: event.target.value })}
            />
          </Field>
          <Field label={t('notes.privacy')}>
            <select
              className="input"
              value={newNote.privacy_level}
              onChange={(event) => setNewNote({ ...newNote, privacy_level: event.target.value as PrivacyLevel })}
            >
              {PRIVACY_LEVELS.map((value) => (
                <option key={value} value={value}>
                  {privacyLabel(value)}
                </option>
              ))}
            </select>
          </Field>
          <BlockLabelFields value={newBlockLabels} onChange={setNewBlockLabels} calendars={calendars.data} />
        </div>
      </Modal>

      <Modal
        open={folderOpen}
        onClose={() => setFolderOpen(false)}
        title={t('notes.newFolderTitle')}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setFolderOpen(false)} type="button">
              {t('common.cancel')}
            </button>
            <button className="btn-primary" onClick={() => createFolder.mutate()} disabled={!folderName.trim()} type="button">
              {t('common.create')}
            </button>
          </>
        }
      >
        <Field label={t('notes.folderName')}>
          <input className="input" data-autofocus value={folderName} onChange={(event) => setFolderName(event.target.value)} />
        </Field>
      </Modal>

      <Modal
        open={convertOpen}
        onClose={() => setConvertOpen(false)}
        title={t('notes.convertTitle')}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setConvertOpen(false)} type="button">
              {t('common.cancel')}
            </button>
            <button className="btn-primary" onClick={() => convertToTask.mutate()} disabled={!convertText.trim()} type="button">
              {t('notes.createTask')}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label={t('notes.selectedText')}>
            <textarea className="input min-h-[100px]" value={convertText} onChange={(event) => setConvertText(event.target.value)} />
          </Field>
          <Field label={t('notes.taskTitle')}>
            <input className="input" value={convertTitle} onChange={(event) => setConvertTitle(event.target.value)} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        title={t('notes.convertAndSchedule')}
        footer={
          <>
            <button className="btn-ghost" onClick={() => setScheduleOpen(false)} type="button">
              {t('common.cancel')}
            </button>
            <button
              className="btn-primary"
              onClick={() => convertAndSchedule.mutate()}
              disabled={!scheduleForm.task_title || !scheduleForm.calendar_id || convertAndSchedule.isPending}
              type="button"
            >
              {t('notes.createAndSchedule')}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label={t('notes.taskTitle')}>
            <input
              className="input"
              data-autofocus
              value={scheduleForm.task_title}
              onChange={(event) => setScheduleForm({ ...scheduleForm, task_title: event.target.value })}
            />
          </Field>
          <Field label={t('common.calendar')}>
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
            <Field label={t('common.start')}>
              <input
                type="datetime-local"
                className="input"
                value={scheduleForm.start_at}
                onChange={(event) => setScheduleForm({ ...scheduleForm, start_at: event.target.value })}
              />
            </Field>
            <Field label={t('common.end')}>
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