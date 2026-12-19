import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { ProactiveService } from './proactive.service';

@Module({
  imports: [AiModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, ProactiveService],
  exports: [NotificationsService, ProactiveService],
})
export class NotificationsModule {}
