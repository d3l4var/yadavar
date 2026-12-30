import { NotesService } from './notes.service';
import { decodeCursor, encodeCursor } from '../common/pagination';
import { prismaMock, resetPrismaMock, PrismaMock } from '../../test/helpers/prisma-mock';

/** Unit tests for NotesService — Testing & QA Strategy §5.3 (Notes Service). */
describe('NotesService', () => {
  let service: NotesService;
  let prisma: PrismaMock;
  let labels: { labelsFor: jest.Mock; assignMany: jest.Mock };
  let crypto: { encrypt: jest.Mock; decrypt: jest.Mock; isEncrypted: jest.Mock };
  let calendar: { createEntry: jest.Mock; getEntry: jest.Mock; attachItem: jest.Mock; attachNoteByTime: jest.Mock };
  let tasks: { create: jest.Mock };

  const USER = '11111111-1111-1111-1111-111111111111';
  const NOTE = '55555555-5555-5555-5555-555555555555';

  beforeEach(() => {
    prisma = prismaMock();
    labels = { labelsFor: jest.fn().mockResolvedValue(new Map()), assignMany: jest.fn().mockResolvedValue(undefined) };
    crypto = {
      encrypt: jest.fn((v: string) => `enc:v1:stub:${v}`),
      decrypt: jest.fn((v: string) => v.replace('enc:v1:stub:', '')),
      isEncrypted: jest.fn((v: string) => typeof v === 'string' && v.startsWith('enc:v1:')),
    };
    calendar = { createEntry: jest.fn(), getEntry: jest.fn(), attachItem: jest.fn(), attachNoteByTime: jest.fn() };
    tasks = { create: jest.fn() };
    prisma.entity_relations.findMany.mockResolvedValue([]);
    prisma.calendar_entries.findMany.mockResolvedValue([]);
    service = new NotesService(prisma as never, labels as never, crypto as never, calendar as never, tasks as never, { emit: jest.fn() } as never);
  });

  afterEach(() => resetPrismaMock(prisma));

  describe('create — content-only capture (F01/F15)', () => {
    it('accepts content alone and derives the title from the first line', async () => {
      prisma.notes.create.mockImplementation(async ({ data }: any) => ({ id: NOTE, ...data }));
      prisma.notes.findFirst.mockImplementation(async () => ({ id: NOTE, title: 'خط اول', content: 'خط اول\nخط دوم', privacy_level: 'PUBLIC' }));
      prisma.note_links.findMany.mockResolvedValue([]);
      prisma.attachments.findMany.mockResolvedValue([]);

      const note = await service.create(USER, { content: 'خط اول\nخط دوم' });

      expect(note.title).toBe('خط اول');
      expect(prisma.notes.create.mock.calls[0][0].data).toMatchObject({
        user_id: USER,
        content: 'خط اول\nخط دوم',
        privacy_level: 'PUBLIC',
        ai_analysis_enabled: true,
      });
    });

    it('encrypts content and disables AI analysis for PRIVATE notes', async () => {
      prisma.notes.create.mockImplementation(async ({ data }: any) => ({ id: NOTE, ...data }));
      prisma.notes.findFirst.mockImplementation(async () => ({ id: NOTE, title: 'x', content: 'enc:v1:stub:محرمانه', privacy_level: 'PRIVATE' }));
      prisma.note_links.findMany.mockResolvedValue([]);
      prisma.attachments.findMany.mockResolvedValue([]);

      await service.create(USER, { content: 'محرمانه', privacy_level: 'PRIVATE' });

      expect(crypto.encrypt).toHaveBeenCalledWith('محرمانه');
      const data = prisma.notes.create.mock.calls[0][0].data;
      expect(data.content).toBe('enc:v1:stub:محرمانه');
      expect(data.ai_analysis_enabled).toBe(false);
    });

    it('files a daily note in the daily folder with the JOURNAL template', async () => {
      prisma.note_folders.findFirst.mockResolvedValue({ id: 'folder-daily', name: 'یادداشت‌های روزانه' });
      prisma.notes.create.mockImplementation(async ({ data }: any) => ({ id: NOTE, ...data }));
      prisma.notes.findFirst.mockImplementation(async () => ({ id: NOTE, title: 'روزانه', content: 'متن' }));
      prisma.note_links.findMany.mockResolvedValue([]);
      prisma.attachments.findMany.mockResolvedValue([]);

      await service.create(USER, { content: 'متن', daily_note: true });

      const data = prisma.notes.create.mock.calls[0][0].data;
      expect(data.template_type).toBe('JOURNAL');
      expect(data.folder_id).toBe('folder-daily');
    });
  });

  describe('search', () => {
    it('returns an empty list for a blank query without hitting the database', async () => {
      await expect(service.search(USER, '   ')).resolves.toEqual([]);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('excludes PRIVATE notes from full-text search', async () => {
      prisma.$queryRaw.mockResolvedValue([{ id: NOTE, title: 'یادداشت', content: 'متن آزمون', sim: 0.9 }]);

      const rows = await service.search(USER, 'آزمون');

      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ note_id: NOTE, title: 'یادداشت' });
      // the SQL template is passed as a tagged template; its text must filter private notes
      const sql = (prisma.$queryRaw.mock.calls[0][0] as unknown as string[]).join('?');
      expect(sql).toContain("privacy_level <> 'PRIVATE'");
    });
  });

  describe('convertToTask (F16 — Convert & Schedule)', () => {
    it('creates a task and a NOTE_TO_TASK relation in one call', async () => {
      prisma.notes.findFirst.mockResolvedValue({ id: NOTE, title: 'یادداشت', content: 'متن', privacy_level: 'PUBLIC' });
      prisma.note_links.findMany.mockResolvedValue([]);
      prisma.attachments.findMany.mockResolvedValue([]);
      tasks.create.mockResolvedValue({ id: 'task-1', title: 'خرید شیر' });
      prisma.entity_relations.create.mockResolvedValue({ id: 'rel-1' });

      const result = await service.convertToTask(USER, NOTE, { selected_text: 'خرید شیر' });

      expect(tasks.create).toHaveBeenCalledWith(USER, expect.objectContaining({ title: 'خرید شیر' }));
      expect(prisma.entity_relations.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          relation_type: 'NOTE_TO_TASK',
          source_entity_id: NOTE,
          target_entity_id: 'task-1',
        }),
      });
      expect(result).toEqual({ task: { id: 'task-1', title: 'خرید شیر' }, note_id: NOTE });
    });
  });

  describe('daily note titles and search snippets (read by a person)', () => {
    it('titles a daily note with the Jalali date for a Persian account', async () => {
      let created: Record<string, unknown> | null = null;
      prisma.note_folders.findFirst.mockResolvedValue({ id: 'folder-daily', name: 'یادداشت‌های روزانه' });
      prisma.users.findUnique.mockResolvedValue({ locale: 'fa', timezone: 'Asia/Tehran' });
      prisma.notes.findFirst.mockImplementation(async (args: any) => (args?.where?.title ? null : created));
      prisma.notes.create.mockImplementation(async ({ data }: any) => {
        created = { id: NOTE, privacy_level: 'PUBLIC', ...data };
        return created;
      });
      prisma.note_links.findMany.mockResolvedValue([]);
      prisma.attachments.findMany.mockResolvedValue([]);
      prisma.entity_relations.findMany.mockResolvedValue([]);
      prisma.calendar_entries.findMany.mockResolvedValue([]);

      await service.daily(USER, '2026-12-22');

      const title = String(prisma.notes.create.mock.calls[0][0].data.title);
      expect(title).toContain('یادداشت روزانه');
      expect(title).toContain('دی');
      expect(title).not.toContain('2026');
    });

    it('still finds the note written under the old ISO title instead of making a twin', async () => {
      prisma.note_folders.findFirst.mockResolvedValue({ id: 'folder-daily', name: 'یادداشت‌های روزانه' });
      prisma.users.findUnique.mockResolvedValue({ locale: 'fa', timezone: 'Asia/Tehran' });
      prisma.notes.findFirst.mockResolvedValue(null);

      await service.daily(USER, '2026-12-22').catch(() => undefined);

      const titles = prisma.notes.findFirst.mock.calls[0][0].where.title.in as string[];
      expect(titles).toEqual(expect.arrayContaining(['یادداشت روزانه 2026-12-22']));
      expect(titles.some((t) => t.includes('دی'))).toBe(true);
    });

    it('strips markdown markers out of the search snippet', async () => {
      prisma.$queryRaw.mockResolvedValue([
        { id: NOTE, title: 'یادداشت', content: '# یادداشت روزانه\n\n## امروز\n\n**آزمون** متن با [پیوند](https://x.test) و `کد`', sim: 0.8 },
      ]);

      const rows = await service.search(USER, 'آزمون');

      expect(rows[0].snippet).not.toMatch(/[#`*]|https?:/);
      expect(rows[0].snippet).toContain('آزمون');
      expect(rows[0].snippet).toContain('پیوند');
    });
  });

  describe('list — keyset pagination (#123 P2)', () => {
    const row = (id: string, pinned: boolean, created: string) => ({
      id,
      title: id,
      content: 'x',
      privacy_level: 'STANDARD',
      is_pinned: pinned,
      created_at: new Date(created),
    });

    it('returns has_more and a cursor when the page is full', async () => {
      prisma.notes.findMany.mockResolvedValue([
        row('a', true, '2026-12-30T10:00:00Z'),
        row('b', false, '2026-12-30T09:00:00Z'),
        row('c', false, '2026-12-30T08:00:00Z'),
      ]);

      const page = await service.list(USER, { limit: '2' });

      expect(page.data).toHaveLength(2);
      expect(page.meta.pagination.has_more).toBe(true);
      expect(decodeCursor(page.meta.pagination.cursor)).toEqual({
        pinned: false,
        created_at: '2026-12-30T09:00:00.000Z',
        id: 'b',
      });
    });

    it('orders pinned first with an id tie-break and asks for rows after the cursor', async () => {
      prisma.notes.findMany.mockResolvedValue([]);
      const cursor = encodeCursor({ pinned: true, created_at: '2026-12-30T09:00:00.000Z', id: 'b' });

      const page = await service.list(USER, { cursor });

      expect(page.meta.pagination).toEqual({ cursor: null, has_more: false, total_estimate: null });
      expect(prisma.notes.findMany.mock.calls[0][0].orderBy).toEqual([
        { is_pinned: 'desc' },
        { created_at: 'desc' },
        { id: 'desc' },
      ]);
      expect(prisma.notes.findMany.mock.calls[0][0].where.AND[1].OR).toContainEqual({ is_pinned: false });
    });
  });
});