/**
 * AX-1/AX-2 — Agent Plans Controller (ADR-A01 §4.1)
 *
 * Five endpoints, all behind @Scopes (default-deny for OAuth):
 *   POST   /agent/plans              — generate a plan (AX-1)
 *   GET    /agent/plans              — list plans (AX-1)
 *   GET    /agent/plans/:id          — get one plan (AX-1)
 *   POST   /agent/plans/:id/approve  — approve + execute (AX-2)
 *   POST   /agent/plans/:id/reject   — reject (AX-2)
 */
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../../common/auth/current-user.decorator';
import { Scopes } from '../../common/auth/scopes.decorator';
import { AppError } from '../../common/http/app-error';
import { ZodValidationPipe } from '../../common/http/zod.pipe';
import { AgentPlansService } from './agent-plans.service';
import { PlanExecutionService } from './plan-execution.service';
import {
  CreatePlanRequestSchema,
  ListPlansQuerySchema,
  type CreatePlanRequest,
  type ListPlansQuery,
} from './plan-contract';

const ApproveSchema = z.object({
  /** Which step indices to execute. Undefined = all, [] = none (rejected). */
  step_indices: z.array(z.number().int()).optional(),
});

@Controller('agent/plans')
export class AgentPlansController {
  constructor(
    private readonly plans: AgentPlansService,
    private readonly execution: PlanExecutionService,
  ) {}

  // --- AX-1: plan generation -------------------------------------------------

  @Scopes('tasks.read')
  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(CreatePlanRequestSchema)) body: z.infer<typeof CreatePlanRequestSchema>,
  ) {
    const req: CreatePlanRequest = body;
    return this.plans.create(user.userId, req);
  }

  @Scopes('tasks.read')
  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(ListPlansQuerySchema)) query: z.infer<typeof ListPlansQuerySchema>,
  ) {
    return this.plans.list(user.userId, query as ListPlansQuery);
  }

  @Scopes('tasks.read')
  @Get(':id')
  async getById(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const row = await this.plans.getById(user.userId, id);
    if (!row) throw AppError.notFound('Plan not found');
    return row;
  }

  // --- AX-2: plan execution --------------------------------------------------

  /**
   * Approve a plan and execute its steps.
   *
   * Read steps execute immediately; write steps create proposals that the
   * user must then approve individually (batched approval in AX-3).
   * The response includes per-step results and a final summary.
   */
  @Scopes('tasks.write')
  @Post(':id/approve')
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
   * Reject a plan. No steps execute — the plan is dead.
   */
  @Scopes('tasks.write')
  @Post(':id/reject')
  async reject(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.execution.reject(user.userId, id);
  }
}
