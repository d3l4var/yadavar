import { LabelsService } from './labels.service';
import { CaptureService } from '../capture/capture.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { prismaMock, resetPrismaMock, PrismaMock } from '../../test/helpers/prisma-mock';

/** Unit tests for LabelsService — Testing & QA Strategy §5.3 (label assignment). */
describe('LabelsService', () => {
  let service: LabelsService;
  let prisma: PrismaMock;

  const USER = '11111111-1111-1111-1111-111111111111';
  const LABEL = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const ENTITY = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

  beforeEach(() => {
    prisma = prismaMock();
    service = new LabelsService(prisma as never);
  });

  afterEach(() => resetPrismaMock(prisma));

  it('creates a label scoped to the caller', async () => {
    prisma.labels.create.mockImplementation(async ({ data }: any) => ({ id: LABEL, ...data }));

    await service.create(USER, { name: 'کاری', family: 'CONTEXT' });

    expect(prisma.labels.create.mock.calls[0][0].data).toMatchObject({ user_id: USER, name: 'کاری', family: 'CONTEXT' });
  });

  it('assigns a label to an entity once — a repeat assignment is a no-op', async () => {
    prisma.labels.findFirst.mockResolvedValue({ id: LABEL, user_id: USER });
    prisma.label_relations.findFirst.mockResolvedValue({ id: 'rel-1' });

    await service.assign(USER, LABEL, 'TASK', ENTITY);

    expect(prisma.label_relations.create).not.toHaveBeenCalled();
  });

  it('creates the relation when the entity is not labelled yet', async () => {
    prisma.labels.findFirst.mockResolvedValue({ id: LABEL, user_id: USER });
    prisma.label_relations.findFirst.mockResolvedValue(null);
    prisma.label_relations.create.mockResolvedValue({ id: 'rel-2' });

    await service.assign(USER, LABEL, 'NOTE', ENTITY);

    expect(prisma.label_relations.create).toHaveBeenCalledWith({
      data: { label_id: LABEL, entity_type: 'NOTE', entity_id: ENTITY },
    });
  });

  it('rejects assigning a label the caller does not own', async () => {
    prisma.labels.findFirst.mockResolvedValue(null);
    await expect(service.assign(USER, LABEL, 'TASK', ENTITY)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('assignMany refuses ids that are not all owned by the caller', async () => {
    prisma.labels.findMany.mockResolvedValue([{ id: LABEL }]);
    await expect(service.assignMany(USER, [LABEL, 'dddddddd-dddd-dddd-dddd-dddddddddddd'], 'TASK', ENTITY)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('labelsFor groups relations by entity id', async () => {
    prisma.label_relations.findMany.mockResolvedValue([
      { entity_id: ENTITY, labels: { id: LABEL, name: 'کاری' } },
      { entity_id: ENTITY, labels: { id: 'other', name: 'خانه' } },
    ]);

    const map = await service.labelsFor('TASK', [ENTITY]);

    expect(map.get(ENTITY)).toHaveLength(2);
  });
});

/** Unit tests for CaptureService (F01 — Quick Capture type detection). */
describe('CaptureService', () => {
  let service: CaptureService;
  let tasks: { create: jest.Mock };
  let notes: { create: jest.Mock };

  const USER = '11111111-1111-1111-1111-111111111111';

  beforeEach(() => {
    tasks = { create: jest.fn().mockResolvedValue({ id: 'task-1', title: 'x', status: 'INBOX' }) };
    notes = { create: jest.fn().mockResolvedValue({ id: 'note-1', title: 'x' }) };
    service = new CaptureService(tasks as never, notes as never, prismaMock as never);
  });

  it('creates a task when the user says so', async () => {
    const result = await service.capture(USER, { content: 'تماس با مادر', suggested_type: 'task' });

    expect(result.entity_type).toBe('TASK');
    expect(tasks.create).toHaveBeenCalledWith(USER, expect.objectContaining({ title: 'تماس با مادر' }));
    expect(notes.create).not.toHaveBeenCalled();
  });

  it('creates a note when the user says so', async () => {
    const result = await service.capture(USER, { content: 'یک فکر', suggested_type: 'note' });

    expect(result.entity_type).toBe('NOTE');
    expect(notes.create).toHaveBeenCalledWith(USER, expect.objectContaining({ content: 'یک فکر', daily_note: true }));
  });

  it('auto-detects a short single line as a task', async () => {
    const result = await service.capture(USER, { content: 'خرید نان' });
    expect(result.entity_type).toBe('TASK');
  });

  it('auto-detects multi-line or long text as a note (low-risk default)', async () => {
    const multi = await service.capture(USER, { content: 'خط اول\nخط دوم' });
    const long = await service.capture(USER, { content: 'ا'.repeat(200) });

    expect(multi.entity_type).toBe('NOTE');
    expect(long.entity_type).toBe('NOTE');
  });

  it('keeps the whole multi-line text as the task description', async () => {
    await service.capture(USER, { content: 'کار اصلی\nجزئیات', suggested_type: 'task' });

    expect(tasks.create).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ title: 'کار اصلی', description: 'کار اصلی\nجزئیات' }),
    );
  });
});

/** Unit tests for CryptoService (Security Architecture — envelope encryption). */
describe('CryptoService', () => {
  const config = (values: Record<string, string | undefined>) => ({ get: (k: string) => values[k] }) as never;

  it('round-trips plaintext through AES-256-GCM', () => {
    const crypto = new CryptoService(config({ NOTES_ENCRYPTION_KEY: 'a'.repeat(64) }));
    const cipher = crypto.encrypt('محرمانه');

    expect(cipher.startsWith('enc:v1:')).toBe(true);
    expect(cipher).not.toContain('محرمانه');
    expect(crypto.decrypt(cipher)).toBe('محرمانه');
  });

  it('produces a different ciphertext for the same plaintext (random IV)', () => {
    const crypto = new CryptoService(config({ NOTES_ENCRYPTION_KEY: 'b'.repeat(64) }));
    expect(crypto.encrypt('x')).not.toBe(crypto.encrypt('x'));
  });

  it('passes through values that are not encrypted', () => {
    const crypto = new CryptoService(config({ NOTES_ENCRYPTION_KEY: 'c'.repeat(64) }));
    expect(crypto.decrypt('plain text')).toBe('plain text');
    expect(crypto.isEncrypted('plain text')).toBe(false);
  });

  it('fails to decrypt with a different key', () => {
    const a = new CryptoService(config({ NOTES_ENCRYPTION_KEY: 'd'.repeat(64) }));
    const b = new CryptoService(config({ NOTES_ENCRYPTION_KEY: 'e'.repeat(64) }));
    expect(() => b.decrypt(a.encrypt('secret'))).toThrow();
  });
});
