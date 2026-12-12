import { Body, Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../common/auth/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { WebhookCreateSchema, WEBHOOK_EVENTS, WebhooksService } from './webhooks.service';

/**
 * Webhook CRUD and a test delivery — External Integration §5.
 *
 * The signing secret is accepted on create and never returned; the response
 * carries a short fingerprint so the user can tell two endpoints apart.
 */
@Controller('integrations/webhooks')
@UseGuards(JwtAuthGuard)
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Get('events')
  events() {
    return { success: true, data: { events: WEBHOOK_EVENTS } };
  }

  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const dto = WebhookCreateSchema.parse(body);
    return { success: true, data: await this.webhooks.create(user.userId, dto) };
  }

  @Get()
  async list(@CurrentUser() user: AuthUser) {
    return { success: true, data: await this.webhooks.list(user.userId) };
  }

  @Delete(':id')
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { success: true, data: await this.webhooks.remove(user.userId, id) };
  }

  @Post(':id/test')
  async test(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { success: true, data: await this.webhooks.test(user.userId, id) };
  }
}
