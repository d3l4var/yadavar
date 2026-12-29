import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ZodError } from 'zod';
import { AppError } from './app-error';

/** Prisma error codes translated into stable API error codes. */
const PRISMA_CODES: Record<string, { status: number; code: string; message: string }> = {
  // Invalid input for a column — e.g. a malformed UUID reaching PostgreSQL.
  P2023: { status: 400, code: 'VALIDATION_ERROR', message: 'Invalid identifier or value format' },
  P2007: { status: 400, code: 'VALIDATION_ERROR', message: 'Invalid value format' },
  // A database CHECK/constraint rejected the value (e.g. blank content).
  P2004: { status: 400, code: 'VALIDATION_ERROR', message: 'Value violates a data constraint' },
  // Record required by the operation does not exist.
  P2025: { status: 404, code: 'NOT_FOUND', message: 'Resource not found' },
  // Unique constraint failed.
  P2002: { status: 409, code: 'CONFLICT_STATUS', message: 'Resource already exists' },
  // Foreign key / required relation violated.
  P2003: { status: 409, code: 'CONFLICT_STATUS', message: 'Related resource constraint violated' },
  P2014: { status: 409, code: 'CONFLICT_STATUS', message: 'Operation would break a required relation' },
};

function prismaCode(exception: unknown): string | null {
  if (!exception || typeof exception !== 'object') return null;
  const code = (exception as { code?: unknown }).code;
  return typeof code === 'string' && /^P\d{4}$/.test(code) ? code : null;
}

function bodyParserType(exception: unknown): string | null {
  if (!exception || typeof exception !== 'object') return null;
  const type = (exception as { type?: unknown }).type;
  return typeof type === 'string' && type.startsWith('entity.') ? type : null;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    const req = host.switchToHttp().getRequest();

    let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message = 'Internal server error';
    let details: unknown;
    let logAsError = true;

    if (exception instanceof AppError) {
      status = exception.status;
      code = exception.code;
      message = exception.message;
      details = exception.details;
      logAsError = status >= 500;
    } else if (exception instanceof ZodError) {
      status = 400;
      code = 'VALIDATION_ERROR';
      message = 'Request validation failed';
      details = exception.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      logAsError = false;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse() as { message?: unknown; details?: unknown; code?: unknown };
      const raw = typeof body === 'string' ? body : (body?.message ?? exception.message);
      message = Array.isArray(raw) ? raw.map(String).join('; ') : String(raw);
      code =
        status === 401
          ? 'AUTH_REQUIRED'
          : status === 403
            ? 'FORBIDDEN'
            : status === 404
              ? 'NOT_FOUND'
              : status === 429
                ? 'RATE_LIMIT_EXCEEDED'
                : status === 413
                  ? 'PAYLOAD_TOO_LARGE'
                  : status === 400
                    ? 'VALIDATION_ERROR'
                    : 'HTTP_ERROR';
      details = typeof body === 'object' ? body?.details : undefined;
      // A guard that throws `{ code, required }` knows more than the status does:
      // keep its code and surface the extra fields instead of flattening them into
      // "Forbidden Exception" with no reason.
      if (typeof body === 'object' && body && typeof body.code === 'string') {
        code = body.code;
        const { code: _code, message: _message, details: _details, ...rest } = body as Record<string, unknown>;
        if (details === undefined && Object.keys(rest).length > 0) details = rest;
      }
      logAsError = status >= 500;
    } else if (prismaCode(exception)) {
      const mapped = PRISMA_CODES[prismaCode(exception)!];
      if (mapped) {
        status = mapped.status;
        code = mapped.code;
        message = mapped.message;
      }
      // Unmapped Prisma codes stay 500 with a generic message; the detail is logged only.
      logAsError = status >= 500;
    } else if (bodyParserType(exception)) {
      if (bodyParserType(exception) === 'entity.too.large') {
        status = 413;
        code = 'PAYLOAD_TOO_LARGE';
        message = 'Request body is too large';
      } else {
        status = 400;
        code = 'VALIDATION_ERROR';
        message = 'Malformed request body';
      }
      logAsError = false;
    }

    // Never leak internals (Prisma query text, stack frames) to the client.
    if (status >= 500) {
      message = 'Internal server error';
      details = undefined;
    }

    if (logAsError) {
      this.logger.error(
        `${req?.method} ${req?.url} -> ${status} ${code}: ${(exception as Error)?.message ?? String(exception)}`,
        (exception as Error)?.stack,
      );
    } else if (status >= 400) {
      this.logger.warn(`${req?.method} ${req?.url} -> ${status} ${code}: ${message}`);
    }

    // The 10s request cap (main.ts, API4) may already have answered with 503
    // TIMEOUT. A late handler result must not try to send a second response:
    // Express throws "Cannot set headers after they are sent to the client" and
    // the log shows a 500 INTERNAL_ERROR for a request the client saw as 503.
    if (res.headersSent) return;

    res.status(status).json({ success: false, error: { code, message, details: details ?? null } });
  }
}