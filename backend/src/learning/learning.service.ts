import { Injectable } from '@nestjs/common';
import type { task_status } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { PlanningService } from '../planning/planning.service';
import { RankingService } from '../ranking/ranking.service';
import { pickLessons, type Lesson, type LessonSignals } from './learning-rules';

export interface LearningReport {
  lessons: Lesson[];
  signals: LessonSignals;
  context: { local_date: string; timezone: string };
}

const OPEN_STATUSES = ['INBOX', 'READY', 'SCHEDULED', 'IN_PROGRESS', 'BLOCKED', 'STUCK'];

/**
 * A-009 — Learning Center.
 *
 * The lesson is chosen from the day's real signals (the disruption list the
 * planning engine already computes, the check-in energy, and how much the
 * account has seen), so it arrives at the moment of need instead of as a
 * fixed curriculum.
 */
@Injectable()
export class LearningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly planning: PlanningService,
    private readonly ranking: RankingService,
  ) {}

  async lessons(userId: string, now: Date = new Date()): Promise<LearningReport> {
    const [detected, checkin, openTaskCount] = await Promise.all([
      this.planning.detectDisruptions(userId, now),
      this.ranking.todayCheckin(userId, now),
      this.prisma.tasks.count({
        where: { user_id: userId, deleted_at: null, status: { in: OPEN_STATUSES as task_status[] } },
      }),
    ]);

    const signals: LessonSignals = {
      kinds: detected.disruptions.map((item) => item.kind),
      energy: (checkin.checkin?.energy as string | null) ?? null,
      open_task_count: openTaskCount,
    };

    return {
      lessons: pickLessons(signals),
      signals,
      context: { local_date: detected.context.local_date, timezone: detected.context.timezone },
    };
  }
}
