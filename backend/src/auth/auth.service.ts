import type { users } from '@prisma/client';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';
import { AppError } from '../common/http/app-error';
import { LoginInput, RegisterInput } from './auth.schemas';
import { jwtSecret } from '../common/config/security';

/** What the JWT actually carries — verified, then read field by field. */
interface TokenPayload {
  sub: string;
  email: string;
  type: 'access' | 'refresh';
  jti?: string;
  iat?: number;
  exp?: number;
}

const REFRESH_PREFIX = 'yadavar:refresh:';
/** When the account last changed its password (epoch seconds) — old refresh tokens end cleanly. */
const PWD_CHANGED_PREFIX = 'yadavar:pwdchanged:';
const LOGIN_FAIL_PREFIX = 'yadavar:loginfail:';
/** Progressive lockout after 5 consecutive failures (Security Architecture §5). */
const LOCKOUT_DELAYS_MS = [1_000, 2_000, 5_000, 15_000];
const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_MAX_ATTEMPTS = 10;
const LOCKOUT_WINDOW_SECONDS = 15 * 60;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
  ) {}

  private get accessTtl() {
    return Number(this.config.get('JWT_EXPIRES_IN_SECONDS', 3600));
  }

  private get refreshTtl() {
    return Number(this.config.get('JWT_REFRESH_EXPIRES_IN_SECONDS', 60 * 60 * 24 * 30));
  }

  private async issueTokens(user: { id: string; email: string }) {
    const access_token = await this.jwt.signAsync(
      { sub: user.id, email: user.email, type: 'access' },
      { secret: jwtSecret(this.config), expiresIn: this.accessTtl },
    );
    const jti = randomUUID();
    const refresh_token = await this.jwt.signAsync(
      { sub: user.id, email: user.email, type: 'refresh', jti },
      { secret: jwtSecret(this.config), expiresIn: this.refreshTtl },
    );
    await this.redis.setEx(`${REFRESH_PREFIX}${user.id}:${jti}`, '1', this.refreshTtl);
    return { access_token, refresh_token, expires_in: this.accessTtl };
  }

  async register(input: RegisterInput) {
    const email = input.email.toLowerCase().trim();
    const exists = await this.prisma.users.findUnique({ where: { email } });
    if (exists) throw new AppError('CONFLICT_STATUS', 'Email already registered', 409);
    const password_hash = await argon2.hash(input.password, { type: argon2.argon2id });

    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.users.create({
        data: {
          email,
          password_hash,
          display_name: input.display_name ?? null,
          timezone: input.timezone ?? 'Asia/Tehran',
          locale: input.locale ?? 'fa',
          // The client resolves its language from `preferences.language`; leaving
          // it unset made a fresh account fall back to the *browser's* language,
          // so the same account spoke English in an English browser and Persian
          // in a Persian one. Write the locale the account was created with.
          preferences: { language: input.locale ?? 'fa' },
        },
      });
      // Every user gets a default calendar and an active planning profile (MVP bootstrap).
      await tx.calendars.create({
        data: { user_id: created.id, name: 'تقویم من', timezone: created.timezone, default_view: 'week' },
      });
      const profile = await tx.planning_profiles.create({
        data: { user_id: created.id, name: 'پیش‌فرض', version: 1, is_active: true },
      });
      await tx.planning_methods.createMany({
        data: [
          { profile_id: profile.id, method_type: 'TIME_BLOCKING', is_enabled: true, configuration: {} },
          { profile_id: profile.id, method_type: 'MIT', is_enabled: true, configuration: {} },
          { profile_id: profile.id, method_type: 'FLEXIBLE', is_enabled: true, configuration: {} },
        ],
      });
      await tx.planning_rules.createMany({
        data: [
          { profile_id: profile.id, rule_type: 'FIXED_NON_MOVABLE', rule_value: {} },
          { profile_id: profile.id, rule_type: 'DAILY_FLOATING', rule_value: {} },
          { profile_id: profile.id, rule_type: 'REST_INCLUDED', rule_value: { minutes: 15 } },
        ],
      });
      await tx.autonomy_policies.createMany({
        data: [
          { profile_id: profile.id, change_type: 'FLOATING_MOVE', autonomy_level: 'AUTO' },
          { profile_id: profile.id, change_type: 'TIME_ADJUST', autonomy_level: 'AUTO' },
          { profile_id: profile.id, change_type: 'TASK_SPLIT', autonomy_level: 'SUGGEST' },
          { profile_id: profile.id, change_type: 'FIXED_CHANGE', autonomy_level: 'USER_APPROVAL' },
          { profile_id: profile.id, change_type: 'FIXED_RESCHEDULE', autonomy_level: 'USER_APPROVAL' },
          { profile_id: profile.id, change_type: 'DELETE', autonomy_level: 'USER_APPROVAL' },
          { profile_id: profile.id, change_type: 'PROTECTED_CHANGE', autonomy_level: 'FORBIDDEN' },
        ],
      });
      return created;
    });

    return { user: this.publicUser(user), tokens: await this.issueTokens(user) };
  }

  async login(input: LoginInput, ip?: string) {
    const email = input.email.toLowerCase().trim();
    const failKey = `${LOGIN_FAIL_PREFIX}${ip ?? 'unknown'}:${email}`;
    await this.applyLockoutDelay(failKey);

    const user = await this.prisma.users.findUnique({ where: { email } });
    // Always run a hash comparison so a missing account is not distinguishable by timing.
    const hash = user?.password_hash ?? (await this.dummyHash());
    const passwordOk = await argon2.verify(hash, input.password).catch(() => false);
    const active = !!user && !user.deleted_at && user.status === 'ACTIVE';

    if (!active || !passwordOk) {
      await this.registerFailure(failKey);
      throw new UnauthorizedException('Invalid credentials');
    }

    await this.redis.del(failKey);
    await this.prisma.users.update({ where: { id: user.id }, data: { last_login_at: new Date() } });
    return { user: this.publicUser(user), tokens: await this.issueTokens(user) };
  }

  /** Sleeps progressively (1s → 2s → 5s → 15s) and hard-blocks after 10 failures. */
  private async applyLockoutDelay(key: string): Promise<void> {
    const raw = await this.redis.get(key);
    const failures = Number(raw ?? 0);
    if (failures >= LOCKOUT_MAX_ATTEMPTS) {
      throw new AppError('RATE_LIMIT_EXCEEDED', 'Too many failed attempts. Try again later.', 429);
    }
    if (failures >= LOCKOUT_THRESHOLD) {
      const delay = LOCKOUT_DELAYS_MS[Math.min(failures - LOCKOUT_THRESHOLD, LOCKOUT_DELAYS_MS.length - 1)];
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  private async registerFailure(key: string): Promise<void> {
    await this.redis.incrWithTtl(key, LOCKOUT_WINDOW_SECONDS);
  }

  /** A real Argon2id hash of a random string, so unknown-account logins cost the same. */
  private dummyHashPromise?: Promise<string>;
  private dummyHash(): Promise<string> {
    this.dummyHashPromise ??= argon2.hash(randomUUID(), { type: argon2.argon2id });
    return this.dummyHashPromise;
  }

  async refresh(refreshToken: string) {
    let payload: TokenPayload;
    try {
      payload = await this.jwt.verifyAsync<TokenPayload>(refreshToken, {
        secret: jwtSecret(this.config),
      });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (payload.type !== 'refresh' || !payload.jti) throw new UnauthorizedException('Invalid refresh token');

    const key = `${REFRESH_PREFIX}${payload.sub}:${payload.jti}`;
    // GETDEL is atomic: exactly one concurrent request can consume the token.
    const consumed = await this.redis.takeOnce(key);
    if (!consumed) {
      // A validly signed token that is no longer stored was either rotated away
      // (theft) or revoked by a password change. A password change is not theft:
      // a device still holding its old refresh token must not sign out the device
      // that just changed the password, so tokens issued before the change end
      // with a plain 401 and no alarm. Anything newer is a reused token.
      const changedAt = await this.redis.get(`${PWD_CHANGED_PREFIX}${payload.sub}`);
      if (changedAt !== null && (payload.iat ?? 0) <= Number(changedAt)) {
        throw new UnauthorizedException('Session ended by a password change');
      }
      await this.redis.deleteByPattern(`${REFRESH_PREFIX}${payload.sub}:*`).catch(() => 0);
      throw new UnauthorizedException('Refresh token already used; all sessions revoked');
    }

    const user = await this.prisma.users.findUnique({ where: { id: payload.sub } });
    if (!user || user.deleted_at) throw new UnauthorizedException('User not found');
    return this.issueTokens(user);
  }

  /**
   * Change the password of the signed-in account.
   *
   * The current password is verified with the same Argon2id hash as login; a
   * wrong current password is a validation error with a machine reason so the
   * client can say «رمز فعلی درست نیست» in the account's language. On success
   * every refresh session is revoked (tokens live in Redis under
   * `yadavar:refresh:<userId>:<jti>`) and a fresh token pair is issued so the
   * device that changed the password stays signed in while other sessions die.
   * The change is stamped under `yadavar:pwdchanged:<userId>` so an old token
   * coming back later gets a clean 401 instead of tripping the reuse alarm.
   */
  async changePassword(userId: string, current: string, next: string) {
    const user = await this.prisma.users.findUnique({ where: { id: userId } });
    if (!user || user.deleted_at) throw AppError.notFound('User', userId);
    const ok = await argon2.verify(user.password_hash, current).catch(() => false);
    if (!ok) {
      throw AppError.validation('current password is incorrect', { reason: 'INVALID_CURRENT_PASSWORD' });
    }
    if (current === next) {
      throw AppError.validation('new password must differ from the current one', { reason: 'SAME_PASSWORD' });
    }
    const password_hash = await argon2.hash(next, { type: argon2.argon2id });
    await this.prisma.users.update({ where: { id: user.id }, data: { password_hash } });
    await this.redis.deleteByPattern(`${REFRESH_PREFIX}${user.id}:*`).catch(() => 0);
    // Stamped so an old refresh token that shows up later is treated as «ended by a
    // password change» rather than as a stolen token — see refresh().
    await this.redis.setEx(`${PWD_CHANGED_PREFIX}${user.id}`, String(Math.floor(Date.now() / 1000)), this.refreshTtl);
    return { user: this.publicUser(user), ...(await this.issueTokens(user)) };
  }

  async logout(userId: string, refreshToken?: string) {
    if (refreshToken) {
      try {
        const payload = await this.jwt.verifyAsync<TokenPayload>(refreshToken, {
          secret: jwtSecret(this.config),
        });
        if (payload?.jti) await this.redis.del(`${REFRESH_PREFIX}${userId}:${payload.jti}`);
      } catch {
        /* already invalid — nothing to revoke */
      }
    }
    return { logged_out: true };
  }

  async me(userId: string) {
    const user = await this.prisma.users.findUnique({ where: { id: userId } });
    if (!user || user.deleted_at) throw AppError.notFound('User', userId);
    return this.publicUser(user);
  }

  private publicUser(u: users) {
    return {
      id: u.id,
      email: u.email,
      display_name: u.display_name,
      timezone: u.timezone,
      locale: u.locale,
      preferences: u.preferences,
      status: u.status,
      created_at: u.created_at,
    };
  }
}