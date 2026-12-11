import { BadRequestException, Controller, Get, Injectable, Logger, Module, Query } from '@nestjs/common';
import { Public } from '../common/auth/public.decorator';
import { RedisService } from '../common/redis/redis.service';

/**
 * Current weather for a coordinate, proxied from Open-Meteo (no API key).
 *
 * The client needs three things from this: the temperature to show, whether it
 * is day or night (drives the automatic light/dark switch), and sunrise/sunset
 * so the theme can follow the local day rather than a fixed hour.
 */
export interface WeatherSnapshot {
  latitude: number;
  longitude: number;
  timezone: string;
  /**
   * False when the upstream provider could not be reached. Weather is a
   * decorative feature: a provider outage must not turn a page load into a 500
   * (and a console error in every open tab), so the endpoint answers 200 with
   * `current: null` instead.
   */
  available: boolean;
  current: null | {
    temperature_c: number;
    apparent_c: number | null;
    weather_code: number;
    description_key: string;
    is_day: boolean;
    wind_kmh: number | null;
    humidity: number | null;
  };
  today: {
    sunrise: string | null;
    sunset: string | null;
    max_c: number | null;
    min_c: number | null;
  };
  fetched_at: string;
  cached: boolean;
}

/** WMO weather interpretation codes → i18n keys (Open-Meteo documentation). */
const WMO_KEYS: Array<[number[], string]> = [
  [[0], 'clear'],
  [[1], 'mainly_clear'],
  [[2], 'partly_cloudy'],
  [[3], 'overcast'],
  [[45, 48], 'fog'],
  [[51, 53, 55, 56, 57], 'drizzle'],
  [[61, 63, 65, 66, 67], 'rain'],
  [[71, 73, 75, 77], 'snow'],
  [[80, 81, 82], 'showers'],
  [[85, 86], 'snow_showers'],
  [[95, 96, 99], 'thunderstorm'],
];

export function weatherKey(code: number): string {
  for (const [codes, key] of WMO_KEYS) if (codes.includes(code)) return `weather.${key}`;
  return 'weather.unknown';
}

const CACHE_TTL_SECONDS = 15 * 60;
const FETCH_TIMEOUT_MS = 5000;

/** The slice of the open-meteo response this service reads. */
interface OpenMeteoResponse {
  timezone?: string;
  current?: {
    temperature_2m?: number;
    apparent_temperature?: number;
    weather_code?: number;
    is_day?: number;
    wind_speed_10m?: number;
    relative_humidity_2m?: number;
  };
  daily?: {
    sunrise?: string[];
    sunset?: string[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
  };
}

@Injectable()
export class WeatherService {
  private readonly logger = new Logger(WeatherService.name);

  constructor(private readonly redis: RedisService) {}

  async current(lat: number, lon: number): Promise<WeatherSnapshot> {
    // Round to ~1km so nearby users share a cache entry.
    const rLat = Math.round(lat * 100) / 100;
    const rLon = Math.round(lon * 100) / 100;
    const key = `yadavar:weather:${rLat}:${rLon}`;

    const cached = await this.redis.get(key).catch(() => null);
    if (cached) {
      try {
        return { ...(JSON.parse(cached) as WeatherSnapshot), cached: true };
      } catch {
        /* ignore corrupt cache */
      }
    }

    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${rLat}&longitude=${rLon}` +
      '&current=temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m,relative_humidity_2m' +
      '&daily=sunrise,sunset,temperature_2m_max,temperature_2m_min&forecast_days=1&timezone=auto';

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } });
      if (!res.ok) throw new Error(`open-meteo responded ${res.status}`);
      const data = (await res.json()) as OpenMeteoResponse;
      const c = data.current ?? {};
      const d = data.daily ?? {};
      const snapshot: WeatherSnapshot = {
        latitude: rLat,
        longitude: rLon,
        timezone: data.timezone ?? 'UTC',
        current: {
          temperature_c: Math.round(Number(c.temperature_2m) * 10) / 10,
          apparent_c: c.apparent_temperature != null ? Math.round(Number(c.apparent_temperature) * 10) / 10 : null,
          weather_code: Number(c.weather_code ?? 0),
          description_key: weatherKey(Number(c.weather_code ?? 0)),
          is_day: Number(c.is_day ?? 1) === 1,
          wind_kmh: c.wind_speed_10m != null ? Math.round(Number(c.wind_speed_10m)) : null,
          humidity: c.relative_humidity_2m != null ? Math.round(Number(c.relative_humidity_2m)) : null,
        },
        today: {
          sunrise: d.sunrise?.[0] ?? null,
          sunset: d.sunset?.[0] ?? null,
          max_c: d.temperature_2m_max?.[0] != null ? Math.round(Number(d.temperature_2m_max[0])) : null,
          min_c: d.temperature_2m_min?.[0] != null ? Math.round(Number(d.temperature_2m_min[0])) : null,
        },
        available: true,
        fetched_at: new Date().toISOString(),
        cached: false,
      };
      await this.redis.setEx(key, JSON.stringify(snapshot), CACHE_TTL_SECONDS).catch(() => undefined);
      return snapshot;
    } catch (error) {
      // A provider outage is not a server error: the badge simply has nothing to
      // show. Answering 200 keeps the page clean (a 5xx logs a console error in
      // every open tab) and keeps the client's own error handling out of it.
      this.logger.warn(`weather unavailable for ${rLat},${rLon}: ${(error as Error).message}`);
      return {
        latitude: rLat,
        longitude: rLon,
        timezone: 'UTC',
        available: false,
        current: null,
        today: { sunrise: null, sunset: null, max_c: null, min_c: null },
        fetched_at: new Date().toISOString(),
        cached: false,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

@Controller('weather')
export class WeatherController {
  constructor(private readonly weather: WeatherService) {}

  @Public()
  @Get('current')
  current(@Query('lat') lat?: string, @Query('lon') lon?: string) {
    const latitude = Number(lat);
    const longitude = Number(lon);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
      throw new BadRequestException({ message: 'lat and lon must be valid coordinates', details: [{ path: 'lat/lon', message: 'out of range' }] });
    }
    return this.weather.current(latitude, longitude);
  }
}

@Module({
  controllers: [WeatherController],
  providers: [WeatherService],
  exports: [WeatherService],
})
export class WeatherModule {}
