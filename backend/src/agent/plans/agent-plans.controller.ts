/**
 * AX-1/AX-2/AX-3 — Agent Plans Controller (ADR-A01 §4.1)
 *
 * Six endpoints, all behind @Scopes (default-deny for OAuth):
 *   POST   /agent/plans              — generate a plan (AX-1)
 *   GET    /agent/plans              — list plans (AX-1)
 *   GET    /agent/plans/:id          — get one plan (AX-1)
 *   POST   /agent/plans/:id/approve  — approve + batched execute (AX-2/AX-3)
 *   POST   /agent/plans/:id/reject   — reject (AX-2)
 *   POST   /agent/plans/:id/undo     — undo a completed plan (AX-3)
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

const UndoSchema = z.object({
  /** The undo_token returned by the approve response. */
  undo_token: z.string().uuid(),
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

  // --- AX-2/AX-3: plan execution --------------------------------------------

  /**
   * Approve a plan and execute its steps (batched in AX-3).
   *
   * Read steps execute immediately; write steps also execute directly
   * (create proposal → auto-approve). An undo_token is returned if any
   * write step succeeded, so the user can call POST :id/undo to reverse.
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

  /**
   * AX-3 — Undo a completed plan.
   *
   * Reverses write steps in reverse order by calling the matching delete
   * tool on each created resource. The undo_token from the approve response
   * must be provided.
   */
  @Scopes('tasks.write')
  @Post(':id/undo')
  async undo(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UndoSchema)) body: z.infer<typeof UndoSchema>,
  ) {
    return this.execution.undo(user.userId, id, body.undo_token);
  }
}
