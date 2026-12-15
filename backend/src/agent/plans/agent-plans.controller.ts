/**
 * AX-1/AX-2/AX-3/AX-4 — Agent Plans Controller (ADR-A01 §4.1)
 *
 * Eight endpoints:
 *   POST   /agent/plans              — generate a plan (AX-1)
 *   GET    /agent/plans              — list plans (AX-1)
 *   GET    /agent/plans/:id          — get one plan (AX-1)
 *   POST   /agent/plans/:id/approve  — approve + batched execute (AX-2/AX-3)
 *   POST   /agent/plans/:id/reject   — reject (AX-2)
 *   POST   /agent/plans/:id/undo     — undo a completed plan (AX-3)
 *   GET    /agent/converse-consent   — check consent status (AX-4)
 *   POST   /agent/converse-consent   — enable/disable consent (AX-4)
 *
 * AX-4 adds: agent.converse consent check before plan generation, and
 * conversation_id + last_entity support in the create request.
 */
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../../common/auth/current-user.decorator';
import { Scopes } from '../../common/auth/scopes.decorator';
import { AppError } from '../../common/http/app-error';
import { ZodValidationPipe } from '../../common/http/zod.pipe';
import { AgentPlansService } from './agent-plans.service';
import { PlanExecutionService } from './plan-execution.service';
import { AgentConverseConsentService } from './agent-converse-consent.service';
import { PlanRetentionService } from './plan-retention.service';
import {
  CreatePlanRequestSchema,
  ListPlansQuerySchema,
  type CreatePlanRequest,
  type ListPlansQuery,
} from './plan-contract';
import { isConversationFull, isValidLastEntity, newConversationId } from './conversation-context';

const ApproveSchema = z.object({
  step_indices: z.array(z.number().int()).optional(),
});

const UndoSchema = z.object({
  undo_token: z.string().uuid(),
});

const SetConsentSchema = z.object({
  enabled: z.boolean(),
});

@Controller('agent')
export class AgentPlansController {
  constructor(
    private readonly plans: AgentPlansService,
    private readonly execution: PlanExecutionService,
    private readonly consent: AgentConverseConsentService,
    private readonly retention: PlanRetentionService,
  ) {}

  // --- AX-4: consent management ----------------------------------------------

  /**
   * Check whether the user has consented to agent.converse.
   */
  @Scopes('tasks.read')
  @Get('converse-consent')
  async getConsent(@CurrentUser() user: AuthUser) {
    return this.consent.status(user.userId);
  }

  /**
   * Enable or disable agent.converse consent.
   */
  @Scopes('tasks.write')
  @Post('converse-consent')
  async setConsent(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(SetConsentSchema)) body: z.infer<typeof SetConsentSchema>,
  ) {
    return this.consent.setConsent(user.userId, body.enabled);
  }

  // --- AX-1: plan generation (with AX-4 consent gate) ------------------------

  /**
   * Generate a plan from the user's free-form message.
   *
   * AX-4: checks agent.converse consent before proceeding. If the user has
   * not consented, returns a 403 with a clear message.
   */
  @Scopes('tasks.read')
  @Post('plans')
  async create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(CreatePlanRequestSchema)) body: z.infer<typeof CreatePlanRequestSchema>,
  ) {
    // AX-4: consent gate for agent.converse (separate from ai.enabled)
    const hasConsent = await this.consent.hasConsent(user.userId);
    if (!hasConsent) {
      throw AppError.forbidden('Agent converse consent required. Enable it in Settings.', {
        reason: 'AGENT_CONVERSE_CONSENT_REQUIRED',
        enable_at: '/agent/converse-consent',
      });
    }

    // AX-4: lazy retention sweep — expire stale PENDING plans before creating a new one
    await this.retention.expirePending();

    // AX-4: generate conversation_id if absent
    const conversationId = body.conversation_id ?? newConversationId();

    // AX-4: validate last_entity if provided
    if (body.context?.last_entity && !isValidLastEntity(body.context.last_entity)) {
      throw AppError.validation('Invalid last_entity in context');
    }

    // AX-4: check max 5 plans per conversation
    const planCount = await this.retention.countConversationPlans(user.userId, conversationId);
    if (isConversationFull(planCount)) {
      throw AppError.conflictTime('Conversation plan limit reached (max 5). Start a new conversation.', {
        reason: 'CONVERSATION_FULL',
        max: 5,
        current: planCount,
      });
    }

    const req: CreatePlanRequest = { ...body, conversation_id: conversationId };
    return this.plans.create(user.userId, req);
  }

  @Scopes('tasks.read')
  @Get('plans')
  async list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(ListPlansQuerySchema)) query: z.infer<typeof ListPlansQuerySchema>,
  ) {
    return this.plans.list(user.userId, query as ListPlansQuery);
  }

  @Scopes('tasks.read')
  @Get('plans/:id')
  async getById(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const row = await this.plans.getById(user.userId, id);
    if (!row) throw AppError.notFound('Plan not found');
    return row;
  }

  // --- AX-2/AX-3: plan execution ---------------------------------------------

  @Scopes('tasks.write')
  @Post('plans/:id/approve')
  async approve(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = ApproveSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw AppError.validation('Invalid request body');
    }
    return this.execution.approve(user.userId, id, parsed.data.step_indices);
  }

  @Scopes('tasks.write')
  @Post('plans/:id/reject')
  async reject(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.execution.reject(user.userId, id);
  }

  @Scopes('tasks.write')
  @Post('plans/:id/undo')
  async undo(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UndoSchema)) body: z.infer<typeof UndoSchema>,
  ) {
    return this.execution.undo(user.userId, id, body.undo_token);
  }
}
