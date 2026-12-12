import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import {
  BreakdownSchema,
  ProgressStepCreateSchema,
  ProgressStepUpdateSchema,
  ScheduleTaskSchema,
  TaskBulkSchema,
  TaskCreateSchema,
  TaskUpdateSchema,
  TasksService,
} from './tasks.service';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { Scopes } from '../common/auth/scopes.decorator';

@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  // P3.4 — an OAuth app may read tasks only with the scope the user approved.
  @Scopes('tasks.read')
  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.tasks.list(user.userId, q);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(TaskCreateSchema)) body: z.infer<typeof TaskCreateSchema>) {
    return this.tasks.create(user.userId, body);
  }

  /** Bulk delete / re-status for a ticked selection. */
  @Post('bulk')
  bulk(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(TaskBulkSchema)) body: z.infer<typeof TaskBulkSchema>) {
    return this.tasks.bulk(user.userId, body);
  }

  @Get('next-actions')
  nextActions(@CurrentUser() user: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.tasks.nextActions(user.userId, q);
  }

  @Get('quick-wins')
  quickWins(@CurrentUser() user: AuthUser) {
    return this.tasks.quickWins(user.userId);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.get(user.userId, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(TaskUpdateSchema)) body: z.infer<typeof TaskUpdateSchema>) {
    return this.tasks.update(user.userId, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.remove(user.userId, id);
  }

  @Post(':id/complete')
  complete(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: { actual_duration_minutes?: number }) {
    return this.tasks.complete(user.userId, id, body?.actual_duration_minutes);
  }

  @Post(':id/start')
  start(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.start(user.userId, id);
  }

  @Post(':id/schedule')
  schedule(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(ScheduleTaskSchema)) body: z.infer<typeof ScheduleTaskSchema>) {
    return this.tasks.schedule(user.userId, id, body);
  }

  @Post(':id/breakdown')
  breakdown(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(BreakdownSchema)) body: z.infer<typeof BreakdownSchema>) {
    return this.tasks.breakdown(user.userId, id, body);
  }

  @Get(':id/subtasks')
  subtasks(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.subtasks(user.userId, id);
  }

  @Post(':id/subtasks')
  addSubtask(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(TaskCreateSchema)) body: z.infer<typeof TaskCreateSchema>) {
    return this.tasks.create(user.userId, { ...body, parent_task_id: id });
  }

  @Post(':id/progress-steps')
  addStep(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(ProgressStepCreateSchema)) body: z.infer<typeof ProgressStepCreateSchema>) {
    return this.tasks.addProgressStep(user.userId, id, body.title);
  }

  @Patch(':id/progress-steps/:stepId')
  updateStep(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('stepId') stepId: string,
    @Body(new ZodValidationPipe(ProgressStepUpdateSchema)) body: z.infer<typeof ProgressStepUpdateSchema>,
  ) {
    return this.tasks.updateProgressStep(user.userId, id, stepId, body.is_completed);
  }

  @Get(':id/start-assist')
  startAssist(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.startAssist(user.userId, id);
  }

  @Get(':id/continue-assist')
  continueAssist(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.continueAssist(user.userId, id);
  }
}