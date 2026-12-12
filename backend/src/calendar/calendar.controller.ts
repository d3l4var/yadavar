import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import type { z } from 'zod';
import {
  CalendarEntryCreateSchema,
  CalendarEntryUpdateSchema,
  CalendarService,
  PlanningProfileCreateSchema,
  PlanningProfileUpdateSchema,
  RecurrencePatternCreateSchema,
  BlockAttachSchema,
} from './calendar.service';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { Scopes } from '../common/auth/scopes.decorator';
import { AppError } from '../common/http/app-error';

@Controller('calendar')
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  @Get('calendars')
  calendars(@CurrentUser() user: AuthUser) {
    return this.calendar.listCalendars(user.userId);
  }

  @Post('calendars')
  createCalendar(@CurrentUser() user: AuthUser, @Body() body: { name: string; timezone?: string; default_view?: string }) {
    return this.calendar.createCalendar(user.userId, body);
  }

  @Get('summary')
  summary(@CurrentUser() user: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.calendar.summary(user.userId, q);
  }

  @Scopes('calendar.read')
  @Get('entries')
  entries(@CurrentUser() user: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.calendar.listEntries(user.userId, q);
  }

  @Post('entries')
  createEntry(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(CalendarEntryCreateSchema)) body: z.infer<typeof CalendarEntryCreateSchema>) {
    return this.calendar.createEntry(user.userId, body);
  }

  @Get('entries/:id')
  getEntry(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.calendar.getEntry(user.userId, id);
  }

  /** Tasks and notes attached to a block. */
  @Get('entries/:id/items')
  items(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.calendar.itemsForEntry(user.userId, id);
  }

  /** Attach a task or note to a block. */
  @Post('entries/:id/attach')
  attach(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(BlockAttachSchema)) body: { entity_type: 'TASK' | 'NOTE'; entity_id: string },
  ) {
    return this.calendar.attachItem(user.userId, id, body.entity_type, body.entity_id);
  }

  /** Detach a task or note from a block without deleting the item. */
  @Delete('entries/:id/attach')
  detach(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query('entity_type') entityType: 'TASK' | 'NOTE',
    @Query('entity_id') entityId: string,
  ) {
    if (!['TASK', 'NOTE'].includes(entityType) || !entityId) {
      throw AppError.validation('entity_type (TASK|NOTE) and entity_id are required');
    }
    return this.calendar.detachItem(user.userId, id, entityType, entityId);
  }

  @Patch('entries/:id')
  updateEntry(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(CalendarEntryUpdateSchema)) body: z.infer<typeof CalendarEntryUpdateSchema>) {
    return this.calendar.updateEntry(user.userId, id, body);
  }

  @Delete('entries/:id')
  deleteEntry(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.calendar.deleteEntry(user.userId, id);
  }

  @Get('entries/:id/history')
  history(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.calendar.history(user.userId, id);
  }

  @Get('planning-profiles')
  profiles(@CurrentUser() user: AuthUser) {
    return this.calendar.listProfiles(user.userId);
  }

  @Post('planning-profiles')
  createProfile(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(PlanningProfileCreateSchema)) body: z.infer<typeof PlanningProfileCreateSchema>) {
    return this.calendar.createProfile(user.userId, body);
  }

  @Patch('planning-profiles/:id')
  updateProfile(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(PlanningProfileUpdateSchema)) body: z.infer<typeof PlanningProfileUpdateSchema>) {
    return this.calendar.updateProfile(user.userId, id, body);
  }

  @Post('recurrence-patterns')
  recurrence(@Body(new ZodValidationPipe(RecurrencePatternCreateSchema)) body: z.infer<typeof RecurrencePatternCreateSchema>) {
    return this.calendar.createRecurrencePattern(body);
  }
}