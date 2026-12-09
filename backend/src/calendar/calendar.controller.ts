import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  CalendarEntryCreateSchema,
  CalendarEntryUpdateSchema,
  CalendarService,
  PlanningProfileCreateSchema,
  PlanningProfileUpdateSchema,
  RecurrencePatternCreateSchema,
} from './calendar.service';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';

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

  @Get('entries')
  entries(@CurrentUser() user: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.calendar.listEntries(user.userId, q);
  }

  @Post('entries')
  createEntry(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(CalendarEntryCreateSchema)) body: any) {
    return this.calendar.createEntry(user.userId, body);
  }

  @Get('entries/:id')
  getEntry(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.calendar.getEntry(user.userId, id);
  }

  @Patch('entries/:id')
  updateEntry(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(CalendarEntryUpdateSchema)) body: any) {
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
  createProfile(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(PlanningProfileCreateSchema)) body: any) {
    return this.calendar.createProfile(user.userId, body);
  }

  @Patch('planning-profiles/:id')
  updateProfile(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(PlanningProfileUpdateSchema)) body: any) {
    return this.calendar.updateProfile(user.userId, id, body);
  }

  @Post('recurrence-patterns')
  recurrence(@Body(new ZodValidationPipe(RecurrencePatternCreateSchema)) body: any) {
    return this.calendar.createRecurrencePattern(body);
  }
}
