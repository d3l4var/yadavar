/**
 * AX-1 — Agent Plans Service (ADR-A01 §4, §5)
 *
 * CRUD for agent_plans using raw SQL (prisma.$queryRaw). The table is created
 * by migration 0018; this service does not depend on a Prisma model in
 * schema.prisma, so it works whether or not the model is declared there.
 *
 * Three invariants this service enforces:
 *
 *   1. **Owner scoping** — every query carries `user_id = $1`. A plan that
 *      belongs to another user is a 404, not a leaked row (same pattern as
 *      AgentProposalsService).
 *   2. **Privacy boundary** — the LLM call uses plan-builder, which sends
 *      only tool names + shapes to the provider, never user data. The
 *      service never sends task titles, note content, or ids to the LLM.
 *   3. **Fallback** — if the provider is off, times out, or returns invalid
 *      JSON, the service returns a template answer instead of a plan
 *      (ADR-A01 §2.3). The product always answers.
 */
import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { LlmGateService } from '../llm/llm-gate.service';
import { ToolRegistry } from '../tool-registry';
import {
  LlmPlanResponseSchema,
  PLAN_TTL_MINUTES,
  type PlanBody,
  type PlanRow,
  type CreatePlanRequest,
  type ListPlansQuery,
  messageDigest,
} from './plan-contract';
import {
  buildPlanPrompt,
  templateFallbackAnswer,
  planSummary,
  type ToolSummary,
} from './plan-builder';

/** What the controller gets back from create(). */
export interface CreatePlanResult {
  conversation_id: string;
  intent: 'MULTI_STEP_PLAN' | 'TEMPLATE_FALLBACK';
  plan: PlanBody | null;
  plan_id: string | null;
  expires_at: string | null;
  answer: string;
  answer_engine: 'llm' | 'template';
  model: string | null;
}

@Injectable()
export class AgentPlansService {
  private readonly logger = new Logger(AgentPlansService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ToolRegistry,
    private readonly llm: LlmGateService,
  ) {}

  /**
   * Create a plan from the user's message.
   *
   * Flow:
   *   1. Check consent (LlmGateService.allowed).
   *   2. Build the prompt with tool schemas (not user data).
   *   3. Call the provider.
   *   4. Validate the response with Zod.
   *   5. If valid, store the plan in PENDING and return it.
   *   6. If invalid or provider off, return the template fallback.
   */
  async create(userId: string, req: CreatePlanRequest): Promise<CreatePlanResult> {
    const conversationId = req.conversation_id ?? randomUUID();
    const persian = req.locale !== 'en';
    const digest = messageDigest(req.message);

    // --- Consent gate (ADR-A01 §5.1) ------------------------------------------
    const allowed = await this.llm.allowed(userId);
    if (!allowed) {
      this.logger.debug(`plan: provider off or no consent for user ${userId.slice(0, 8)}`);
      return {
        conversation_id: conversationId,
        intent: 'TEMPLATE_FALLBACK',
        plan: null,
        plan_id: null,
        expires_at: null,
        answer: templateFallbackAnswer(persian),
        answer_engine: 'template',
        model: null,
      };
    }

    // --- Build the prompt with tool shapes (ADR-A01 §5.2) ---------------------
    const tools = this.availableTools();
    const prompt = buildPlanPrompt(req.message, tools, persian);

    // --- Call the provider ----------------------------------------------------
    let llmResult: { text: string; tokensUsed: number | null; model: string } | null = null;
    try {
      llmResult = await this.llm.generateResponseFor(userId, { system: prompt.system, user: prompt.user, sources: [] });
    } catch (error) {
      this.logger.warn(`plan: LLM call failed: ${(error as Error).message}`);
    }

    if (!llmResult || !llmResult.text) {
      return {
        conversation_id: conversationId,
        intent: 'TEMPLATE_FALLBACK',
        plan: null,
        plan_id: null,
        expires_at: null,
        answer: templateFallbackAnswer(persian),
        answer_engine: 'template',
        model: null,
      };
    }

    // --- Validate the response (ADR-A01 §2.3) --------------------------------
    let parsedPlan: PlanBody | null = null;
    try {
      const json = JSON.parse(llmResult.text);
      const validated = LlmPlanResponseSchema.safeParse(json);
      if (validated.success) {
        parsedPlan = validated.data;
      } else {
        this.logger.warn(`plan: LLM response failed Zod validation: ${validated.error.issues.length} issues`);
      }
    } catch {
      this.logger.warn('plan: LLM response was not valid JSON');
    }

    if (!parsedPlan) {
      return {
        conversation_id: conversationId,
        intent: 'TEMPLATE_FALLBACK',
        plan: null,
        plan_id: null,
        expires_at: null,
        answer: templateFallbackAnswer(persian),
        answer_engine: 'template',
        model: llmResult.model,
      };
    }

    // --- Store the plan in PENDING (ADR-A01 §3.1) ----------------------------
    const expiresAt = new Date(Date.now() + PLAN_TTL_MINUTES * 60_000);
    const planId = randomUUID();

    await this.prisma.$executeRaw`
      INSERT INTO agent_plans (
        id, user_id, conversation_id, intent, message_digest,
        plan, status, expires_at, model, tokens_used
      ) VALUES (
        ${planId}::uuid, ${userId}::uuid, ${conversationId}::uuid,
        'MULTI_STEP_PLAN', ${digest},
        ${JSON.stringify(parsedPlan)}::jsonb, 'PENDING',
        ${expiresAt}, ${llmResult.model}, ${llmResult.tokensUsed ?? null}
      )
    `;

    const answer = planSummary(parsedPlan, persian);

    return {
      conversation_id: conversationId,
      intent: 'MULTI_STEP_PLAN',
      plan: parsedPlan,
      plan_id: planId,
      expires_at: expiresAt.toISOString(),
      answer,
      answer_engine: 'llm',
      model: llmResult.model,
    };
  }

  /**
   * A4 converse — store a plan the provider authored inside one chat turn.
   *
   * `create()` builds its own plan from the message; a converse turn already
   * validated the steps in its decision, so this is the persistence half alone:
   * same table, same PENDING status, same TTL, same digest.
   */
  async storeAuthored(
    userId: string,
    input: { message: string; plan: PlanBody; model: string | null; conversationId?: string; tokensUsed?: number | null },
  ): Promise<{ id: string; expires_at: string }> {
    const conversationId = input.conversationId ?? randomUUID();
    const expiresAt = new Date(Date.now() + PLAN_TTL_MINUTES * 60_000);
    const planId = randomUUID();

    await this.prisma.$executeRaw`
      INSERT INTO agent_plans (
        id, user_id, conversation_id, intent, message_digest,
        plan, status, expires_at, model, tokens_used
      ) VALUES (
        ${planId}::uuid, ${userId}::uuid, ${conversationId}::uuid,
        'MULTI_STEP_PLAN', ${messageDigest(input.message)},
        ${JSON.stringify(input.plan)}::jsonb, 'PENDING',
        ${expiresAt}, ${input.model}, ${input.tokensUsed ?? null}
      )
    `;

    return { id: planId, expires_at: expiresAt.toISOString() };
  }

  /**
   * List the caller's plans, optionally filtered by status.
   * Owner scoping is in the WHERE clause — no other user's plans are visible.
   */
  async list(userId: string, query: ListPlansQuery): Promise<PlanRow[]> {
    const rows = await this.prisma.$queryRaw<PlanRow[]>`
      SELECT
        id::text, conversation_id::text, intent, status,
        plan::text as plan, expires_at::text, scheduled_for::text as scheduled_for, model,
        tokens_used, created_at::text
      FROM agent_plans
      WHERE user_id = ${userId}::uuid
        ${query.status ? Prisma.sql`AND status::text = ${query.status}` : Prisma.empty}
      ORDER BY created_at DESC
      LIMIT ${query.limit}
    `;

    return rows.map((row) => ({
      ...row,
      plan: typeof row.plan === 'string' ? JSON.parse(row.plan) : row.plan,
    }));
  }

  /**
   * Get a single plan by id. Returns null if the plan does not exist OR if it
   * belongs to another user — a 404 either way, never a leak.
   */
  async getById(userId: string, planId: string): Promise<PlanRow | null> {
    const rows = await this.prisma.$queryRaw<PlanRow[]>`
      SELECT
        id::text, conversation_id::text, intent, status,
        plan::text as plan, expires_at::text, scheduled_for::text as scheduled_for, model,
        tokens_used, created_at::text
      FROM agent_plans
      WHERE id = ${planId}::uuid AND user_id = ${userId}::uuid
      LIMIT 1
    `;

    if (rows.length === 0) return null;
    const row = rows[0];
    return {
      ...row,
      plan: typeof row.plan === 'string' ? JSON.parse(row.plan) : row.plan,
    };
  }

  /**
   * Get the tool summaries the builder will send to the LLM. Only tools the
   * caller could invoke are advertised — advertising a tool that will be
   * refused teaches the model to retry forever (same principle as ToolRegistry).
   */
  private availableTools(): ToolSummary[] {
    return this.registry.list().map((t) => ({
      name: t.name,
      description: t.description,
      kind: t.kind,
      input_schema: t.input_schema,
    }));
  }
}
