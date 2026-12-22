/**
 * AX-1 — agent-plans.service tests
 *
 * The service is tested with a fake Prisma (captures raw SQL) and a fake
 * LlmGateService (returns canned responses). No real database, no real
 * network — these tests verify the service logic, not the infrastructure.
 *
 * Four categories:
 *   1. consent gate  — provider off or no consent → template fallback
 *   2. happy path    — valid LLM response → plan stored, PENDING
 *   3. invalid LLM   — malformed JSON or Zod failure → template fallback
 *   4. owner scoping — getById/list never leak another user's plans
 */
import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { AgentPlansService } from './agent-plans.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { LlmGateService } from '../llm/llm-gate.service';
import { ToolRegistry } from '../tool-registry';

// --- Fakes ------------------------------------------------------------------

class FakePrisma {
  public lastInsert: Record<string, unknown> | null = null;
  public plans: Map<string, Record<string, unknown>> = new Map();

  $executeRaw = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    // The service uses tagged template literals; we capture the values.
    // For INSERT, the values are: planId, userId, conversationId, digest, planJson, status, expiresAt, model, tokensUsed
    this.lastInsert = { values };
    return 1;
  });

  $queryRaw = jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    // The service issues two SELECT shapes against this fake:
    //   getById: WHERE id = ${planId} AND user_id = ${userId} → values[0] is a plan id
    //   list:    WHERE user_id = ${userId}                    → values[0] is a user id
    // Distinguish by whether values[0] is a known plan key.
    const first = values[0] as string;
    const second = values[1] as string;
    const getById = this.plans.has(first);
    const result: Record<string, unknown>[] = [];
    for (const plan of this.plans.values()) {
      const owned = getById
        ? plan.id === first && plan.user_id === second
        : plan.user_id === first;
      if (owned) {
        result.push({
          id: plan.id,
          conversation_id: plan.conversation_id,
          intent: plan.intent,
          status: plan.status,
          plan: JSON.stringify(plan.plan),
          expires_at: plan.expires_at,
          model: plan.model,
          tokens_used: plan.tokens_used,
          created_at: plan.created_at,
        });
      }
    }
    return result;
  });

  raw(value: string) {
    return value;
  }
}

class FakeLlmGate {
  public configured = true;
  public allowedResult = true;
  public response: { text: string; tokensUsed: number | null; model: string } | null = {
    text: JSON.stringify({
      steps: [
        { tool: 'tasks.list', input_shape: { status: 'string' }, why: 'list tasks', kind: 'read' },
        { tool: 'calendar.create', input_shape: { title: 'string', duration: 'number' }, why: 'create block', kind: 'write' },
      ],
    }),
    tokensUsed: 150,
    model: 'test-model',
  };

  async allowed(_userId: string): Promise<boolean> {
    return this.allowedResult;
  }

  public usedLegacy = false;
  public lastUserId: string | null = null;

  async generateResponse(_prompt: { system: string; user: string }): Promise<{ text: string; tokensUsed: number | null; model: string }> {
    this.usedLegacy = true;
    return this.generateResponseFor('user', _prompt);
  }

  /**
   * BYOK — the gate's per-caller call; the planner must use this one, or a user
   * who plugged in their own provider would be planned on the server key (or not
   * at all when the server has none).
   */
  async generateResponseFor(userId: string, _prompt: { system: string; user: string }): Promise<{ text: string; tokensUsed: number | null; model: string }> {
    this.lastUserId = userId;
    if (!this.response) throw new Error('LLM error');
    return this.response;
  }
}

// --- Setup ------------------------------------------------------------------

function makeRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  // Register a minimal read and write tool so availableTools() returns something.
  // We don't need the handlers — the service only reads name, kind, description, input_schema.
  registry.register({
    name: 'tasks.list',
    version: 1,
    kind: 'read' as const,
    description: 'List the user tasks',
    scopes: ['tasks.read'],
    input: { _tag: 'ZodObject' } as never,
    output: { _tag: 'ZodObject' } as never,
    handler: jest.fn() as never,
  });
  registry.register({
    name: 'calendar.create',
    version: 1,
    kind: 'write' as const,
    description: 'Create a calendar block',
    scopes: ['tasks.write'],
    input: { _tag: 'ZodObject' } as never,
    output: { _tag: 'ZodObject' } as never,
    handler: jest.fn() as never,
  });
  return registry;
}

async function makeService(fakes: { prisma: FakePrisma; llm: FakeLlmGate; registry?: ToolRegistry }) {
  const registry = fakes.registry ?? makeRegistry();
  const module = await Test.createTestingModule({
    providers: [
      AgentPlansService,
      { provide: PrismaService, useValue: fakes.prisma },
      { provide: LlmGateService, useValue: fakes.llm },
      { provide: ToolRegistry, useValue: registry },
    ],
  }).compile();
  return module.get(AgentPlansService);
}

// --- Tests ------------------------------------------------------------------

describe('AgentPlansService', () => {
  let prisma: FakePrisma;
  let llm: FakeLlmGate;

  beforeEach(() => {
    prisma = new FakePrisma();
    llm = new FakeLlmGate();
  });

  // --- 1. consent gate -------------------------------------------------------

  describe('consent gate', () => {
    it('calls the provider through the per-caller gate method (BYOK)', async () => {
      const service = await makeService({ prisma, llm });

      await service.create('user-1', { message: 'show me tasks' });

      expect(llm.lastUserId).toBe('user-1');
      expect(llm.usedLegacy).toBe(false);
    });

  it('returns template fallback when provider is not allowed', async () => {
      llm.allowedResult = false;
      const service = await makeService({ prisma, llm });

      const result = await service.create('user-1', { message: 'show me tasks' });

      expect(result.intent).toBe('TEMPLATE_FALLBACK');
      expect(result.plan).toBeNull();
      expect(result.answer_engine).toBe('template');
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('returns template fallback when LlmGate throws', async () => {
      llm.response = null; // generateResponse will throw
      const service = await makeService({ prisma, llm });

      const result = await service.create('user-1', { message: 'show me tasks' });

      expect(result.intent).toBe('TEMPLATE_FALLBACK');
      expect(result.answer_engine).toBe('template');
    });
  });

  // --- 2. happy path ---------------------------------------------------------

  describe('happy path', () => {
    it('stores a plan in PENDING when LLM returns valid JSON', async () => {
      const service = await makeService({ prisma, llm });

      const result = await service.create('user-1', { message: 'show me tasks and create blocks' });

      expect(result.intent).toBe('MULTI_STEP_PLAN');
      expect(result.plan).not.toBeNull();
      expect(result.plan!.steps).toHaveLength(2);
      expect(result.answer_engine).toBe('llm');
      expect(result.model).toBe('test-model');
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it('generates a conversation_id when none is provided', async () => {
      const service = await makeService({ prisma, llm });

      const result = await service.create('user-1', { message: 'test' });

      expect(result.conversation_id).toBeTruthy();
      expect(result.conversation_id).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('uses the provided conversation_id', async () => {
      const service = await makeService({ prisma, llm });
      const convId = '12345678-1234-1234-1234-123456789012';

      const result = await service.create('user-1', { message: 'test', conversation_id: convId });

      expect(result.conversation_id).toBe(convId);
    });

    it('returns an expires_at 30 minutes in the future', async () => {
      const service = await makeService({ prisma, llm });
      const before = Date.now();

      const result = await service.create('user-1', { message: 'test' });

      const expires = new Date(result.expires_at!).getTime();
      const diff = expires - before;
      // 30 minutes = 1,800,000 ms; allow ±5s slack
      expect(diff).toBeGreaterThan(1_795_000);
      expect(diff).toBeLessThan(1_805_000);
    });

    it('returns Persian answer when locale is fa (default)', async () => {
      const service = await makeService({ prisma, llm });

      const result = await service.create('user-1', { message: 'test' });

      expect(result.answer).toContain('مرحله');
    });

    it('returns English answer when locale is en', async () => {
      const service = await makeService({ prisma, llm });

      const result = await service.create('user-1', { message: 'test', locale: 'en' });

      expect(result.answer).toContain('step');
    });
  });

  // --- 3. invalid LLM --------------------------------------------------------

  describe('invalid LLM response', () => {
    it('falls back to template when LLM returns invalid JSON', async () => {
      llm.response = { text: 'not json at all', tokensUsed: 10, model: 'test' };
      const service = await makeService({ prisma, llm });

      const result = await service.create('user-1', { message: 'test' });

      expect(result.intent).toBe('TEMPLATE_FALLBACK');
      expect(result.answer_engine).toBe('template');
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('falls back to template when LLM returns valid JSON but invalid plan shape', async () => {
      llm.response = {
        text: JSON.stringify({ steps: [{ tool: 'not-dotted', input_shape: {}, why: 'x', kind: 'read' }] }),
        tokensUsed: 10,
        model: 'test',
      };
      const service = await makeService({ prisma, llm });

      const result = await service.create('user-1', { message: 'test' });

      expect(result.intent).toBe('TEMPLATE_FALLBACK');
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('falls back to template when LLM returns more than 5 steps', async () => {
      const steps = Array(6).fill({
        tool: 'tasks.list',
        input_shape: {},
        why: 'x',
        kind: 'read',
      });
      llm.response = { text: JSON.stringify({ steps }), tokensUsed: 10, model: 'test' };
      const service = await makeService({ prisma, llm });

      const result = await service.create('user-1', { message: 'test' });

      expect(result.intent).toBe('TEMPLATE_FALLBACK');
    });

    it('falls back to template when LLM returns empty text', async () => {
      llm.response = { text: '', tokensUsed: 0, model: 'test' };
      const service = await makeService({ prisma, llm });

      const result = await service.create('user-1', { message: 'test' });

      expect(result.intent).toBe('TEMPLATE_FALLBACK');
    });
  });

  // --- 4. owner scoping ------------------------------------------------------

  describe('owner scoping', () => {
    it('getById returns null for a plan owned by another user', async () => {
      const service = await makeService({ prisma, llm });
      // The fake $queryRaw filters by user_id, so a plan from user-2 won't be found.
      prisma.plans.set('plan-1', {
        id: 'plan-1',
        user_id: 'user-2',
        conversation_id: 'conv-1',
        intent: 'MULTI_STEP_PLAN',
        status: 'PENDING',
        plan: { steps: [] },
        expires_at: new Date(),
        model: 'test',
        tokens_used: 10,
        created_at: new Date(),
      });

      const result = await service.getById('user-1', 'plan-1');

      expect(result).toBeNull();
    });

    it('getById returns the plan when the user owns it', async () => {
      const service = await makeService({ prisma, llm });
      prisma.plans.set('plan-1', {
        id: 'plan-1',
        user_id: 'user-1',
        conversation_id: 'conv-1',
        intent: 'MULTI_STEP_PLAN',
        status: 'PENDING',
        plan: { steps: [{ tool: 'tasks.list', input_shape: {}, why: 'x', kind: 'read', needs_data: true }] },
        expires_at: new Date(Date.now() + 60000),
        model: 'test',
        tokens_used: 10,
        created_at: new Date(),
      });

      const result = await service.getById('user-1', 'plan-1');

      expect(result).not.toBeNull();
      expect(result!.id).toBe('plan-1');
      expect(result!.plan.steps).toHaveLength(1);
    });

    it('list only returns plans owned by the caller', async () => {
      const service = await makeService({ prisma, llm });
      prisma.plans.set('plan-1', {
        id: 'plan-1',
        user_id: 'user-1',
        conversation_id: 'conv-1',
        intent: 'MULTI_STEP_PLAN',
        status: 'PENDING',
        plan: { steps: [] },
        expires_at: new Date(),
        model: 'test',
        tokens_used: 10,
        created_at: new Date(),
      });
      prisma.plans.set('plan-2', {
        id: 'plan-2',
        user_id: 'user-2', // different user
        conversation_id: 'conv-2',
        intent: 'MULTI_STEP_PLAN',
        status: 'PENDING',
        plan: { steps: [] },
        expires_at: new Date(),
        model: 'test',
        tokens_used: 10,
        created_at: new Date(),
      });

      const result = await service.list('user-1', { limit: 20 });

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('plan-1');
    });
  });
});
