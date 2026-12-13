import { Module } from '@nestjs/common';
import { CaptureController } from './capture.controller';
import { QuickCaptureController } from './quick-capture.controller';
import { CaptureService } from './capture.service';
import { TasksModule } from '../tasks/tasks.module';
import { NotesModule } from '../notes/notes.module';
import { IntegrationsModule } from '../integrations/integrations.module';

@Module({
  // IntegrationsModule supplies ServiceTokenGuard: the quick-capture route is
  // authenticated by a token, not by a session.
  imports: [TasksModule, NotesModule, IntegrationsModule],
  controllers: [CaptureController, QuickCaptureController],
  providers: [CaptureService],
})
export class CaptureModule {}
