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
  preferences: z.record(z.unknown()).nullable().optional(),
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
    const u = await this.prisma.users.update({
      where: { id: user.userId },
      data: {
        ...(body.display_name !== undefined ? { display_name: body.display_name } : {}),
        ...(body.timezone !== undefined ? { timezone: body.timezone } : {}),
        ...(body.locale !== undefined ? { locale: body.locale } : {}),
        ...(body.preferences !== undefined
          ? {
              // Prisma distinguishes "set JSON null" from "leave alone"; a plain
              // `null` is not accepted for a Json column.
              preferences: body.preferences === null ? Prisma.JsonNull : (body.preferences as Prisma.InputJsonValue),
            }
          : {}),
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
}
