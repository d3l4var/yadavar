import { BadRequestException, CallHandler, ExecutionContext } from '@nestjs/common';
import { of } from 'rxjs';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { UuidParamsInterceptor } from './uuid-params.interceptor';
import { AppError } from './app-error';

/** Unit tests for the global error contract (API Spec §4, Security §10.3 API8). */
describe('AllExceptionsFilter', () => {
  const run = (exception: unknown): { status: number; body: any } => {
    let status = 0;
    let body: any = null;
    const res = {
      status: (code: number) => {
        status = code;
        return {
          json: (payload: unknown) => {
            body = payload;
          },
        };
      },
    };
    const host = {
      switchToHttp: () => ({
        getResponse: () => res,
        getRequest: () => ({ method: 'GET', url: '/api/v1/tasks/not-a-uuid' }),
      }),
    } as unknown as ExecutionContext;

    new AllExceptionsFilter().catch(exception, host as never);
    return { status, body };
  };

  const prismaError = (code: string, message = 'Invalid `prisma.tasks.findFirst()` invocation') =>
    Object.assign(new Error(message), { code, name: 'PrismaClientKnownRequestError' });

  it('maps a malformed UUID (P2023) to 400 without leaking the query', () => {
    const { status, body } = run(prismaError('P2023'));

    expect(status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.message).not.toContain('prisma');
    expect(body.error.message).not.toContain('findFirst');
  });

  it('maps a missing record (P2025) to 404', () => {
    const { status, body } = run(prismaError('P2025'));
    expect(status).toBe(404);
    expect(body.error.code).toBe('NOT_FOUND');
  });

  it('maps a unique violation (P2002) to 409', () => {
    const { status, body } = run(prismaError('P2002'));
    expect(status).toBe(409);
    expect(body.error.code).toBe('CONFLICT_STATUS');
  });

  it('maps an oversized body to 413 PAYLOAD_TOO_LARGE', () => {
    const { status, body } = run(Object.assign(new Error('request entity too large'), { type: 'entity.too.large' }));
    expect(status).toBe(413);
    expect(body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('maps a malformed JSON body to 400', () => {
    const { status, body } = run(Object.assign(new Error('Unexpected token'), { type: 'entity.parse.failed' }));
    expect(status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('never echoes an unexpected internal error message', () => {
    const { status, body } = run(new Error('connection string postgres://user:pass@host/db failed'));
    expect(status).toBe(500);
    expect(body.error.code).toBe('INTERNAL_ERROR');
    expect(body.error.message).toBe('Internal server error');
    expect(JSON.stringify(body)).not.toContain('postgres://');
  });

  it('keeps domain errors intact', () => {
    const { status, body } = run(AppError.autonomy('Changing a fixed commitment requires explicit confirmation', { entry_id: 'x' }));
    expect(status).toBe(422);
    expect(body.error.code).toBe('AUTONOMY_VIOLATION');
    expect(body.error.details).toEqual({ entry_id: 'x' });
  });

  it('does not send a second response when the 10s cap already answered (headersSent)', () => {
    let called = false;
    const res = {
      headersSent: true,
      status: () => {
        called = true;
        return { json: () => { called = true; } };
      },
    };
    const host = {
      switchToHttp: () => ({
        getResponse: () => res,
        getRequest: () => ({ method: 'POST', url: '/api/v1/agent/ask' }),
      }),
    } as unknown as ExecutionContext;

    // A late handler result after the 503 TIMEOUT must not throw ERR_HTTP_HEADERS_SENT
    // (the log used to show a 500 INTERNAL_ERROR for a request the client saw as 503).
    expect(() => new AllExceptionsFilter().catch(new Error('late handler'), host as never)).not.toThrow();
    expect(called).toBe(false);
  });
});

describe('UuidParamsInterceptor', () => {
  const ctx = (params: Record<string, string>) =>
    ({
      getType: () => 'http',
      switchToHttp: () => ({ getRequest: () => ({ params }) }),
    }) as unknown as ExecutionContext;

  const next: CallHandler = { handle: () => of('ok') };

  it('rejects a malformed id with 400 before the handler runs', () => {
    const interceptor = new UuidParamsInterceptor();
    expect(() => interceptor.intercept(ctx({ id: 'not-a-uuid' }), next)).toThrow(BadRequestException);
  });

  it('accepts a well-formed UUID', () => {
    const interceptor = new UuidParamsInterceptor();
    expect(() => interceptor.intercept(ctx({ id: '247a24e1-2c50-49ea-bea4-17aebb1d4209' }), next)).not.toThrow();
  });

  it('ignores path params that are not identifiers', () => {
    const interceptor = new UuidParamsInterceptor();
    expect(() => interceptor.intercept(ctx({ date: '2026-12-09', slug: 'hello' }), next)).not.toThrow();
  });

  it('checks nested step ids too', () => {
    const interceptor = new UuidParamsInterceptor();
    expect(() => interceptor.intercept(ctx({ id: '247a24e1-2c50-49ea-bea4-17aebb1d4209', stepId: 'oops' }), next)).toThrow(
      BadRequestException,
    );
  });
});
