import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerLimitDetail } from '@nestjs/throttler';

/**
 * RFC 6585 §4: a 429 SHOULD carry Retry-After. The stock guard throws without
 * it, so a throttled client cannot tell how long the window is — the storage
 * already knows (timeToBlockExpire / timeToExpire, in milliseconds).
 *
 * The header is set before the exception is thrown so the exception filter's
 * response still carries it.
 */
@Injectable()
export class RetryAfterThrottlerGuard extends ThrottlerGuard {
  protected async throwThrottlingException(context: ExecutionContext, detail: ThrottlerLimitDetail): Promise<void> {
    const res = context.switchToHttp().getResponse();
    const ms = detail.timeToBlockExpire > 0 ? detail.timeToBlockExpire : detail.timeToExpire;
    if (Number.isFinite(ms) && ms > 0) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(ms / 1000))));
    }
    return super.throwThrottlingException(context, detail);
  }
}
