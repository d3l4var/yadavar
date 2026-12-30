import { Module } from '@nestjs/common';
import { PlanningController } from './planning.controller';
import { PlanningService } from './planning.service';
import { ReentryService } from './reentry.service';
import { TasksModule } from '../tasks/tasks.module';
import { RankingModule } from '../ranking/ranking.module';
import { AiModule } from '../ai/ai.module';

@Module({
  imports: [TasksModule, RankingModule, AiModule],
  controllers: [PlanningController],
  providers: [PlanningService, ReentryService],
  exports: [PlanningService],
})
export class PlanningModule {}
