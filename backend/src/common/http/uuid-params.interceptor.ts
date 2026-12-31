import { BadRequestException, CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';

/**
 * Rejects malformed identifiers in the path before they reach PostgreSQL.
 *
 * Without this, a request like `GET /tasks/not-a-uuid` reaches Prisma, which
 * raises P2023 ("Error creating UUID, invalid character") and used to surface
 * as a 500 that echoed the failing query. Validating here turns it into a
 * clean 400 and saves a database round-trip.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Path parameters that must always be UUIDs. */
const UUID_PATH_PARAMS = new Set(['id', 'stepId', 'step_id', 'taskId', 'noteId', 'calendarId', 'labelId', 'revisionId']);

@Injectable()
export class UuidParamsInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() === 'http') {
      const params: Record<string, unknown> = context.switchToHttp().getRequest()?.params ?? {};
      for (const key of UUID_PATH_PARAMS) {
        const value = params[key];
        if (typeof value === 'string' && value.length > 0 && !UUID_RE.test(value)) {
          throw new BadRequestException({
            message: `Invalid ${key}: expected a UUID`,
            details: [{ path: key, message: 'must be a UUID' }],
          });
        }
      }
    }
    return next.handle();
  }
}
