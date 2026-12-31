import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ResponseInterceptor } from '../src/common/http/response.interceptor';
import { AllExceptionsFilter } from '../src/common/http/all-exceptions.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';

/**
 * N-001..N-008 — note change history on a real PostgreSQL.
 *
 * An edit that changes title or content keeps the previous state; a metadata
 * edit does not. Restoring an old state records the current one first, so a
 * restore is itself undoable. PRIVATE text stays encrypted in the history too.
 */
describe('Note change history (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: any;
  let token = '';
  let otherToken = '';

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const email = `e2e-note-history-${Date.now()}@yadavar.test`;
  const otherEmail = `e2e-note-history-other-${Date.now()}@yadavar.test`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    http = app.getHttpServer();
    prisma = app.get(PrismaService);

    const reg = await request(http)
      .post('/api/v1/auth/register')
      .send({ email, password: 'Passw0rd!123', display_name: 'History', timezone: 'Asia/Tehran' })
      .expect(201);
    token = reg.body.data.access_token;

    const other = await request(http)
      .post('/api/v1/auth/register')
      .send({ email: otherEmail, password: 'Passw0rd!123', display_name: 'Other', timezone: 'Asia/Tehran' })
      .expect(201);
    otherToken = other.body.data.access_token;
  });

  afterAll(async () => {
    await prisma.users.deleteMany({ where: { email: { in: [email, otherEmail] } } });
    await app.close();
  });

  it('records the previous state on edit, lists newest first, and restores', async () => {
    const created = await request(http)
      .post('/api/v1/notes')
      .set(auth())
      .send({ title: 'عنوان اول', content: 'متن اول' })
      .expect(201);
    const id = created.body.data.id as string;

    // Nothing to show before the first edit.
    const empty = await request(http).get(`/api/v1/notes/${id}/revisions`).set(auth()).expect(200);
    expect(empty.body.data).toHaveLength(0);

    await request(http).patch(`/api/v1/notes/${id}`).set(auth()).send({ content: 'متن دوم' }).expect(200);
    await request(http).patch(`/api/v1/notes/${id}`).set(auth()).send({ title: 'عنوان دوم' }).expect(200);
    // A metadata-only edit is not a content change and must not add history.
    await request(http).patch(`/api/v1/notes/${id}`).set(auth()).send({ is_pinned: true }).expect(200);

    const listed = await request(http).get(`/api/v1/notes/${id}/revisions`).set(auth()).expect(200);
    expect(listed.body.data).toHaveLength(2);
    expect(listed.body.data[0]).toMatchObject({ title: 'عنوان اول', content: 'متن دوم' });
    expect(listed.body.data[1]).toMatchObject({ title: 'عنوان اول', content: 'متن اول' });

    // Restore the oldest state: the current one is recorded first.
    const oldest = listed.body.data[1].id as string;
    const restored = await request(http).post(`/api/v1/notes/${id}/revisions/${oldest}/restore`).set(auth()).send({}).expect(201);
    expect(restored.body.data).toMatchObject({ title: 'عنوان اول', content: 'متن اول' });

    const after = await request(http).get(`/api/v1/notes/${id}/revisions`).set(auth()).expect(200);
    expect(after.body.data).toHaveLength(3);
    expect(after.body.data[0]).toMatchObject({ title: 'عنوان دوم', content: 'متن دوم' });
  });

  it('keeps PRIVATE revision text encrypted at rest', async () => {
    const created = await request(http)
      .post('/api/v1/notes')
      .set(auth())
      .send({ title: 'خصوصی', content: 'محرمانهٔ اول', privacy_level: 'PRIVATE' })
      .expect(201);
    const id = created.body.data.id as string;

    await request(http)
      .patch(`/api/v1/notes/${id}`)
      .set(auth())
      .send({ content: 'محرمانهٔ دوم', privacy_level: 'PRIVATE' })
      .expect(200);

    const row = await prisma.note_revisions.findFirst({ where: { note_id: id } });
    expect(row).toBeTruthy();
    expect(row!.content).not.toContain('محرمانهٔ اول');
    expect(row!.content.startsWith('enc:')).toBe(true);
    expect(row!.privacy_level).toBe('PRIVATE');

    // The owner still reads it as plaintext through the API.
    const listed = await request(http).get(`/api/v1/notes/${id}/revisions`).set(auth()).expect(200);
    expect(listed.body.data[0].content).toBe('محرمانهٔ اول');
  });

  it("answers 404 for another account's note and 400 for a malformed id", async () => {
    const created = await request(http)
      .post('/api/v1/notes')
      .set(auth())
      .send({ title: 'مال من', content: 'متن' })
      .expect(201);
    const id = created.body.data.id as string;
    await request(http).patch(`/api/v1/notes/${id}`).set(auth()).send({ content: 'متن دوم' }).expect(200);
    const rev = await prisma.note_revisions.findFirst({ where: { note_id: id } });

    await request(http)
      .get(`/api/v1/notes/${id}/revisions`)
      .set({ Authorization: `Bearer ${otherToken}` })
      .expect(404);
    await request(http)
      .post(`/api/v1/notes/${id}/revisions/${rev!.id}/restore`)
      .set({ Authorization: `Bearer ${otherToken}` })
      .send({})
      .expect(404);
    await request(http).get('/api/v1/notes/not-a-uuid/revisions').set(auth()).expect(400);
  });
});
