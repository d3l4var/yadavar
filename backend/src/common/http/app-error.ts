export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }

  static notFound(entity: string, id?: string) {
    return new AppError('NOT_FOUND', id ? `${entity} ${id} not found` : `${entity} not found`, 404);
  }

  static forbidden(message = 'Forbidden') {
    return new AppError('FORBIDDEN', message, 403);
  }

  static validation(message: string, details?: Record<string, unknown>) {
    return new AppError('VALIDATION_ERROR', message, 400, details);
  }

  static conflictTime(message: string, details?: Record<string, unknown>) {
    return new AppError('CONFLICT_TIME', message, 409, details);
  }

  static privacy(message: string, details?: Record<string, unknown>) {
    return new AppError('PRIVACY_VIOLATION', message, 422, details);
  }

  static autonomy(message: string, details?: Record<string, unknown>) {
    return new AppError('AUTONOMY_VIOLATION', message, 422, details);
  }

  static changeSetPending(message: string, details?: Record<string, unknown>) {
    return new AppError('CHANGE_SET_PENDING', message, 422, details);
  }
}
