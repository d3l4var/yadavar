import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../common/auth/public.decorator';
import { AuthUser, CurrentUser } from '../common/auth/current-user.decorator';
import { UuidParamsInterceptor } from '../common/http/uuid-params.interceptor';
import { ZodValidationPipe } from '../common/http/zod.pipe';
import { PlacesService, SavePlaceSchema } from './places.service';

@Controller('places')
export class PlacesController {
  constructor(private readonly places: PlacesService) {}

  /** Public: the appearance provider mounts before the user signs in. */
  @Public()
  @Get('search')
  search(
    @Query('q') q?: string,
    @Query('limit') limit?: string,
    @Query('lang') lang?: string,
  ) {
    const query = (q ?? '').trim();
    if (query.length > 120) {
      throw new BadRequestException({ message: 'q is too long', details: [{ path: 'q', message: 'max 120 characters' }] });
    }
    const count = Math.min(Math.max(Number(limit) || 8, 1), 20);
    const language = (lang ?? 'fa').slice(0, 5);
    return this.places.search(query, count, language);
  }

  @Get('saved')
  saved(@CurrentUser() user: AuthUser) {
    return this.places.list(user.userId);
  }

  @Post('saved')
  save(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(SavePlaceSchema)) body: z.infer<typeof SavePlaceSchema>) {
    return this.places.save(user.userId, body);
  }

  @UseInterceptors(UuidParamsInterceptor)
  @Delete('saved/:id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.places.remove(user.userId, id);
  }

  @UseInterceptors(UuidParamsInterceptor)
  @Post('saved/:id/activate')
  activate(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.places.activate(user.userId, id);
  }
}

