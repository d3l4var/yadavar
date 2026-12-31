import { Module } from '@nestjs/common';
import { LearningController } from './learning.controller';
import { LearningService } from './learning.service';
import { PlanningModule } from '../planning/planning.module';
import { RankingModule } from '../ranking/ranking.module';

@Module({
  imports: [PlanningModule, RankingModule],
  controllers: [LearningController],
  providers: [LearningService],
})
export class LearningModule {}
