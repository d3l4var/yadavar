import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { NotificationCreateSchema, NotificationUpdateSchema, NotificationsService } from './notifications.service';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: Record<string, string | undefined>) {
    return this.notifications.list(user.userId, q);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(NotificationCreateSchema)) body: any) {
    return this.notifications.create(user.userId, body);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(NotificationUpdateSchema)) body: any) {
    return this.notifications.update(user.userId, id, body);
  }

  @Post(':id/dismiss')
  dismiss(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.notifications.dismiss(user.userId, id);
  }
}
