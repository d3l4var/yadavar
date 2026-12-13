import { Body, Controller, Get, Patch } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { PrismaService } from '../common/prisma/prisma.service';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { AppError } from '../common/http/app-error';

/** A timezone is only accepted if the runtime can actually format with it. */
const IanaTimezone = z.string().max(50).refine(
  (zone) => {
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: zone }).format(0);
      return true;
    } catch {
      return false;
    }
  },
  { message: 'timezone must be a valid IANA zone (e.g. Asia/Tehran)' },
);

const UpdateProfileSchema = z.object({
  display_name: z.string().max(100).nullable().optional(),
  timezone: IanaTimezone.optional(),
  locale: z.string().max(10).optional(),
  preferences: z.record(z.string(), z.unknown()).nullable().optional(),
});

@Controller('users')
export class UsersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const u = await this.prisma.users.findUnique({ where: { id: user.userId } });
    if (!u || u.deleted_at) throw AppError.notFound('User', user.userId);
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

  @Patch('me')
  async update(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(UpdateProfileSchema)) body: z.infer<typeof UpdateProfileSchema>) {
    // `preferences` is merged, not replaced. The client sends the keys it changed
    // (theme, season, manual location) from a snapshot it read at sign-in; writing
    // that snapshot back wholesale deleted every key another screen had added in
    // the meantime — saving a place and then switching the theme lost the place.
    // A key set to `null` still clears it, and `preferences: null` clears all.
    const preferences = body.preferences === undefined ? undefined : await this.mergePreferences(user.userId, body.preferences);

    const u = await this.prisma.users.update({
      where: { id: user.userId },
      data: {
        ...(body.display_name !== undefined ? { display_name: body.display_name } : {}),
        ...(body.timezone !== undefined ? { timezone: body.timezone } : {}),
        ...(body.locale !== undefined ? { locale: body.locale } : {}),
        ...(preferences !== undefined ? { preferences } : {}),
      },
    });
    return {
      id: u.id,
      email: u.email,
      display_name: u.display_name,
      timezone: u.timezone,
      locale: u.locale,
      preferences: u.preferences,
    };
  }

  /**
   * Shallow merge of the incoming preferences over the stored object, under a row
   * lock so two tabs cannot lose each other's keys.
   */
  private async mergePreferences(userId: string, incoming: Record<string, unknown> | null): Promise<Prisma.InputJsonValue | typeof Prisma.JsonNull> {
    if (incoming === null) return Prisma.JsonNull;
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ preferences: Prisma.JsonValue }>>`
        SELECT preferences FROM users WHERE id = ${userId}::uuid FOR UPDATE
      `;
      const current = (rows[0]?.preferences ?? {}) as Record<string, unknown>;
      const merged: Record<string, unknown> = { ...current };
      for (const [key, value] of Object.entries(incoming)) {
        if (value === null) delete merged[key];
        else merged[key] = value;
      }
      return merged as Prisma.InputJsonValue;
    });
  }
}