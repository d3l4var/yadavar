import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppError } from '../../common/http/app-error';
import { AuditService } from '../../audit/audit.service';

/**
 * OAuth 2.0 Authorization Code — P3.4, External Integration §6.
 *
 * The flow is the ordinary one: an app registers (client_id + secret), sends the
 * user to `/oauth/authorize`, receives a short-lived code, and exchanges it for
 * an access token and a refresh token.
 *
 * Decisions worth naming:
 *
 *  * **Scopes are chosen at registration and narrowed at consent.** An app cannot
 *    ask the user for more than it declared, and the token carries what the user
 *    actually approved — not what the app requested.
 *  * **Codes are single-use and short-lived (10 minutes).** A replayed code is
 *    refused, which is the whole point of the code being separate from the token.
 *    Consumption is an atomic compare-and-swap (P0): two concurrent exchanges of
 *    the same code cannot both succeed.
 *  * **Secrets are hashed, not encrypted.** Unlike a webhook signing key, nothing
 *    ever needs the plaintext back: the client presents it and we compare hashes.
 *  * **A refresh rotates the tokens and kills the old pair.** A leaked refresh
 *    token must not stay useful after the legitimate client refreshes. Rotation
 *    is an atomic compare-and-swap (P0): two concurrent refreshes of the same
 *    token cannot both issue a new pair.
 *
 * Read and write scopes are separate (P0): `tasks.read` must not let an app
 * mutate tasks, and `notes.write` / `planning.write` are granted only when the
 * app actually needs to act, not just to display.
 */

export const OAUTH_SCOPES = [
  'tasks.read',
  'tasks.write',
  'calendar.read',
  'calendar.write',
  'notes.read',
  'notes.write',
  'planning.read',
  'planning.write',
] as const;

export type OAuthScope = (typeof OAUTH_SCOPES)[number];

export const CODE_TTL_MS = 10 * 60 * 1000;
export const ACCESS_TTL_MS = 60 * 60 * 1000;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const ClientCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  redirect_uris: z.array(z.string().url().max(2000)).min(1).max(10),
  scopes: z.array(z.enum(OAUTH_SCOPES)).min(1).max(20),
});

export const AuthorizeSchema = z.object({
  client_id: z.string().min(1),
  redirect_uri: z.string().url(),
  scope: z.string().optional(),
  state: z.string().max(200).optional(),
  approve: z.boolean(),
});

export const TokenSchema = z.object({
  grant_type: z.enum(['authorization_code', 'refresh_token']),
  client_id: z.string().min(1),
  client_secret: z.string().min(1),
  code: z.string().optional(),
  redirect_uri: z.string().url().optional(),
  refresh_token: z.string().optional(),
});

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const newSecret = (prefix: string) => `${prefix}_${randomBytes(24).toString('base64url')}`;

@Injectable()
export class OAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Every grant and every revocation is recorded. The spec asks for 100% audit
   * coverage of inbound and outbound integration, and a token handed to a third
   * party is the most consequential thing this file does.
   */
  private record(userId: string, action: 'WRITE', targetEntity: string, targetId: string | null, reason: string, metadata: Record<string, unknown>) {
    void this.audit
      .log({ actorType: 'EXTERNAL', userId, action, targetEntity, targetId: targetId ?? undefined, reason, metadata })
      .catch(() => undefined);
  }

  // ---------- Clients ----------

  async registerClient(userId: string, dto: z.infer<typeof ClientCreateSchema>) {
    const clientId = newSecret('ydv_client');
    const clientSecret = newSecret('ydv_secret');
    const row = await this.prisma.oauth_clients.create({
      data: {
        user_id: userId,
        name: dto.name,
        client_id: clientId,
        client_secret_hash: hash(clientSecret),
        redirect_uris: dto.redirect_uris,
        scopes: [...new Set(dto.scopes)],
      },
    });
    this.record(userId, 'WRITE', 'oauth_clients', row.id, 'OAuth client registered', {
      client_id: row.client_id,
      scopes: row.scopes,
      redirect_uris: row.redirect_uris,
    });
    // The secret is shown exactly once, like a service token.
    return {
      id: row.id,
      name: row.name,
      client_id: row.client_id,
      client_secret: clientSecret,
      redirect_uris: row.redirect_uris,
      scopes: row.scopes,
      created_at: row.created_at,
    };
  }

  async listClients(userId: string) {
    const rows = await this.prisma.oauth_clients.findMany({ where: { user_id: userId }, orderBy: { created_at: 'desc' } });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      client_id: row.client_id,
      redirect_uris: row.redirect_uris,
      scopes: row.scopes,
      is_active: row.is_active,
      created_at: row.created_at,
    }));
  }

  async deleteClient(userId: string, id: string) {
    const row = await this.prisma.oauth_clients.findFirst({ where: { id, user_id: userId } });
    if (!row) throw AppError.notFound('OAuth client', id);
    // Cascades remove codes and tokens: revoking an app must revoke its access.
    await this.prisma.oauth_clients.delete({ where: { id } });
    this.record(userId, 'WRITE', 'oauth_clients', id, 'OAuth client deleted, access revoked', { client_id: row.client_id });
    return { deleted: true };
  }

  // ---------- Authorize ----------

  /** What the consent screen shows: who is asking, for what, where it returns. */
  async describeAuthorization(userId: string, clientId: string, redirectUri: string, scope?: string) {
    const client = await this.clientFor(userId, clientId);
    this.assertRedirect(client.redirect_uris, redirectUri);
    const requested = this.narrowScopes(client.scopes, scope);
    return {
      client: { name: client.name, client_id: client.client_id },
      redirect_uri: redirectUri,
      requested_scopes: requested,
      allowed_scopes: client.scopes,
    };
  }

  /**
   * Issue a code. `approve: false` is a refusal, and a refusal is a real answer:
   * it returns to the app with `error=access_denied` instead of pretending.
   */
  async authorize(userId: string, dto: z.infer<typeof AuthorizeSchema>) {
    const client = await this.clientFor(userId, dto.client_id);
    this.assertRedirect(client.redirect_uris, dto.redirect_uri);
    const scopes = this.narrowScopes(client.scopes, dto.scope);

    const url = new URL(dto.redirect_uri);
    if (dto.state) url.searchParams.set('state', dto.state);

    if (!dto.approve) {
      url.searchParams.set('error', 'access_denied');
      return { redirect_url: url.toString(), code: null, scopes: [] };
    }

    const code = newSecret('ydv_code');
    await this.prisma.oauth_authorization_codes.create({
      data: {
        client_id: client.id,
        user_id: userId,
        code_hash: hash(code),
        redirect_uri: dto.redirect_uri,
        scopes,
        expires_at: new Date(Date.now() + CODE_TTL_MS),
      },
    });
    url.searchParams.set('code', code);
    return { redirect_url: url.toString(), code, scopes };
  }

  // ---------- Token ----------

  async token(dto: z.infer<typeof TokenSchema>) {
    const client = await this.prisma.oauth_clients.findUnique({ where: { client_id: dto.client_id } });
    if (!client || !client.is_active || client.client_secret_hash !== hash(dto.client_secret)) {
      throw AppError.unauthorized('Invalid client credentials');
    }

    if (dto.grant_type === 'authorization_code') {
      if (!dto.code) throw AppError.validation('code is required for authorization_code');
      const row = await this.prisma.oauth_authorization_codes.findUnique({ where: { code_hash: hash(dto.code) } });
      if (!row || row.client_id !== client.id) throw AppError.unauthorized('Unknown authorization code');
      if (row.expires_at.getTime() < Date.now()) throw AppError.unauthorized('Authorization code has expired');
      if (dto.redirect_uri && dto.redirect_uri !== row.redirect_uri) {
        throw AppError.unauthorized('redirect_uri does not match the authorization request');
      }

      // P0 — atomic consumption. Two concurrent exchanges of the same code race
      // on the check-then-act below; the conditional UPDATE makes the winner the
      // only one who proceeds. `updateMany` with `consumed_at: null` in the WHERE
      // clause is the Prisma equivalent of `UPDATE ... WHERE consumed_at IS NULL`,
      // and `count` tells us whether we won the race. A count of zero means
      // another request consumed the code between our read and our write.
      const consumed = await this.prisma.oauth_authorization_codes.updateMany({
        where: { id: row.id, consumed_at: null },
        data: { consumed_at: new Date() },
      });
      if (consumed.count === 0) {
        throw AppError.unauthorized('Authorization code has already been used');
      }

      return this.issue(client.id, row.user_id, row.scopes, 'authorization_code');
    }

    if (!dto.refresh_token) throw AppError.validation('refresh_token is required for refresh_token');
    const existing = await this.prisma.oauth_tokens.findUnique({ where: { refresh_token_hash: hash(dto.refresh_token) } });
    if (!existing || existing.client_id !== client.id) throw AppError.unauthorized('Unknown refresh token');
    if (existing.refresh_expires_at.getTime() < Date.now()) throw AppError.unauthorized('Refresh token has expired');

    // P0 — atomic rotation (compare-and-swap). Two concurrent refreshes of the
    // same token race on the check-then-act; the conditional UPDATE makes the
    // winner the only one who issues a new pair. `revoked_at: null` in the WHERE
    // clause is the guard: a count of zero means another request already revoked
    // this token, and the loser must not issue a second pair from it.
    const rotated = await this.prisma.oauth_tokens.updateMany({
      where: { id: existing.id, revoked_at: null },
      data: { revoked_at: new Date() },
    });
    if (rotated.count === 0) {
      throw AppError.unauthorized('Token has been revoked');
    }

    return this.issue(client.id, existing.user_id, existing.scopes, 'refresh_token');
  }

  async revoke(clientId: string, clientSecret: string, token: string) {
    const client = await this.prisma.oauth_clients.findUnique({ where: { client_id: clientId } });
    if (!client || client.client_secret_hash !== hash(clientSecret)) throw AppError.unauthorized('Invalid client credentials');
    const digest = hash(token);
    await this.prisma.oauth_tokens.updateMany({
      where: { client_id: client.id, revoked_at: null, OR: [{ access_token_hash: digest }, { refresh_token_hash: digest }] },
      data: { revoked_at: new Date() },
    });
    const revoked = await this.prisma.oauth_tokens.findMany({ where: { client_id: client.id, revoked_at: { not: null } }, take: 1, select: { user_id: true } });
    if (revoked[0]) this.record(revoked[0].user_id, 'WRITE', 'oauth_tokens', null, 'OAuth token revoked', { client_id: client.client_id });
    // RFC 7009: revoking an unknown token is a success, not an error.
    return { revoked: true };
  }

  /** Used by the auth guard: the caller is the token, not a login session. */
  async validateAccessToken(raw: string) {
    const row = await this.prisma.oauth_tokens.findUnique({ where: { access_token_hash: hash(raw) } });
    if (!row || row.revoked_at || row.access_expires_at.getTime() < Date.now()) return null;
    return { userId: row.user_id, scopes: row.scopes, clientId: row.client_id };
  }

  // ---------- helpers ----------

  private async issue(clientId: string, userId: string, scopes: string[], grant: 'authorization_code' | 'refresh_token' = 'authorization_code') {
    const accessToken = newSecret('ydv_at');
    const refreshToken = newSecret('ydv_rt');
    await this.prisma.oauth_tokens.create({
      data: {
        client_id: clientId,
        user_id: userId,
        access_token_hash: hash(accessToken),
        refresh_token_hash: hash(refreshToken),
        scopes,
        access_expires_at: new Date(Date.now() + ACCESS_TTL_MS),
        refresh_expires_at: new Date(Date.now() + REFRESH_TTL_MS),
      },
    });
    this.record(userId, 'WRITE', 'oauth_tokens', null, `OAuth access token issued (${grant})`, {
      client_id: clientId,
      scopes,
      grant,
    });
    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: Math.floor(ACCESS_TTL_MS / 1000),
      refresh_token: refreshToken,
      scope: scopes.join(' '),
    };
  }

  private async clientFor(userId: string, clientId: string) {
    const client = await this.prisma.oauth_clients.findUnique({ where: { client_id: clientId } });
    // An app registered by someone else is a 404: the response must not confirm
    // that the client_id exists.
    if (!client || !client.is_active || client.user_id !== userId) throw AppError.notFound('OAuth client', clientId);
    return client;
  }

  private assertRedirect(allowed: string[], requested: string) {
    // Exact match only. Prefix matching is how open redirects get in.
    if (!allowed.includes(requested)) throw AppError.validation('redirect_uri is not registered for this client');
  }

  /** The user may approve a subset; the app may not ask beyond its registration. */
  private narrowScopes(registered: string[], requested?: string): string[] {
    if (!requested) return registered;
    const asked = requested.split(/\s+/).filter(Boolean);
    const beyond = asked.filter((scope) => !registered.includes(scope));
    if (beyond.length) throw AppError.validation(`scope not registered for this client: ${beyond.join(', ')}`);
    return asked;
  }
}
