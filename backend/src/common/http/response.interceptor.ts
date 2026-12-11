import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, map } from 'rxjs';

export interface ApiResponse<T> {
  success: true;
  data: T;
  meta?: Record<string, unknown>;
}

/** Wraps every controller result in the platform envelope { success, data, meta? }. */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      map((payload) => {
        // Plain-text payloads (e.g. the Prometheus scrape at /metrics) must not be
        // wrapped in the JSON envelope.
        if (typeof payload === 'string') return payload;
        if (payload && typeof payload === 'object' && 'success' in payload && 'data' in payload) {
          return payload;
        }
        if (payload && typeof payload === 'object' && 'data' in payload && 'meta' in payload) {
          const shaped = payload as { data: unknown; meta: Record<string, unknown> };
          return { success: true, data: shaped.data, meta: shaped.meta };
        }
        return { success: true, data: payload ?? null };
      }),
    );
  }
}
