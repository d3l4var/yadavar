import { Body, Controller, Delete, Get, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../../common/auth/current-user.decorator';
import { ZodValidationPipe } from '../../common/http/zod.pipe';
import { scaled } from '../../common/http/throttle';
import { ProviderService, type ProviderView } from './provider.service';

const SaveSchema = z.object({
  base_url: z.string().trim().min(8).max(300),
  api_key: z.string().trim().min(8).max(300).optional(),
  model: z.string().trim().min(1).max(120),
});

const ModelsQuerySchema = z.object({
  base_url: z.string().trim().min(8).max(300).optional(),
  api_key: z.string().trim().min(8).max(300).optional(),
});

/**
 * BYOK — the user's AI provider settings.
 *
 * The key goes in on PUT and never comes back out: the view carries the last
 * four characters (`key_hint`) so a user can recognise which key is stored.
 * Every route is the caller's own row, so there is no id in any path.
 */
@Throttle({ minute: { limit: scaled(20), ttl: 60_000 }, hour: { limit: scaled(300), ttl: 3_600_000 } })
@Controller('ai/provider')
export class ProviderController {
  constructor(private readonly providers: ProviderService) {}

  @Get()
  view(@CurrentUser() user: AuthUser): Promise<ProviderView> {
    return this.providers.view(user.userId);
  }

  @Get('models')
  models(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(ModelsQuerySchema)) query: z.infer<typeof ModelsQuerySchema>) {
    return this.providers.listModels(user.userId, { base_url: query.base_url, key: query.api_key });
  }

  @Put()
  save(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(SaveSchema)) body: z.infer<typeof SaveSchema>,
  ): Promise<ProviderView> {
    return this.providers.save(user.userId, {
      base_url: body.base_url,
      key: body.api_key,
      model: body.model,
    });
  }

  @Delete()
  remove(@CurrentUser() user: AuthUser): Promise<ProviderView> {
    return this.providers.remove(user.userId);
  }
}
