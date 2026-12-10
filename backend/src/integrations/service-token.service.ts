import { Injectable } from '@nestjs/common';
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
 */
@Injectable()
export class ServiceTokenService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private events: EventBusService,
  ) {}

  async create(userId: string, dto: CreateTokenDto): Promise<CreateTokenResult> {
    const token = TOKEN_PREFIX + randomBytes(32).toString('hex');
    const tokenHash = sha256(token);
    const tokenPrefix = token.substring(0, 10);

    const record = await this.prisma.serviceToken.create({
      data: {
        userId,
        sourceId: dto.source_id,
        name: dto.name,
        tokenHash,
        tokenPrefix,
        scopes: dto.scopes,
        allowedIps: dto.allowed_ips ?? [],
        expiresAt: dto.expires_at ? new Date(dto.expires_at) : null,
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
    const tokens = await this.prisma.serviceToken.findMany({
      where: { userId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        sourceId: true,
        name: true,
        tokenPrefix: true,
        scopes: true,
        allowedIps: true,
        expiresAt: true,
        lastUsedAt: true,
        createdAt: true,
      },
    });
    return {
      success: true,
      data: tokens.map((t) => ({
        ...t,
        // never expose the hash or full prefix
      })),
    };
  }

  async validate(token: string): Promise<TokenValidation> {
    if (!token.startsWith(TOKEN_PREFIX)) {
      return { valid: false, reason: 'INVALID_FORMAT' };
    }
    const tokenHash = sha256(token);
    const record = await this.prisma.serviceToken.findFirst({
      where: { tokenHash, revokedAt: null },
    });
    if (!record) return { valid: false, reason: 'NOT_FOUND' };
    if (record.expiresAt && record.expiresAt < new Date()) {
      return { valid: false, reason: 'EXPIRED' };
    }

    // Update last_used_at (fire-and-forget)
    this.prisma.serviceToken
      .update({
        where: { id: record.id },
        data: { lastUsedAt: new Date() },
      })
      .catch(() => {});

    return {
      valid: true,
      token_id: record.id,
      user_id: record.userId,
      source_id: record.sourceId,
      scopes: record.scopes,
      allowed_ips: record.allowedIps,
    };
  }

  async revoke(userId: string, tokenId: string): Promise<void> {
    const result = await this.prisma.serviceToken.updateMany({
      where: { id: tokenId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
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
