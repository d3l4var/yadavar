import { Module } from '@nestjs/common';
import { AttachmentsController, NotesController } from './notes.controller';
import { NotesService } from './notes.service';
import { LabelsModule } from '../labels/labels.module';
import { CalendarModule } from '../calendar/calendar.module';
import { TasksModule } from '../tasks/tasks.module';

@Module({
  imports: [LabelsModule, CalendarModule, TasksModule],
  controllers: [NotesController, AttachmentsController],
  providers: [NotesService],
  exports: [NotesService],
})
export class NotesModule {}
