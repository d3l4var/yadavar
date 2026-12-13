import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';

/**
 * Security headers as middleware, not as a line in `main.ts`.
 *
 * They used to be applied in the bootstrap function, which meant the e2e suite —
 * which builds the app from `AppModule` and never runs `main.ts` — could not see
 * them, and any other embedder of this app would silently lose them. A middleware
 * is part of the application, so the tests can assert what production sends.
 *
 * CSP is left to nginx: the API returns JSON and the SPA is served by the same
 * origin, so one policy at the edge is easier to keep true than two that can drift.
 */
@Injectable()
export class SecurityHeadersMiddleware implements NestMiddleware {
  private readonly handler = helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });

  use(req: Request, res: Response, next: NextFunction) {
    this.handler(req, res, next);
  }
}
