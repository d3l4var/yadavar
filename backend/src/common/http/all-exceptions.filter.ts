import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ZodError } from 'zod';
import { AppError } from './app-error';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    const req = host.switchToHttp().getRequest();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message = 'Internal server error';
    let details: unknown;

    if (exception instanceof AppError) {
      status = exception.status;
      code = exception.code;
      message = exception.message;
      details = exception.details;
    } else if (exception instanceof ZodError) {
      status = 400;
      code = 'VALIDATION_ERROR';
      message = 'Request validation failed';
      details = exception.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse() as any;
      message = typeof body === 'string' ? body : body?.message ?? exception.message;
      if (Array.isArray(message)) message = message.join('; ');
      code =
        status === 401 ? 'AUTH_REQUIRED' : status === 403 ? 'FORBIDDEN' : status === 404 ? 'NOT_FOUND' : status === 429 ? 'RATE_LIMIT_EXCEEDED' : status === 400 ? 'VALIDATION_ERROR' : 'HTTP_ERROR';
      details = typeof body === 'object' ? body?.details : undefined;
    } else if (exception instanceof Error) {
      message = exception.message;
      this.logger.error(`${req?.method} ${req?.url} -> ${exception.message}`, exception.stack);
    }

    if (status >= 500) this.logger.error(`${req?.method} ${req?.url} -> ${code}: ${message}`);

    res.status(status).json({ success: false, error: { code, message, details: details ?? null } });
  }
}
