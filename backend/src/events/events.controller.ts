import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  AddToCalendarSchema,
  EventCreateSchema,
  EventUpdateSchema,
  EventsService,
  PreparationSchema,
} from './events.service';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';

@Controller('events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.events.list(user.userId, q);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(EventCreateSchema)) body: any) {
    return this.events.create(user.userId, body);
  }

  @Get('suggested')
  suggested(@CurrentUser() user: AuthUser) {
    return this.events.suggested(user.userId);
  }

  @Post('suggested/:id/accept')
  accept(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.events.decideSuggested(user.userId, id, 'ACCEPTED');
  }

  @Post('suggested/:id/reject')
  reject(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.events.decideSuggested(user.userId, id, 'REJECTED');
  }

  @Post('suggested/:id/save-for-later')
  saveForLater(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.events.decideSuggested(user.userId, id, 'SAVED_FOR_LATER');
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.events.get(user.userId, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(EventUpdateSchema)) body: any) {
    return this.events.update(user.userId, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.events.remove(user.userId, id);
  }

  @Post(':id/confirm')
  confirm(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.events.confirm(user.userId, id);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.events.cancel(user.userId, id);
  }

  @Post(':id/add-to-calendar')
  addToCalendar(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(AddToCalendarSchema)) body: any) {
    return this.events.addToCalendar(user.userId, id, body);
  }

  @Post(':id/preparations')
  preparation(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(PreparationSchema)) body: any) {
    return this.events.addPreparation(user.userId, id, body);
  }

  @Post(':id/followups')
  followup(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(PreparationSchema)) body: any) {
    return this.events.addFollowup(user.userId, id, body);
  }
}
