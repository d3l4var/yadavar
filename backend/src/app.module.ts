import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from './common/prisma/prisma.module';
import { RedisModule } from './common/redis/redis.module';
import { CryptoModule } from './common/crypto/crypto.module';
import { JwtAuthGuard } from './common/auth/jwt-auth.guard';
import { jwtSecret } from './common/config/security';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { HealthController } from './health/health.controller';
import { CalendarModule } from './calendar/calendar.module';
import { TasksModule } from './tasks/tasks.module';
import { NotesModule } from './notes/notes.module';
import { EventsModule } from './events/events.module';
import { LabelsModule } from './labels/labels.module';
import { RelationsModule } from './relations/relations.module';
import { PlanningModule } from './planning/planning.module';
import { LearningModule } from './learning/learning.module';
import { scaled } from './common/http/throttle';
import { RedisThrottlerStorage } from './common/http/redis-throttler.storage';
import { RetryAfterThrottlerGuard } from './common/http/retry-after-throttler.guard';
import { RedisService } from './common/redis/redis.service';
import { NotificationsModule } from './notifications/notifications.module';
import { CaptureModule } from './capture/capture.module';
import { MetricsModule } from './metrics/metrics.module';
import { GeoModule } from './geo/geo.module';
import { WeatherModule } from './weather/weather.module';
import { PlacesModule } from './places/places.module';
import { RankingModule } from './ranking/ranking.module';
import { AiModule } from './ai/ai.module';
// P3.1 — Discovery Foundation + External Integration + Privacy/Audit
import { PrivacyModule } from './privacy/privacy.module';
import { AuditModule } from './audit/audit.module';
import { EventBusModule } from './common/event-bus/event-bus.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { CalDavModule } from './caldav/caldav.module';
import { AgentModule } from './agent/agent.module';
import { SchedulerModule } from './scheduler/scheduler.module';
import { SecurityHeadersMiddleware } from './common/http/security-headers.middleware';
import { DiscoveryModule } from './discovery/discovery.module';
import { FocusModule } from './focus/focus.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: jwtSecret(config),
      }),
    }),
    // Rate limits from API Specification §17 / Security Architecture §10.2.
    // Defaults apply to authenticated traffic; auth/capture/planning override them.
    // The counters live in Redis so every instance shares one ceiling (P2.7).
    ThrottlerModule.forRootAsync({
      inject: [RedisService],
      useFactory: (redis: RedisService) => ({
        storage: new RedisThrottlerStorage(redis),
        throttlers: [
          { name: 'minute', ttl: 60_000, limit: scaled(100) },
          { name: 'hour', ttl: 3_600_000, limit: scaled(5_000) },
        ],
      }),
    }),
    // Common infrastructure
    PrismaModule,
    RedisModule,
    CryptoModule,
    // P3.1 — cross-cutting AI gates (global, no module imports needed)
    PrivacyModule,
    AuditModule,
    EventBusModule,
    // Product modules
    AuthModule,
    UsersModule,
    CalendarModule,
    TasksModule,
    NotesModule,
    // Discovery owns the specific `events/suggested` routes. It must be
    // registered before EventsModule, whose `events/:id` route would otherwise
    // capture `suggested` as an id and 400 it.
    DiscoveryModule,
    EventsModule,
    LabelsModule,
    RelationsModule,
    PlanningModule,
    LearningModule,
    NotificationsModule,
    CaptureModule,
    MetricsModule,
    GeoModule,
    WeatherModule,
    PlacesModule,
    RankingModule,
    AiModule,
    // P3.1 — External Integration (Service Token, Webhook, Calendar Export)
    IntegrationsModule,
    CalDavModule,
    AgentModule,
    // v0.40 (A) — focus rooms (body doubling, presence only; ADR-BD-001).
    FocusModule,
    // A5 — the internal scheduler tick (called by the container's timer, not nginx).
    SchedulerModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RetryAfterThrottlerGuard },
  ],
})
export class AppModule implements NestModule {
  /**
   * Security headers live here, not in `main.ts`: the e2e suite builds the app
   * from this module and never runs the bootstrap function, so a header applied
   * there is a header nobody tests.
   */
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(SecurityHeadersMiddleware).forRoutes('*');
  }
}