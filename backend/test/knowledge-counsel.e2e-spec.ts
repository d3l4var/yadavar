import { createServer, type Server } from 'node:http';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ResponseInterceptor } from '../src/common/http/response.interceptor';
import { AllExceptionsFilter } from '../src/common/http/all-exceptions.filter';
import { PrismaService } from '../src/common/prisma/prisma.service';

/**
 * W12 — counsel with the knowledge base, and without it, on a real PostgreSQL.
 *
 * The provider is a local stub (BYOK): the test owns the model's answer, so the
 * contract is exact rather than deployment-dependent. What it proves:
 *
 *   * with a matching active entry, the retrieved entry reaches the model's
 *     prompt (the stub sees its title), the answer is the model's (`engine: llm`)
 *     and `sources` names the entry;
 *   * with the entry deactivated, the same turn still answers from the model —
 *     but with no sources and no entry text in the prompt.
 */
describe('Counsel with and without the knowledge base (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let http: any;
  let token = '';
  let userId = '';
  let entryId = '';
  let stub: Server;
  let stubUrl = '';
  let lastPrompt = '';

  const KEY = 'test-key-0123456789';
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const email = `e2e-kb-counsel-${Date.now()}@yadavar.test`;
  const question = 'خسته‌ام، نمی‌تونم ادامه بدم';
  const entryTitle = `الگوی خستگی ${Date.now()}`;

  beforeAll(async () => {
    stub = createServer((req, res) => {
      if (req.headers.authorization !== `Bearer ${KEY}`) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'bad key' } }));
        return;
      }
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'stub-large' }] }));
        return;
      }
      if (req.url === '/v1/chat/completions') {
        let raw = '';
        req.on('data', (chunk) => (raw += chunk));
        req.on('end', () => {
          const body = JSON.parse(raw) as { messages?: Array<{ content?: string }> };
          const user = body.messages?.[1]?.content ?? '';
          // The planner asks for a tool choice as JSON; the counsel call asks
          // for prose. Anything else is the stub's business to refuse.
          const isPlanner = user.includes('"tools"');
          if (!isPlanner) lastPrompt = user;
          const content = isPlanner ? JSON.stringify({ tool: 'tasks.list', input: {} }) : 'یک کار کوچک بردار و بقیه را برای بعد بگذار.';
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 12 } }));
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => stub.listen(0, '127.0.0.1', resolve));
    const address = stub.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    stubUrl = `http://127.0.0.1:${port}/v1`;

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
      .send({ email, password: 'Passw0rd!123', display_name: 'KB Counsel', timezone: 'Asia/Tehran' })
      .expect(201);
    token = reg.body.data.access_token;
    userId = reg.body.data.user.id;
  });

  afterAll(async () => {
    delete process.env.KNOWLEDGE_ADMIN_EMAILS;
    await prisma.knowledge_entries.deleteMany({ where: { source_ref: 'e2e-kb-counsel' } });
    await prisma.users.deleteMany({ where: { email } });
    await new Promise<void>((resolve) => stub.close(() => resolve()));
    await app.close();
  });

  it('sends the retrieved entry to the model, and stops once it is deactivated', async () => {
    // Consent + the stub provider: the model's answer is the test's answer.
    await request(http).patch('/api/v1/ai/settings').set(auth()).send({ enabled: true }).expect(200);
    await request(http)
      .put('/api/v1/ai/provider')
      .set(auth())
      .send({ base_url: stubUrl, api_key: KEY, model: 'stub-large' })
      .expect(200);

    process.env.KNOWLEDGE_ADMIN_EMAILS = email;
    const created = await request(http)
      .post('/api/v1/knowledge/entries')
      .set(auth())
      .send({
        category: 'counsel_pattern',
        title: entryTitle,
        summary: 'خستگی نشانه شکست نیست',
        content: 'وقتی انرژی کم است، یک کار کوچک بردار و بقیه را رها کن.',
        // The exact tags a COUNSEL turn with a «خسته» emotion asks for.
        tags: ['emotional_support', 'non_punitive', 'reframing', 'fatigue', 'rest', 'energy_management'],
        source_type: 'product_research',
        source_ref: 'e2e-kb-counsel',
        confidence: 0.7,
      })
      .expect(201);
    entryId = created.body.data.id as string;

    // With the entry active: it reaches the prompt, the model answers, and the
    // sources name it.
    const withKb = await request(http)
      .post('/api/v1/agent/ask')
      .set(auth())
      .send({ question, locale: 'fa' })
      .expect(201);
    expect(withKb.body.data.intent).toBe('COUNSEL');
    expect(withKb.body.data.answer_engine).toBe('llm');
    expect(withKb.body.data.answer).toContain('یک کار کوچک بردار');
    expect((withKb.body.data.sources as Array<{ id: string }>).map((source) => source.id)).toContain(entryId);
    expect(lastPrompt).toContain(entryTitle);

    const withRow = await prisma.knowledge_usage_log.findFirst({
      where: { user_id: userId },
      orderBy: { created_at: 'desc' },
    });
    expect(withRow?.entry_ids).toContain(entryId);
    expect(withRow?.response_accepted).toBe(true);

    // Deactivate it: the same turn still answers from the model, but nothing
    // from the entry reaches the prompt and no source is claimed.
    // Soft delete is the deactivation path: the row stays for audit, is_active goes false.
    await request(http).delete(`/api/v1/knowledge/entries/${entryId}`).set(auth()).expect(200);
    lastPrompt = '';

    const withoutKb = await request(http)
      .post('/api/v1/agent/ask')
      .set(auth())
      .send({ question, locale: 'fa' })
      .expect(201);
    expect(withoutKb.body.data.answer_engine).toBe('llm');
    expect(withoutKb.body.data.sources).toEqual([]);
    expect(lastPrompt).not.toContain(entryTitle);

    const withoutRow = await prisma.knowledge_usage_log.findFirst({
      where: { user_id: userId },
      orderBy: { created_at: 'desc' },
    });
    expect(withoutRow?.entry_ids).not.toContain(entryId);
  });
});
