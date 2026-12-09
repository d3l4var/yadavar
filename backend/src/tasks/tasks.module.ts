import { Module } from '@nestjs/common';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';
import { LabelsModule } from '../labels/labels.module';
import { CalendarModule } from '../calendar/calendar.module';
import { RankingModule } from '../ranking/ranking.module';

@Module({
  imports: [LabelsModule, CalendarModule, RankingModule],
  controllers: [TasksController],
  providers: [TasksService],
  exports: [TasksService],
})
export class TasksModule {}
