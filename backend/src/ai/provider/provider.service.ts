import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CryptoService } from '../../common/crypto/crypto.service';
import { AppError } from '../../common/http/app-error';
import { assertProviderUrl, assertResolvablePublicHost, localProviderAllowed } from './provider-url';

/**
 * BYOK — the user's own AI provider: base URL, key, model.
 *
 * The deployment key (LLM_API_KEY) stays where it was and remains the default.
 * A row here is what a user sets when they want a different provider or model:
 * the gate resolves their row first, their key never leaves the server in the
 * clear, and the model is checked against the provider's own `/models` list
 * before it is saved — the user picks from what the provider actually offers.
 *
 * What the model may be is the one thing we do not take from the user's word:
 * `PUT` with a model the provider does not list is refused, so a typo is a
 * validation error and not a 404 in the middle of a question.
 */

const MODELS_TIMEOUT_MS = 8_000;
const MAX_MODELS = 200;

export interface UserProviderConfig {
  baseUrl: string;
  key: string;
  model: string;
}

export interface ProviderView {
  /** `user` — the caller's own provider; `server` — the deployment key; `none` — no provider. */
  source: 'user' | 'server' | 'none';
  base_url?: string;
  model?: string;
  /** Last four characters of the stored key, for recognition only. */
  key_hint?: string;
  verified_at?: string;
  server_configured?: boolean;
}

export interface SaveProviderInput {
  base_url: string;
  key?: string;
  model: string;
}

@Injectable()
export class ProviderService {
  private readonly logger = new Logger(ProviderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  /** True when the deployment itself has a key (LLM_BASE_URL + LLM_API_KEY). */
  private serverConfigured(): boolean {
    return Boolean((process.env.LLM_BASE_URL ?? '').trim() && (process.env.LLM_API_KEY ?? '').trim());
  }

  async view(userId: string): Promise<ProviderView> {
    const row = await this.prisma.user_ai_providers.findUnique({ where: { user_id: userId } });
    if (row) {
      return {
        source: 'user',
        base_url: row.base_url,
        model: row.model,
        key_hint: row.api_key_hint,
        verified_at: row.verified_at?.toISOString(),
        server_configured: this.serverConfigured(),
      };
    }
    if (this.serverConfigured()) {
      return { source: 'server', model: (process.env.LLM_MODEL ?? '').trim() || undefined, server_configured: true };
    }
    return { source: 'none', server_configured: false };
  }

  /** The gate's input: the caller's provider row, decrypted, or null. */
  async configFor(userId: string): Promise<UserProviderConfig | null> {
    const row = await this.prisma.user_ai_providers.findUnique({ where: { user_id: userId } });
    if (!row) return null;
    try {
      const plain = this.crypto.decrypt(row.api_key_encrypted);
      return { baseUrl: row.base_url, key: plain, model: row.model };
    } catch (error) {
      // A row we cannot decrypt is a row that cannot be used: stay on the server key.
      this.logger.warn(`provider key for ${userId} could not be decrypted: ${(error as Error).message}`);
      return null;
    }
  }

  async save(userId: string, input: SaveProviderInput): Promise<ProviderView> {
    const baseUrl = assertProviderUrl(input.base_url, { allowLocal: localProviderAllowed() });

    const existing = await this.prisma.user_ai_providers.findUnique({ where: { user_id: userId } });
    // Changing the URL without re-entering the key would send the old key to a
    // new host; require it explicitly.
    if (existing && !(input.key ?? '').trim() && existing.base_url !== baseUrl) {
      throw new AppError('PROVIDER_KEY_REQUIRED', 'Enter the API key again when changing the provider URL', 400);
    }
    let secret = (input.key ?? '').trim();
    if (!secret && existing) {
      try {
        secret = this.crypto.decrypt(existing.api_key_encrypted);
      } catch {
        secret = '';
      }
    }
    if (!secret) {
      throw new AppError('PROVIDER_KEY_REQUIRED', 'An API key is required for a new provider', 400);
    }
    if (secret.length < 8 || secret.length > 300) {
      throw new AppError('PROVIDER_KEY_INVALID', 'The API key length looks wrong', 400);
    }

    const models = await this.fetchModels(baseUrl, secret);
    if (!models.includes(input.model)) {
      throw new AppError('PROVIDER_MODEL_UNKNOWN', 'That model is not offered by this provider', 422, {
        models: models.slice(0, 50),
      });
    }

    const data = {
      base_url: baseUrl,
      api_key_encrypted: this.crypto.encrypt(secret),
      api_key_hint: secret.slice(-4),
      model: input.model,
      verified_at: new Date(),
    };
    if (existing) {
      await this.prisma.user_ai_providers.update({ where: { user_id: userId }, data });
    } else {
      await this.prisma.user_ai_providers.create({ data: { user_id: userId, ...data } });
    }
    return this.view(userId);
  }

  async remove(userId: string): Promise<ProviderView> {
    await this.prisma.user_ai_providers.deleteMany({ where: { user_id: userId } });
    return this.view(userId);
  }

  /** The provider's model list, for the picker — with the caller's key or a stored one. */
  async listModels(userId: string, input: { base_url?: string; key?: string }): Promise<{ models: string[] }> {
    let baseUrl: string;
    let secret = (input.key ?? '').trim();

    if (input.base_url) {
      baseUrl = assertProviderUrl(input.base_url, { allowLocal: localProviderAllowed() });
    } else {
      const saved = await this.configFor(userId);
      if (!saved) {
        throw new AppError('PROVIDER_URL_REQUIRED', 'Provider base URL is required', 400);
      }
      baseUrl = saved.baseUrl;
      if (!secret) secret = saved.key;
    }

    if (!secret) {
      // No stored key and none supplied: we cannot list what we cannot ask for.
      const existing = await this.prisma.user_ai_providers.findUnique({ where: { user_id: userId } });
      if (existing) {
        try {
          secret = this.crypto.decrypt(existing.api_key_encrypted);
        } catch {
          secret = '';
        }
      }
    }
    if (!secret) {
      throw new AppError('PROVIDER_KEY_REQUIRED', 'An API key is required to list models', 400);
    }

    return { models: await this.fetchModels(baseUrl, secret) };
  }

  /** GET {baseUrl}/models — bounded, no redirects, key only in the Authorization header. */
  private async fetchModels(baseUrl: string, secret: string): Promise<string[]> {
    // A literal-valid hostname can still resolve to an internal address; check
    // before every outbound call (the e2e stub's loopback needs the opt-in).
    const host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, '');
    await assertResolvablePublicHost(host, { allowLocal: localProviderAllowed() });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MODELS_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/models`, {
        method: 'GET',
        headers: { authorization: `Bearer ${secret}`, accept: 'application/json' },
        redirect: 'error',
        signal: controller.signal,
      });
    } catch (error) {
      const reason = (error as Error).name === 'AbortError' ? 'timed out' : 'unreachable';
      this.logger.warn(`provider /models ${reason}: ${baseUrl}`);
      throw new AppError('PROVIDER_UNREACHABLE', `Could not reach the provider (${reason})`, 422);
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 401 || response.status === 403) {
      throw new AppError('PROVIDER_KEY_REJECTED', 'The provider rejected this API key', 422);
    }
    if (!response.ok) {
      throw new AppError('PROVIDER_UNREACHABLE', `The provider answered ${response.status} for /models`, 422);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new AppError('PROVIDER_BAD_RESPONSE', 'The provider did not return JSON for /models', 422);
    }

    const models = extractModelIds(body);
    if (models.length === 0) {
      throw new AppError('PROVIDER_BAD_RESPONSE', 'The provider returned no models', 422);
    }
    return models.slice(0, MAX_MODELS);
  }
}

/** Accepts the OpenAI shape `{data:[{id}]}` and the looser `{models:[{id}|string]}` / `{data:[string]}`. */
export function extractModelIds(body: unknown): string[] {
  const container = body as { data?: unknown; models?: unknown };
  const list = Array.isArray(container?.data) ? container.data : Array.isArray(container?.models) ? container.models : [];
  const ids = new Set<string>();
  for (const item of list) {
    const id = typeof item === 'string' ? item : (item as { id?: unknown })?.id;
    if (typeof id === 'string' && id.trim().length > 0 && id.length <= 120) ids.add(id.trim());
  }
  return [...ids].sort((a, b) => a.localeCompare(b));
}
