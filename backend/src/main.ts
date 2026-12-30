import type { NextFunction, Request, Response } from 'express';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { AppModule } from './app.module';
import { ResponseInterceptor } from './common/http/response.interceptor';
import { AllExceptionsFilter } from './common/http/all-exceptions.filter';
import { UuidParamsInterceptor } from './common/http/uuid-params.interceptor';
import { MetricsInterceptor, MetricsService } from './metrics/metrics.module';
import { ConfigService } from '@nestjs/config';
import { corsOrigin } from './common/config/security';
import { installBigIntSerializer } from './common/bigint-serializer';

async function bootstrap() {
  installBigIntSerializer();
  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  // Security headers are applied by SecurityHeadersMiddleware in AppModule, so the
  // e2e suite exercises the same code path as production.
  // API4 (Unrestricted Resource Consumption): cap request handling at 10s.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setTimeout(10_000, () => {
      if (!res.headersSent) res.status(503).json({ success: false, error: { code: 'TIMEOUT', message: 'Request timed out', details: null } });
    });
    next();
  });
  app.setGlobalPrefix('api/v1', { exclude: ['health', 'metrics', 'internal/scheduler/tick', 'internal/scheduler/status'] });
  app.enableCors({ origin: corsOrigin(app.get(ConfigService)), credentials: true });
  app.useGlobalInterceptors(
    new UuidParamsInterceptor(),
    new MetricsInterceptor(app.get(MetricsService)),
    new ResponseInterceptor(),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, '0.0.0.0');
  new Logger('Bootstrap').log(`Yadavar API listening on :${port} (prefix /api/v1)`);
}

void bootstrap();