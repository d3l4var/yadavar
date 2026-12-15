/**
 * AX-1 — Agent Plans Controller (ADR-A01 §4.1)
 *
 * Three endpoints, all behind @Scopes (default-deny for OAuth):
 *   POST   /agent/plans        — generate a plan from a free-form message
 *   GET    /agent/plans        — list the caller's plans (owner-scoped)
 *   GET    /agent/plans/:id    — get one plan (owner-scoped, 404 on other user)
 *
 * AX-2 will add POST /agent/plans/:id/approve and /reject.
 */
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../../common/auth/current-user.decorator';
import { Scopes } from '../../common/auth/scopes.decorator';
import { AppError } from '../../common/http/app-error';
import { ZodValidationPipe } from '../../common/http/zod.pipe';
import { AgentPlansService } from './agent-plans.service';
import {
  CreatePlanRequestSchema,
  ListPlansQuerySchema,
  type CreatePlanRequest,
  type ListPlansQuery,
} from './plan-contract';

@Controller('agent/plans')
export class AgentPlansController {
  constructor(private readonly plans: AgentPlansService) {}

  /**
   * Generate a plan from the user's free-form message.
   *
   * The response is either a plan (intent = MULTI_STEP_PLAN, with steps and
   * an expiry) or a template fallback (intent = TEMPLATE_FALLBACK, with an
   * answer that tells the user to break the task down). The caller can tell
   * which path ran from `answer_engine`.
   */
  @Scopes('tasks.read')
  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(CreatePlanRequestSchema)) body: z.infer<typeof CreatePlanRequestSchema>,
  ) {
    const req: CreatePlanRequest = body;
    return this.plans.create(user.userId, req);
  }

  /**
   * List the caller's plans. Owner scoping is in the service — this endpoint
   * never sees another user's plans.
   */
  @Scopes('tasks.read')
  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(ListPlansQuerySchema)) query: z.infer<typeof ListPlansQuerySchema>,
  ) {
    return this.plans.list(user.userId, query as ListPlansQuery);
  }

  /**
   * Get one plan by id. A plan that belongs to another user is a 404 — the
   * response never confirms the id exists for someone else.
   */
  @Scopes('tasks.read')
  @Get(':id')
  async getById(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const row = await this.plans.getById(user.userId, id);
    if (!row) throw AppError.notFound('Plan not found');
    return row;
  }
}
