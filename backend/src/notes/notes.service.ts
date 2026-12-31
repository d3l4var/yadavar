import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Prisma, type attachment_kind, type notes } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppError } from '../common/http/app-error';
import { LabelsService } from '../labels/labels.service';
import { EventBusService } from '../common/event-bus/event-bus.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { CalendarService } from '../calendar/calendar.service';
import { TasksService } from '../tasks/tasks.service';
import { decodeCursor, encodeCursor, resolveLimit } from '../common/pagination';
import { unlink } from 'node:fs/promises';
import { resolve as resolvePath, sep } from 'node:path';

const Privacy = z.enum(['PUBLIC', 'STANDARD', 'PRIVATE']);
const TemplateType = z.enum(['TEXT', 'RESEARCH', 'IDEA', 'MEETING', 'JOURNAL']);

export const NoteCreateSchema = z.object({
  content: z.string().trim().min(1),
  title: z.string().trim().max(500).optional(),
  template_type: TemplateType.optional(),
  folder_id: z.string().uuid().optional(),
  privacy_level: Privacy.optional(),
  label_ids: z.array(z.string().uuid()).optional(),
  daily_note: z.boolean().optional(),
  /** Optional time: the note is filed under the calendar block covering it. */
  scheduled_at: z.coerce.date().optional(),
  /** Explicit block assignment (wins over scheduled_at). */
  block_id: z.string().uuid().nullable().optional(),
});

/**
 * Bulk operations on a ticked selection: archive (the note equivalent of a
 * delete — notes are soft-deleted via `archived_at`) or move to a folder in one
 * statement. Scoped by `user_id`, so a foreign id in the selection is untouched
 * and simply not counted.
 */
export const NoteBulkSchema = z
  .object({
    action: z.enum(['delete', 'folder']),
    ids: z.array(z.string().uuid()).min(1).max(100),
    /** `null` moves the selection out of any folder ("no folder"). */
    folder_id: z.string().uuid().nullable().optional(),
  })
  .refine((value) => value.action !== 'folder' || value.folder_id !== undefined, {
    message: 'folder_id is required when action is "folder" (use null for none)',
    path: ['folder_id'],
  });

export const NoteUpdateSchema = z.object({
  title: z.string().trim().max(500).nullable().optional(),
  content: z.string().trim().min(1).optional(),
  template_type: TemplateType.optional(),
  folder_id: z.string().uuid().nullable().optional(),
  privacy_level: Privacy.optional(),
  /** Per-note AI opt-out. `privacy_level = PRIVATE` implies it, but a user may
   *  want a readable note that is still never analysed. */
  ai_analysis_enabled: z.boolean().optional(),
  is_pinned: z.boolean().optional(),
  label_ids: z.array(z.string().uuid()).optional(),
  scheduled_at: z.coerce.date().nullable().optional(),
  /** null detaches the note from its block. */
  block_id: z.string().uuid().nullable().optional(),
});

export const ConvertToTaskSchema = z.object({
  selected_text: z.string().trim().min(1),
  title: z.string().max(500).optional(),
});

export const ConvertAndScheduleSchema = z.object({
  task_title: z.string().min(1).max(500),
  calendar_id: z.string().uuid(),
  start_at: z.coerce.date(),
  end_at: z.coerce.date(),
});

export const FolderCreateSchema = z.object({ name: z.string().trim().min(1).max(100), parent_folder_id: z.string().uuid().optional() });
export const NoteLinkSchema = z.object({ target_note_id: z.string().uuid(), link_type: z.string().max(50).optional() });

/** Newest N revisions kept per note (N-001..N-008 — change history). */
export const MAX_NOTE_REVISIONS = 50;

@Injectable()
export class NotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly labels: LabelsService,
    private readonly crypto: CryptoService,
    private readonly calendar: CalendarService,
    private readonly tasks: TasksService,
    private readonly bus: EventBusService,
  ) {}

  /**
   * Note list, keyset-paginated (#123 P2 — the list used to stop at 100 rows).
   *
   * Order: pinned first, then created_at desc, then id desc (the tie-break that
   * keeps a cursor page stable). One extra row is read to learn whether another
   * page exists. `data` stays an array; `meta.pagination` carries the cursor.
   */
  async list(userId: string, q: Record<string, string | undefined>) {
    const limit = resolveLimit(q);
    const baseWhere: Prisma.notesWhereInput = {
      user_id: userId,
      ...(q.archived === 'true' ? { archived_at: { not: null } } : { archived_at: null }),
      ...(q.template_type ? { template_type: q.template_type as Prisma.notesWhereInput['template_type'] } : {}),
      ...(q.folder_id ? { folder_id: q.folder_id } : {}),
      ...(q.privacy_level ? { privacy_level: q.privacy_level as Prisma.notesWhereInput['privacy_level'] } : {}),
      ...(q.search ? { OR: [{ title: { contains: q.search, mode: 'insensitive' } }, { content: { contains: q.search, mode: 'insensitive' } }] } : {}),
      ...(q.label_id ? { label_relations: { some: { label_id: q.label_id, entity_type: 'NOTE' } } } : {}),
    };
    const cursor = decodeCursor<{ pinned: boolean; created_at: string; id: string }>(q.cursor);
    const rows = await this.prisma.notes.findMany({
      where: cursor ? { AND: [baseWhere, afterNoteCursor(cursor)] } : baseWhere,
      orderBy: [{ is_pinned: 'desc' }, { created_at: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const has_more = rows.length > limit;
    const page = has_more ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    return {
      data: await this.hydrate(userId, page),
      meta: {
        pagination: {
          cursor:
            has_more && last
              ? encodeCursor({ pinned: last.is_pinned, created_at: last.created_at.toISOString(), id: last.id })
              : null,
          has_more,
          total_estimate: null,
        },
      },
    };
  }

  async get(userId: string, id: string) {
    const note = await this.prisma.notes.findFirst({ where: { id, user_id: userId } });
    if (!note) throw AppError.notFound('Note', id);
    const [hydrated] = await this.hydrate(userId, [note]);
    return hydrated;
  }

  private async hydrate(userId: string, rows: notes[]) {
    const ids = rows.map((r) => r.id);
    const labelMap = await this.labels.labelsFor('NOTE', ids);

    // The calendar block each note is filed under (block membership).
    const rels = ids.length
      ? await this.prisma.entity_relations.findMany({
          where: { relation_type: 'CALENDAR_TO_NOTE', target_entity_type: 'NOTE', target_entity_id: { in: ids } },
          select: { target_entity_id: true, source_entity_id: true },
        })
      : [];
    const entryIds = [...new Set(rels.map((r) => r.source_entity_id))];
    const entries = entryIds.length
      ? await this.prisma.calendar_entries.findMany({
          where: { id: { in: entryIds }, deleted_at: null },
          select: { id: true, title: true, start_at: true, end_at: true },
        })
      : [];
    const entryById = new Map(entries.map((e) => [e.id, e]));
    const blockByNote = new Map<string, unknown>();
    for (const rel of rels) {
      const entry = entryById.get(rel.source_entity_id);
      if (entry) blockByNote.set(rel.target_entity_id, entry);
    }

    return rows.map((n) => ({
      ...n,
      content: this.crypto.isEncrypted(n.content) ? this.crypto.decrypt(n.content) : n.content,
      labels: labelMap.get(n.id) ?? [],
      block: blockByNote.get(n.id) ?? null,
    }));
  }

  async create(userId: string, dto: z.infer<typeof NoteCreateSchema>) {
    const privacy = dto.privacy_level ?? 'PUBLIC';
    let folderId = dto.folder_id ?? null;
    let title = dto.title ?? null;
    let template = dto.template_type ?? 'TEXT';

    if (dto.daily_note) {
      const folder = await this.ensureDailyFolder(userId);
      folderId = folder.id;
      template = 'JOURNAL';
      title = title ?? (await this.todayDailyTitle(userId));
    }
    if (!title) title = this.extractTitle(dto.content);

    const content = privacy === 'PRIVATE' ? this.crypto.encrypt(dto.content) : dto.content;
    const note = await this.prisma.notes.create({
      data: {
        user_id: userId,
        title,
        content,
        template_type: template,
        folder_id: folderId,
        privacy_level: privacy,
        ai_analysis_enabled: privacy !== 'PRIVATE',
      },
    });
    await this.labels.assignMany(userId, dto.label_ids, 'NOTE', note.id);
    await this.applyBlock(userId, note.id, dto);
    // PRIVATE notes are encrypted precisely so their text does not travel; the
    // event carries the shape of the note, never its content.
    this.bus.emit({
      type: 'note.created',
      userId,
      payload: { note_id: note.id, title: note.title, folder_id: note.folder_id, template_type: note.template_type, privacy_level: note.privacy_level },
      timestamp: new Date(),
    });
    return this.get(userId, note.id);
  }

  async update(userId: string, id: string, dto: z.infer<typeof NoteUpdateSchema>) {
    const current = await this.prisma.notes.findFirst({ where: { id, user_id: userId } });
    if (!current) throw AppError.notFound('Note', id);
    const privacy = dto.privacy_level ?? current.privacy_level;
    const previousPlain = this.crypto.isEncrypted(current.content) ? this.crypto.decrypt(current.content) : current.content;
    const plainContent = dto.content ?? previousPlain;
    const content = privacy === 'PRIVATE' ? this.crypto.encrypt(plainContent) : plainContent;

    // Change history (N-001..N-008): an edit that changes the readable title or
    // text keeps the previous state. A privacy flip alone re-encrypts the same
    // text, so it is not an edit of the note's content.
    const contentChanged = dto.content !== undefined && dto.content !== previousPlain;
    const titleChanged = dto.title !== undefined && (dto.title ?? null) !== (current.title ?? null);
    const recordRevision = contentChanged || titleChanged;

    // PRIVATE is absolute: a note can never be private *and* AI-enabled, whatever
    // the caller sends. The gate checks PRIVATE first today, but leaving a row in
    // that state is a leak waiting for the next refactor.
    const aiAnalysisEnabled =
      privacy === 'PRIVATE'
        ? false
        : dto.ai_analysis_enabled !== undefined
          ? dto.ai_analysis_enabled
          : dto.privacy_level !== undefined
            ? true
            : undefined;

    const updated = await this.prisma.$transaction(async (tx) => {
      if (recordRevision) {
        await tx.note_revisions.create({
          data: {
            note_id: id,
            user_id: userId,
            title: current.title,
            content: current.content,
            privacy_level: current.privacy_level,
            template_type: current.template_type,
          },
        });
        // Bounded history: keep the newest MAX_NOTE_REVISIONS per note.
        const stale = await tx.note_revisions.findMany({
          where: { note_id: id },
          orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
          skip: MAX_NOTE_REVISIONS,
          select: { id: true },
        });
        if (stale.length) {
          await tx.note_revisions.deleteMany({ where: { id: { in: stale.map((r) => r.id) } } });
        }
      }
      const n = await tx.notes.update({
        where: { id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.content !== undefined || privacy !== current.privacy_level ? { content } : {}),
          ...(dto.template_type !== undefined ? { template_type: dto.template_type } : {}),
          ...(dto.folder_id !== undefined ? { folder_id: dto.folder_id } : {}),
          ...(dto.privacy_level !== undefined ? { privacy_level: dto.privacy_level } : {}),
          ...(aiAnalysisEnabled !== undefined ? { ai_analysis_enabled: aiAnalysisEnabled } : {}),
          ...(dto.is_pinned !== undefined ? { is_pinned: dto.is_pinned } : {}),
        },
      });
      // Privacy rule (Notes v1.0): switching to PRIVATE drops any stored AI analysis.
      if (dto.privacy_level === 'PRIVATE') {
        await tx.note_ai_analysis.deleteMany({ where: { note_id: id } });
      }
      return n;
    });
    await this.labels.replaceMany(userId, dto.label_ids, 'NOTE', id);
    return this.get(userId, updated.id);
  }

  /** Change history of one note, newest first (N-001..N-008). */
  async listRevisions(userId: string, id: string, q: Record<string, string | undefined> = {}) {
    const note = await this.prisma.notes.findFirst({ where: { id, user_id: userId }, select: { id: true } });
    if (!note) throw AppError.notFound('Note', id);
    const limit = resolveLimit(q);
    const rows = await this.prisma.note_revisions.findMany({
      where: { note_id: id, user_id: userId },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const has_more = rows.length > limit;
    const page = has_more ? rows.slice(0, limit) : rows;
    return {
      data: page.map((r) => ({
        ...r,
        content: this.crypto.isEncrypted(r.content) ? this.crypto.decrypt(r.content) : r.content,
      })),
      meta: { pagination: { has_more, limit } },
    };
  }

  /**
   * Restore a previous state. The current state is recorded as a revision by
   * `update()`, so a restore is itself undoable. The note's current privacy
   * level is kept — restoring text must not silently downgrade privacy.
   */
  async restoreRevision(userId: string, id: string, revisionId: string) {
    const note = await this.prisma.notes.findFirst({ where: { id, user_id: userId }, select: { id: true } });
    if (!note) throw AppError.notFound('Note', id);
    const revision = await this.prisma.note_revisions.findFirst({ where: { id: revisionId, note_id: id, user_id: userId } });
    if (!revision) throw AppError.notFound('NoteRevision', revisionId);
    const content = this.crypto.isEncrypted(revision.content) ? this.crypto.decrypt(revision.content) : revision.content;
    return this.update(userId, id, { title: revision.title, content });
  }

  /** Archive or re-file a selection in one statement. */
  async bulk(userId: string, dto: z.infer<typeof NoteBulkSchema>) {
    const ids = [...new Set(dto.ids)];
    if (dto.action === 'delete') {
      const { count } = await this.prisma.notes.updateMany({
        where: { id: { in: ids }, user_id: userId, archived_at: null },
        data: { archived_at: new Date() },
      });
      return { action: 'delete' as const, requested: ids.length, affected: count };
    }

    const folderId = dto.folder_id ?? null;
    if (folderId) {
      // A folder from another account must not become a destination.
      const folder = await this.prisma.note_folders.findFirst({ where: { id: folderId, user_id: userId } });
      if (!folder) throw AppError.notFound('NoteFolder', folderId);
    }
    const { count } = await this.prisma.notes.updateMany({
      where: { id: { in: ids }, user_id: userId, archived_at: null },
      data: { folder_id: folderId },
    });
    return { action: 'folder' as const, folder_id: folderId, requested: ids.length, affected: count };
  }

  async remove(userId: string, id: string) {
    const note = await this.prisma.notes.findFirst({ where: { id, user_id: userId } });
    if (!note) throw AppError.notFound('Note', id);
    await this.prisma.notes.update({ where: { id }, data: { archived_at: new Date() } });
    return { deleted: true };
  }

  async search(userId: string, q: string) {
    if (!q?.trim()) return [];
    // Private notes are never included in text search (content is encrypted at rest).
    const rows = await this.prisma.$queryRaw<
      Array<{ id: string; title: string | null; content: string; sim: number }>
    >`
      SELECT id, title, content, similarity(content, ${q}) AS sim
      FROM notes
      WHERE user_id = ${userId}::uuid
        AND archived_at IS NULL
        AND privacy_level <> 'PRIVATE'
        AND (content ILIKE '%' || ${q} || '%' OR title ILIKE '%' || ${q} || '%' OR content % ${q})
      ORDER BY sim DESC, created_at DESC
      LIMIT 30
    `;
    return rows.map((r) => ({
      note_id: r.id,
      title: r.title,
      snippet: this.snippet(r.content, q),
      confidence: r.sim ?? null,
    }));
  }

  async convertToTask(userId: string, id: string, dto: z.infer<typeof ConvertToTaskSchema>) {
    const note = await this.get(userId, id);
    const task = await this.tasks.create(userId, {
      title: dto.title ?? this.extractTitle(dto.selected_text) ?? note.title ?? 'تسک از یادداشت',
      description: dto.selected_text,
    });
    await this.prisma.entity_relations.create({
      data: {
        relation_type: 'NOTE_TO_TASK',
        source_entity_type: 'NOTE',
        source_entity_id: id,
        target_entity_type: 'TASK',
        target_entity_id: task.id,
        relation_metadata: { selected_text: dto.selected_text },
      },
    });
    return { task, note_id: id };
  }

  async convertAndSchedule(userId: string, id: string, dto: z.infer<typeof ConvertAndScheduleSchema>) {
    const note = await this.get(userId, id);
    const task = await this.tasks.create(userId, { title: dto.task_title, description: `از یادداشت: ${note.title ?? ''}` });
    const scheduled = await this.tasks.schedule(userId, task.id, {
      calendar_id: dto.calendar_id,
      start_at: dto.start_at,
      end_at: dto.end_at,
    });
    await this.prisma.entity_relations.create({
      data: {
        relation_type: 'NOTE_TO_TASK',
        source_entity_type: 'NOTE',
        source_entity_id: id,
        target_entity_type: 'TASK',
        target_entity_id: task.id,
        relation_metadata: { converted_and_scheduled: true },
      },
    });
    return scheduled;
  }

  // ---------- Folders ----------
  listFolders(userId: string) {
    return this.prisma.note_folders.findMany({ where: { user_id: userId }, orderBy: { created_at: 'asc' } });
  }

  /**
   * Delete a folder without losing what is in it: its notes and sub-folders move
   * to "no folder" / the root in the same transaction. A folder is a place to put
   * things, not a container that owns them.
   */
  async deleteFolder(userId: string, folderId: string) {
    const folder = await this.prisma.note_folders.findFirst({ where: { id: folderId, user_id: userId } });
    if (!folder) throw AppError.notFound('NoteFolder', folderId);

    return this.prisma.$transaction(async (tx) => {
      const moved = await tx.notes.updateMany({ where: { user_id: userId, folder_id: folderId }, data: { folder_id: null } });
      await tx.note_folders.updateMany({ where: { user_id: userId, parent_folder_id: folderId }, data: { parent_folder_id: null } });
      await tx.note_folders.delete({ where: { id: folderId } });
      return { deleted: true, notes_moved: moved.count };
    });
  }

  createFolder(userId: string, dto: z.infer<typeof FolderCreateSchema>) {
    return this.prisma.note_folders.create({
      data: { user_id: userId, name: dto.name, parent_folder_id: dto.parent_folder_id ?? null },
    });
  }

  /**
   * Files a note under a calendar block: an explicit `block_id` wins (null
   * detaches), otherwise the block covering `scheduled_at` is used.
   */
  private async applyBlock(
    userId: string,
    noteId: string,
    dto: { block_id?: string | null; scheduled_at?: Date | null },
  ) {
    if (dto.block_id !== undefined) {
      if (dto.block_id === null) {
        await this.prisma.entity_relations.deleteMany({
          where: { relation_type: 'CALENDAR_TO_NOTE', target_entity_type: 'NOTE', target_entity_id: noteId },
        });
        return;
      }
      await this.calendar.attachItem(userId, dto.block_id, 'NOTE', noteId);
      return;
    }
    if (dto.scheduled_at) await this.calendar.attachNoteByTime(userId, noteId, dto.scheduled_at);
  }

  private async ensureDailyFolder(userId: string) {
    const existing = await this.prisma.note_folders.findFirst({ where: { user_id: userId, name: 'یادداشت‌های روزانه' } });
    if (existing) return existing;
    return this.prisma.note_folders.create({ data: { user_id: userId, name: 'یادداشت‌های روزانه' } });
  }

  // ---------- Daily note (F15) ----------
  async daily(userId: string, date: string) {
    if (!this.isDateKey(date)) throw AppError.validation('date must be a valid YYYY-MM-DD calendar date', { date });
    const folder = await this.ensureDailyFolder(userId);
    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { locale: true } });
    const title = this.dailyTitle(date, user?.locale);
    // Notes written before the title followed the account calendar kept the ISO
    // key («یادداشت روزانه 2026-12-22»); match both so opening today's note does
    // not create a second one beside it.
    const legacyTitle = `یادداشت روزانه ${date}`;
    const existing = await this.prisma.notes.findFirst({
      where: { user_id: userId, folder_id: folder.id, title: { in: [...new Set([title, legacyTitle])] } },
    });
    if (existing) {
      // Asking for today's note is a request to work on it. If the note was archived
      // earlier, returning it archived is a dead end: the list hides it, so the user
      // sees "no note" after the server just said it exists.
      if (existing.archived_at) {
        await this.prisma.notes.update({ where: { id: existing.id }, data: { archived_at: null } });
      }
      return this.get(userId, existing.id);
    }
    const created = await this.prisma.notes.create({
      data: {
        user_id: userId,
        title,
        content: `# ${title}\n\n## امروز\n\n## یادداشت‌های آزاد\n`,
        template_type: 'JOURNAL',
        folder_id: folder.id,
        privacy_level: 'PUBLIC',
      },
    });
    return this.get(userId, created.id);
  }

  // ---------- Links ----------
  async createLink(userId: string, id: string, dto: z.infer<typeof NoteLinkSchema>) {
    await this.get(userId, id);
    await this.get(userId, dto.target_note_id);
    if (id === dto.target_note_id) throw AppError.validation('A note cannot link to itself');
    return this.prisma.note_links.create({
      data: { source_note_id: id, target_note_id: dto.target_note_id, link_type: dto.link_type ?? null },
    });
  }

  // ---------- Attachments ----------
  async listAttachments(userId: string, noteId: string) {
    await this.get(userId, noteId);
    return this.prisma.attachments.findMany({ where: { user_id: userId, note_id: noteId }, orderBy: { created_at: 'desc' } });
  }

  async addAttachment(userId: string, noteId: string, file: { originalname: string; mimetype: string; size: number; path: string; filename: string }) {
    await this.get(userId, noteId);
    const kind: attachment_kind = file.mimetype.startsWith('image/')
      ? 'IMAGE'
      : file.mimetype.startsWith('audio/')
        ? 'AUDIO'
        : 'FILE';
    return this.prisma.attachments.create({
      data: {
        user_id: userId,
        note_id: noteId,
        file_name: file.originalname,
        file_type: kind,
        file_size: file.size,
        storage_path: file.path,
        mime_type: file.mimetype,
      },
    });
  }

  async removeAttachment(userId: string, attachmentId: string) {
    const att = await this.prisma.attachments.findFirst({ where: { id: attachmentId, user_id: userId } });
    if (!att) throw AppError.notFound('Attachment', attachmentId);
    await this.prisma.attachments.delete({ where: { id: attachmentId } });
    // Best-effort file cleanup; never unlink outside the configured storage root.
    const storageRoot = resolvePath(process.env.STORAGE_DIR ?? resolvePath(process.cwd(), 'var', 'uploads'));
    const filePath = resolvePath(att.storage_path);
    if (filePath.startsWith(storageRoot + sep)) {
      await unlink(filePath).catch(() => undefined);
    }
    return { deleted: true, storage_path: att.storage_path };
  }

  // ---------- Helpers ----------
  private extractTitle(content: string): string {
    const first = content.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? 'یادداشت';
    return first.length > 120 ? `${first.slice(0, 117)}...` : first;
  }

  /**
   * A preview, not the source: markdown markers out and whitespace collapsed so
   * the list reads «یادداشت روزانه ۱ دی ۱۴۰۵ امروز …» instead of «# یادداشت … ##».
   */
  private plain(content: string): string {
    return content
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`([^`]*)`/g, '$1')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/^\s{0,3}#{1,6}\s+/gm, '')
      .replace(/^\s{0,3}>\s?/gm, '')
      .replace(/^\s{0,3}[-*+]\s+/gm, '')
      .replace(/(\*\*|__)(.*?)\1/g, '$2')
      .replace(/(\*|_)(.*?)\1/g, '$2')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private snippet(content: string, q: string): string {
    const text = this.plain(content);
    const idx = text.toLowerCase().indexOf(q.toLowerCase());
    if (idx < 0) return text.slice(0, 160);
    const start = Math.max(0, idx - 60);
    return `${start > 0 ? '…' : ''}${text.slice(start, idx + q.length + 100)}…`;
  }

  /**
   * The title a daily note carries: the account's own calendar for Persian
   * («یادداشت روزانه ۱ دی ۱۴۰۵»), the ISO key otherwise. The note title is read
   * by a person; «2026-12-22» beside a Jalali calendar was the last Gregorian
   * date left on the screen.
   */
  private dailyTitle(dateKey: string, locale: string | null | undefined): string {
    if ((locale ?? 'fa') === 'fa') {
      try {
        const [year, month, day] = dateKey.split('-').map(Number);
        const label = new Intl.DateTimeFormat('fa-IR', { day: 'numeric', month: 'long', year: 'numeric' }).format(
          new Date(Date.UTC(year, month - 1, day, 12)),
        );
        return `یادداشت روزانه ${label}`;
      } catch {
        // A broken Intl must not fail a note; the ISO key is still a title.
      }
    }
    return `یادداشت روزانه ${dateKey}`;
  }

  private async todayDailyTitle(userId: string): Promise<string> {
    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { locale: true, timezone: true } });
    return this.dailyTitle(this.dateKeyIn(user?.timezone), user?.locale);
  }

  /** True only for real calendar dates in YYYY-MM-DD form (rejects 2026-02-31). */
  private isDateKey(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }

  /** Today's date key in the given timezone, not the server's UTC day. */
  private dateKeyIn(timeZone: string | null | undefined): string {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
      const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
      return `${get('year')}-${get('month')}-${get('day')}`;
    } catch {
      return new Date().toISOString().slice(0, 10);
    }
  }

  /** Today's date key in the user's timezone (users.timezone). */
  async todayKeyFor(userId: string): Promise<string> {
    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { timezone: true } });
    return this.dateKeyIn(user?.timezone);
  }
}

/**
 * Rows that come after the cursor under (is_pinned desc, created_at desc, id desc).
 */
function afterNoteCursor(cursor: { pinned: boolean; created_at: string; id: string }): Prisma.notesWhereInput {
  const created = new Date(cursor.created_at);
  // Same millisecond bucket (see afterTaskCursor in tasks.service.ts): Postgres
  // keeps microseconds, the cursor carries milliseconds.
  const sameBucket = { gte: created, lt: new Date(created.getTime() + 1) };
  if (cursor.pinned) {
    return {
      OR: [
        { is_pinned: true, created_at: { lt: created } },
        { is_pinned: true, created_at: sameBucket, id: { lt: cursor.id } },
        { is_pinned: false },
      ],
    };
  }
  return {
    is_pinned: false,
    OR: [
      { created_at: { lt: created } },
      { created_at: sameBucket, id: { lt: cursor.id } },
    ],
  };
}
