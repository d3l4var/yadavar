import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import {
  BreakdownSchema,
  AssistStartSchema,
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

  // P0 — every route declares its scope. An OAuth app with tasks.read cannot
  // create, mutate or delete tasks: those routes require tasks.write, which the
  // user must have approved on the consent screen. A JWT session is the user in
  // person and is never checked against scopes.

  @Scopes('tasks.read')
  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.tasks.list(user.userId, q);
  }

  @Scopes('tasks.write')
  @Post()
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(TaskCreateSchema)) body: z.infer<typeof TaskCreateSchema>) {
    return this.tasks.create(user.userId, body);
  }

  /** Bulk delete / re-status for a ticked selection. */
  @Scopes('tasks.write')
  @Post('bulk')
  bulk(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(TaskBulkSchema)) body: z.infer<typeof TaskBulkSchema>) {
    return this.tasks.bulk(user.userId, body);
  }

  @Scopes('tasks.read')
  @Get('next-actions')
  nextActions(@CurrentUser() user: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.tasks.nextActions(user.userId, q);
  }

  @Scopes('tasks.read')
  @Get('quick-wins')
  quickWins(@CurrentUser() user: AuthUser) {
    return this.tasks.quickWins(user.userId);
  }

  @Scopes('tasks.read')
  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.get(user.userId, id);
  }

  @Scopes('tasks.write')
  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(TaskUpdateSchema)) body: z.infer<typeof TaskUpdateSchema>) {
    return this.tasks.update(user.userId, id, body);
  }

  @Scopes('tasks.write')
  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.remove(user.userId, id);
  }

  @Scopes('tasks.write')
  @Post(':id/complete')
  complete(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: { actual_duration_minutes?: number }) {
    return this.tasks.complete(user.userId, id, body?.actual_duration_minutes);
  }

  @Scopes('tasks.write')
  @Post(':id/start')
  start(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.start(user.userId, id);
  }

  @Scopes('tasks.write')
  @Post(':id/schedule')
  schedule(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(ScheduleTaskSchema)) body: z.infer<typeof ScheduleTaskSchema>) {
    return this.tasks.schedule(user.userId, id, body);
  }

  /** Take the task out of the calendar (the other scheduling mode is a due date). */
  @Scopes('tasks.write')
  @Delete(':id/schedule')
  unschedule(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.unschedule(user.userId, id);
  }

  @Scopes('tasks.write')
  @Post(':id/breakdown')
  breakdown(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(BreakdownSchema)) body: z.infer<typeof BreakdownSchema>) {
    return this.tasks.breakdown(user.userId, id, body);
  }

  @Scopes('tasks.read')
  @Get(':id/subtasks')
  subtasks(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.subtasks(user.userId, id);
  }

  @Scopes('tasks.write')
  @Post(':id/subtasks')
  addSubtask(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(TaskCreateSchema)) body: z.infer<typeof TaskCreateSchema>) {
    return this.tasks.create(user.userId, { ...body, parent_task_id: id });
  }

  @Scopes('tasks.write')
  @Post(':id/progress-steps')
  addStep(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(ProgressStepCreateSchema)) body: z.infer<typeof ProgressStepCreateSchema>) {
    return this.tasks.addProgressStep(user.userId, id, body.title);
  }

  @Scopes('tasks.write')
  @Patch(':id/progress-steps/:stepId')
  updateStep(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('stepId') stepId: string,
    @Body(new ZodValidationPipe(ProgressStepUpdateSchema)) body: z.infer<typeof ProgressStepUpdateSchema>,
  ) {
    return this.tasks.updateProgressStep(user.userId, id, stepId, body.is_completed);
  }

  @Scopes('tasks.read')
  @Get(':id/start-assist')
  startAssist(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.startAssist(user.userId, id);
  }

  @Scopes('tasks.read')
  @Get(':id/continue-assist')
  continueAssist(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.tasks.continueAssist(user.userId, id);
  }

  @Scopes('tasks.write')
  @Post(':id/assist/start')
  startFromAssist(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(AssistStartSchema)) body: z.infer<typeof AssistStartSchema>,
  ) {
    return this.tasks.startFromAssist(user.userId, id, body);
  }
}
