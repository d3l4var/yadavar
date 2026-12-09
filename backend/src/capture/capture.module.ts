import { Module } from '@nestjs/common';
import { CaptureController } from './capture.controller';
import { CaptureService } from './capture.service';
import { TasksModule } from '../tasks/tasks.module';
import { NotesModule } from '../notes/notes.module';

@Module({
  imports: [TasksModule, NotesModule],
  controllers: [CaptureController],
  providers: [CaptureService],
})
export class CaptureModule {}
