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

  static forbidden(message = 'Forbidden', details?: Record<string, unknown>) {
    return new AppError('FORBIDDEN', message, 403, details);
  }

  /**
   * P3.4 — OAuth client/token failures. 401 with `WWW-Authenticate` semantics is
   * what an OAuth client library expects; a 403 would make it retry instead of
   * asking for a new token.
   */
  static unauthorized(message = 'Unauthorized') {
    return new AppError('INVALID_CLIENT', message, 401);
  }

  static validation(message: string, details?: Record<string, unknown>) {
    return new AppError('VALIDATION_ERROR', message, 400, details);
  }

  /** A lost race: another request already did what this one was about to do. */
  static conflict(message: string, details?: Record<string, unknown>) {
    return new AppError('CONFLICT', message, 409, details);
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

  /** PS1 — an account has spent its AI allowance for the period. */
  static quotaExceeded(message: string, details?: Record<string, unknown>) {
    return new AppError('AI_QUOTA_EXHAUSTED', message, 429, details);
  }

  /** PS1 — the catalogue has no model that may serve this request. */
  static serviceUnavailable(message: string, details?: Record<string, unknown>) {
    return new AppError('MODEL_UNAVAILABLE', message, 503, details);
  }
}
