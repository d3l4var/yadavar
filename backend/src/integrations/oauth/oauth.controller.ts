import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { scaled } from '../../common/http/throttle';
import { JwtAuthGuard } from '../../common/auth/jwt-auth.guard';
import { AuthUser, CurrentUser } from '../../common/auth/current-user.decorator';
import { Public } from '../../common/auth/public.decorator';
import { ZodValidationPipe } from '../../common/http/zod.pipe';
import { AuthorizeSchema, ClientCreateSchema, OAuthService, OAUTH_SCOPES, TokenSchema } from './oauth.service';

/**
 * OAuth 2.0 — P3.4, External Integration §6.
 *
 * Two surfaces in one controller because they share a service but not a caller:
 *
 *  * `/integrations/oauth/clients` is JWT-guarded: a signed-in user manages the
 *    apps that may act for them.
 *  * `/oauth/authorize` is JWT-guarded too (a person is approving), while
 *    `/oauth/token` and `/oauth/revoke` are public — the client authenticates with
 *    its own credentials, not with a login session.
 */
// The token and revoke endpoints take client credentials from anyone on the
// internet; without a ceiling they are an unlimited guessing oracle.
@Throttle({ minute: { limit: scaled(20), ttl: 60_000 }, hour: { limit: scaled(300), ttl: 3_600_000 } })
@Controller()
export class OAuthController {
  constructor(private readonly oauth: OAuthService) {}

  @Get('oauth/scopes')
  @Public()
  scopes() {
    return { success: true, data: { scopes: OAUTH_SCOPES } };
  }

  @Post('integrations/oauth/clients')
  @UseGuards(JwtAuthGuard)
  async register(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(ClientCreateSchema)) body: unknown) {
    const dto = ClientCreateSchema.parse(body);
    return { success: true, data: await this.oauth.registerClient(user.userId, dto) };
  }

  @Get('integrations/oauth/clients')
  @UseGuards(JwtAuthGuard)
  async list(@CurrentUser() user: AuthUser) {
    return { success: true, data: await this.oauth.listClients(user.userId) };
  }

  @Delete('integrations/oauth/clients/:id')
  @UseGuards(JwtAuthGuard)
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { success: true, data: await this.oauth.deleteClient(user.userId, id) };
  }

  /** What the consent screen needs: who is asking, for which scopes. */
  @Get('oauth/authorize')
  @UseGuards(JwtAuthGuard)
  async describe(
    @CurrentUser() user: AuthUser,
    @Query('client_id') clientId: string,
    @Query('redirect_uri') redirectUri: string,
    @Query('scope') scope?: string,
  ) {
    return { success: true, data: await this.oauth.describeAuthorization(user.userId, clientId, redirectUri, scope) };
  }

  @Post('oauth/authorize')
  @UseGuards(JwtAuthGuard)
  async authorize(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(AuthorizeSchema)) body: unknown) {
    const dto = AuthorizeSchema.parse(body);
    return { success: true, data: await this.oauth.authorize(user.userId, dto) };
  }

  @Post('oauth/token')
  @Public()
  async token(@Body(new ZodValidationPipe(TokenSchema)) body: unknown) {
    const dto = TokenSchema.parse(body);
    return { success: true, data: await this.oauth.token(dto) };
  }

  @Post('oauth/revoke')
  @Public()
  async revoke(@Body() body: { client_id?: string; client_secret?: string; token?: string }) {
    const result = await this.oauth.revoke(String(body.client_id ?? ''), String(body.client_secret ?? ''), String(body.token ?? ''));
    return { success: true, data: result };
  }
}