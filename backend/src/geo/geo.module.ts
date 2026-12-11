import type { Request } from 'express';
import { Controller, Get, Injectable, Logger, Module, Query, Req } from '@nestjs/common';
import { Public } from '../common/auth/public.decorator';
import { createHash } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../common/redis/redis.service';

/**
 * Approximate location from the client's IP address.
 *
 * Privacy rules (Security Architecture §8 — data minimisation):
 *  - the raw IP is never stored or logged; only a truncated SHA-256 is used as a
 *    cache key, and the resolved location is cached for 24h;
 *  - private/loopback addresses never leave the host — they resolve to `local`
 *    and the caller falls back to the user's own timezone;
 *  - a lookup failure is not an error: the response degrades to `fallback`.
 */
export interface GeoLocation {
  source: 'ipwho.is' | 'ip-api' | 'server' | 'local' | 'fallback';
  country: string | null;
  country_code: string | null;
  city: string | null;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  hemisphere: 'north' | 'south';
  cached: boolean;
}

const CACHE_TTL_SECONDS = 24 * 60 * 60;
const LOOKUP_TIMEOUT_MS = 4000;

function isPrivateIp(ip: string): boolean {
  return (
    ip === '::1' ||
    ip === '127.0.0.1' ||
    ip.startsWith('10.') ||
    ip.startsWith('192.168.') ||
    ip.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ||
    ip.startsWith('fc') ||
    ip.startsWith('fd') ||
    ip.startsWith('fe80:')
  );
}

function normalizeIp(raw: string | undefined | null): string | null {
  if (!raw) return null;
  // X-Forwarded-For may be a list; the left-most entry is the client.
  const first = raw.split(',')[0].trim();
  if (!first) return null;
  // strip IPv6-mapped IPv4 (::ffff:1.2.3.4)
  return first.startsWith('::ffff:') ? first.slice(7) : first;
}

/** The fields this service asks ipwho.is for. */
interface IpWhoIsResponse {
  success?: boolean;
  country?: string;
  country_code?: string;
  city?: string;
  latitude?: number;
  longitude?: number;
  timezone?: { id?: string };
}

/** The fields this service asks ip-api.com for. */
interface IpApiResponse {
  status?: string;
  country?: string;
  countryCode?: string;
  city?: string;
  lat?: number;
  lon?: number;
  timezone?: string;
}

@Injectable()
export class GeoService {
  private readonly logger = new Logger(GeoService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {}

  private get defaultTimezone(): string {
    return this.config.get<string>('DEFAULT_TIMEZONE', 'Asia/Tehran');
  }

  async locate(ip: string | undefined | null, userTimezone?: string | null): Promise<GeoLocation> {
    const fallback = (source: GeoLocation['source']): GeoLocation => ({
      source,
      country: null,
      country_code: null,
      city: null,
      latitude: null,
      longitude: null,
      timezone: userTimezone || this.defaultTimezone,
      hemisphere: 'north',
      cached: false,
    });

    const clean = normalizeIp(ip);
    if (!clean || isPrivateIp(clean)) {
      // LAN / loopback visitor (or a reverse proxy that hides the client): fall
      // back to the *server's* own public location so weather and the automatic
      // day/night theme still work in a self-hosted install.
      const self = await this.fromIpWhoIs(null);
      if (self) {
        return { ...self, source: 'server', timezone: self.timezone || userTimezone || this.defaultTimezone, cached: false };
      }
      return fallback('local');
    }

    const key = `yadavar:geo:${createHash('sha256').update(clean).digest('hex').slice(0, 32)}`;
    const cached = await this.redis.get(key).catch(() => null);
    if (cached) {
      try {
        return { ...(JSON.parse(cached) as GeoLocation), cached: true };
      } catch {
        /* corrupt cache entry — fall through to a fresh lookup */
      }
    }

    const resolved = (await this.fromIpWhoIs(clean)) ?? (await this.fromIpApi(clean));
    if (!resolved) return fallback('fallback');

    const location: GeoLocation = { ...resolved, timezone: resolved.timezone || userTimezone || this.defaultTimezone, cached: false };
    await this.redis.setEx(key, JSON.stringify(location), CACHE_TTL_SECONDS).catch(() => undefined);
    return location;
  }

  private async fetchJson<T>(url: string): Promise<T | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } });
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch (error) {
      this.logger.warn(`geo lookup failed: ${(error as Error).message}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async fromIpWhoIs(ip: string | null): Promise<Omit<GeoLocation, 'cached'> | null> {
    // With no IP, ipwho.is reports the caller's own (server) location.
    const target = ip ? `/${encodeURIComponent(ip)}` : '';
    const data = await this.fetchJson<IpWhoIsResponse>(
      `https://ipwho.is${target}?fields=success,country,country_code,city,latitude,longitude,timezone`,
    );
    if (!data?.success || typeof data.latitude !== 'number') return null;
    return {
      source: 'ipwho.is',
      country: data.country ?? null,
      country_code: data.country_code ?? null,
      city: data.city ?? null,
      latitude: data.latitude,
      longitude: data.longitude ?? null,
      timezone: data.timezone?.id ?? this.defaultTimezone,
      hemisphere: data.latitude < 0 ? 'south' : 'north',
    };
  }

  private async fromIpApi(ip: string): Promise<Omit<GeoLocation, 'cached'> | null> {
    const data = await this.fetchJson<IpApiResponse>(
      `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,countryCode,city,lat,lon,timezone`,
    );
    if (data?.status !== 'success' || typeof data.lat !== 'number') return null;
    return {
      source: 'ip-api',
      country: data.country ?? null,
      country_code: data.countryCode ?? null,
      city: data.city ?? null,
      latitude: data.lat,
      longitude: data.lon ?? null,
      timezone: data.timezone ?? this.defaultTimezone,
      hemisphere: data.lat < 0 ? 'south' : 'north',
    };
  }
}

@Controller('geo')
export class GeoController {
  constructor(private readonly geo: GeoService) {}

  /** Approximate location for the calling client, derived from its IP. */
  @Public()
  @Get('locate')
  locate(@Req() req: Request, @Query('timezone') timezone?: string) {
    const header = req.headers?.['x-forwarded-for'] ?? req.headers?.['x-real-ip'];
    const forwarded = (Array.isArray(header) ? header[0] : header) ?? req.ip;
    return this.geo.locate(forwarded, timezone);
  }
}

@Module({
  controllers: [GeoController],
  providers: [GeoService],
  exports: [GeoService],
})
export class GeoModule {}
