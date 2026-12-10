import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { EventBusService } from '../common/event-bus/event-bus.service';

export interface CreateTokenDto {
  source_id: string;
  name: string;
  scopes: string[];
  allowed_ips?: string[];
  expires_at?: string;
}

export interface CreateTokenResult {
  token_id: string;
  token: string; // only returned once
  token_prefix: string;
  source_id: string;
  scopes: string[];
  expires_at: string | null;
}

export interface TokenValidation {
  valid: boolean;
  reason?: string;
  token_id?: string;
  user_id?: string;
  source_id?: string;
  scopes?: string[];
  allowed_ips?: string[];
}

export const TOKEN_PREFIX = 'ydv_sk_';

/**
 * Service Token management — External Integration Architecture §3.
 *
 * Tokens are scoped credentials that let external services talk to the
 * API on the user's behalf. The token value is shown exactly once at
 * creation; afterwards only the SHA-256 hash is stored.
 *
 * BUG 6,13 FIX: all Prisma model/field names corrected to snake_case,
 * and the silent .catch(() => {}) on last_used_at update is replaced
 * with a Logger.warn so connection issues are visible.
 */
@Injectable()
export class ServiceTokenService {
  private readonly logger = new Logger(ServiceTokenService.name);

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private events: EventBusService,
  ) {}

  async create(userId: string, dto: CreateTokenDto): Promise<CreateTokenResult> {
    const token = TOKEN_PREFIX + randomBytes(32).toString('hex');
    const tokenHash = sha256(token);
    const tokenPrefix = token.substring(0, 10);

    const record = await this.prisma.service_tokens.create({
      data: {
        user_id: userId,
        source_id: dto.source_id,
        name: dto.name,
        token_hash: tokenHash,
        token_prefix: tokenPrefix,
        scopes: dto.scopes,
        allowed_ips: dto.allowed_ips ?? [],
        expires_at: dto.expires_at ? new Date(dto.expires_at) : null,
      },
    });

    await this.audit.log({
      actorType: 'EXTERNAL',
      actorId: dto.source_id,
      userId,
      action: 'WRITE',
      targetEntity: 'service_tokens',
      targetId: record.id,
      reason: 'Service token created',
    });

    this.events.emit({
      type: 'token.created',
      userId,
      payload: { tokenId: record.id, sourceId: dto.source_id },
      timestamp: new Date(),
    });

    return {
      token_id: record.id,
      token,
      token_prefix: tokenPrefix,
      source_id: dto.source_id,
      scopes: dto.scopes,
      expires_at: dto.expires_at ?? null,
    };
  }

  async list(userId: string) {
    const tokens = await this.prisma.service_tokens.findMany({
      where: { user_id: userId, revoked_at: null },
      orderBy: { created_at: 'desc' },
      select: {
        id: true,
        source_id: true,
        name: true,
        token_prefix: true,
        scopes: true,
        allowed_ips: true,
        expires_at: true,
        last_used_at: true,
        created_at: true,
      },
    });
    return {
      success: true,
      data: tokens,
    };
  }

  async validate(token: string): Promise<TokenValidation> {
    if (!token.startsWith(TOKEN_PREFIX)) {
      return { valid: false, reason: 'INVALID_FORMAT' };
    }
    const tokenHash = sha256(token);
    const record = await this.prisma.service_tokens.findFirst({
      where: { token_hash: tokenHash, revoked_at: null },
    });
    if (!record) return { valid: false, reason: 'NOT_FOUND' };
    if (record.expires_at && record.expires_at < new Date()) {
      return { valid: false, reason: 'EXPIRED' };
    }

    // Update last_used_at — fire-and-forget but with a warning on failure
    // (BUG 13: the original .catch(() => {}) silently swallowed errors)
    this.prisma.service_tokens
      .update({
        where: { id: record.id },
        data: { last_used_at: new Date() },
      })
      .catch((err) => {
        this.logger.warn(
          `Failed to update last_used_at for token ${record.token_prefix}: ${err.message}`,
        );
      });

    return {
      valid: true,
      token_id: record.id,
      user_id: record.user_id,
      source_id: record.source_id,
      scopes: record.scopes,
      allowed_ips: record.allowed_ips,
    };
  }

  async revoke(userId: string, tokenId: string): Promise<void> {
    const result = await this.prisma.service_tokens.updateMany({
      where: { id: tokenId, user_id: userId, revoked_at: null },
      data: { revoked_at: new Date() },
    });
    if (result.count === 0) {
      // not found or already revoked — idempotent
      return;
    }

    await this.audit.log({
      actorType: 'EXTERNAL',
      userId,
      action: 'WRITE',
      targetEntity: 'service_tokens',
      targetId: tokenId,
      reason: 'Service token revoked',
    });

    this.events.emit({
      type: 'token.revoked',
      userId,
      payload: { tokenId },
      timestamp: new Date(),
    });
  }
}

function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}
