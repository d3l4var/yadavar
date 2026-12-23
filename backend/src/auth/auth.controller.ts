import type { Request } from 'express';
import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import type { z } from 'zod';
import { AuthService } from './auth.service';
import { ChangePasswordSchema, LoginSchema, RefreshSchema, RegisterSchema } from './auth.schemas';
import { Throttle } from '@nestjs/throttler';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { Public } from '../common/auth/public.decorator';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { scaled } from '../common/http/throttle';

// Auth: 10/min — 100/h (API Spec §17.1)
@Throttle({ minute: { limit: scaled(10), ttl: 60_000 }, hour: { limit: scaled(100), ttl: 3_600_000 } })
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('register')
  async register(@Body(new ZodValidationPipe(RegisterSchema)) body: z.infer<typeof RegisterSchema>) {
    const { user, tokens } = await this.auth.register(body);
    return { user, ...tokens };
  }

  @Public()
  @HttpCode(200)
  @Post('login')
  async login(@Body(new ZodValidationPipe(LoginSchema)) body: z.infer<typeof LoginSchema>, @Req() req: Request) {
    const { user, tokens } = await this.auth.login(body, req.ip);
    return { user, ...tokens };
  }

  @Public()
  @HttpCode(200)
  @Post('refresh')
  async refresh(@Body(new ZodValidationPipe(RefreshSchema)) body: { refresh_token: string }) {
    return this.auth.refresh(body.refresh_token);
  }

  @HttpCode(200)
  @Post('change-password')
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(ChangePasswordSchema)) body: z.infer<typeof ChangePasswordSchema>,
  ) {
    return this.auth.changePassword(user.userId, body.current_password, body.new_password);
  }

  @HttpCode(200)
  @Post('logout')
  async logout(@CurrentUser() user: AuthUser, @Body() body: { refresh_token?: string }) {
    return this.auth.logout(user.userId, body?.refresh_token);
  }

  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.userId);
  }
}
