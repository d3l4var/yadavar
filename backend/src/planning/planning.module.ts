import { Module } from '@nestjs/common';
import { PlanningController } from './planning.controller';
import { PlanningService } from './planning.service';
import { TasksModule } from '../tasks/tasks.module';
import { RankingModule } from '../ranking/ranking.module';

@Module({
  imports: [TasksModule, RankingModule],
  controllers: [PlanningController],
  providers: [PlanningService],
  exports: [PlanningService],
})
export class PlanningModule {}
