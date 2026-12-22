/**
 * AX-1/AX-2/AX-3/AX-4/AX-5 — Agent Plans Controller (ADR-A01 §4.1)
 *
 * Nine endpoints:
 *   POST   /agent/plans              — generate a plan (AX-1)
 *   GET    /agent/plans              — list plans (AX-1)
 *   GET    /agent/plans/:id          — get one plan (AX-1)
 *   POST   /agent/plans/:id/approve  — approve + batched execute (AX-2/AX-3)
 *   POST   /agent/plans/:id/reject   — reject (AX-2)
 *   POST   /agent/plans/:id/undo     — undo a completed plan (AX-3)
 *   GET    /agent/converse-consent   — check consent status (AX-4)
 *   POST   /agent/converse-consent   — enable/disable consent (AX-4)
 *   POST   /agent/react              — ReAct loop for complex intents (AX-5)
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
import { ReactExecutorService } from './react-executor.service';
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

const ScheduleSchema = z.object({
  scheduled_for: z.string().trim().min(10).max(40),
});

const SetConsentSchema = z.object({
  enabled: z.boolean(),
});

const ReactSchema = z.object({
  message: z.string().trim().min(2).max(500),
  locale: z.enum(['fa', 'en']).optional(),
});

@Controller('agent')
export class AgentPlansController {
  constructor(
    private readonly plans: AgentPlansService,
    private readonly execution: PlanExecutionService,
    private readonly consent: AgentConverseConsentService,
    private readonly retention: PlanRetentionService,
    private readonly reactExecutor: ReactExecutorService,
  ) {}

  // --- AX-4: consent management ----------------------------------------------

  @Scopes('tasks.read')
  @Get('converse-consent')
  async getConsent(@CurrentUser() user: AuthUser) {
    return this.consent.status(user.userId);
  }

  @Scopes('tasks.write')
  @Post('converse-consent')
  async setConsent(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(SetConsentSchema)) body: z.infer<typeof SetConsentSchema>,
  ) {
    return this.consent.setConsent(user.userId, body.enabled);
  }

  // --- AX-1: plan generation (with AX-4 consent gate) ------------------------

  @Scopes('tasks.read')
  @Post('plans')
  async create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(CreatePlanRequestSchema)) body: z.infer<typeof CreatePlanRequestSchema>,
  ) {
    const hasConsent = await this.consent.hasConsent(user.userId);
    if (!hasConsent) {
      throw AppError.forbidden('Agent converse consent required. Enable it in Settings.', {
        reason: 'AGENT_CONVERSE_CONSENT_REQUIRED',
        enable_at: '/agent/converse-consent',
      });
    }

    await this.retention.expirePending();

    const conversationId = body.conversation_id ?? newConversationId();

    if (body.context?.last_entity && !isValidLastEntity(body.context.last_entity)) {
      throw AppError.validation('Invalid last_entity in context');
    }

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
    if (!row) throw AppError.notFound('Plan');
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

  /**
   * A5.4 — approve a plan "to run at a time": the click is the authorization,
   * the clock is only the trigger. Needs BACKGROUND_EXECUTION (403 otherwise).
   */
  @Scopes('tasks.write')
  @Post('plans/:id/schedule')
  async schedule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const parsed = ScheduleSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw AppError.validation('scheduled_for is required (ISO date-time)');
    }
    return this.execution.schedule(user.userId, id, parsed.data.scheduled_for);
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

  // --- AX-5: ReAct loop ------------------------------------------------------

  /**
   * Run a ReAct loop for a complex conditional question.
   *
   * Only read tools are invoked — the loop checks multiple data sources
   * and returns an answer based on what it found. Write operations go
   * through the plan flow (POST /agent/plans), not the ReAct loop.
   *
   * Privacy: the loop is LOCAL — no external LLM call. The planner is
   * rule-based and all data stays on the server (ADR-A01 §6.1).
   */
  @Scopes('tasks.read')
  @Post('react')
  async react(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(ReactSchema)) body: z.infer<typeof ReactSchema>,
  ) {
    const hasConsent = await this.consent.hasConsent(user.userId);
    if (!hasConsent) {
      throw AppError.forbidden('Agent converse consent required. Enable it in Settings.', {
        reason: 'AGENT_CONVERSE_CONSENT_REQUIRED',
        enable_at: '/agent/converse-consent',
      });
    }

    return this.reactExecutor.execute(user.userId, { message: body.message, locale: body.locale });
  }
}
