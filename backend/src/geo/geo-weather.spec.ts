import { GeoService } from './geo.module';
import { WeatherService, weatherKey } from '../weather/weather.module';
import { rangeForView, seasonFor } from '../calendar/calendar.service';

/** Unit tests for the location/weather/calendar-view helpers (no network). */

const realFetch = globalThis.fetch;
let fetchMock: jest.Mock;

function mockFetch(impl: (url: string) => Promise<unknown>) {
  fetchMock = jest.fn(impl);
  (globalThis as unknown as { fetch: unknown }).fetch = fetchMock;
  return fetchMock;
}

afterEach(() => {
  (globalThis as unknown as { fetch: unknown }).fetch = realFetch;
});
describe('GeoService', () => {
  let redis: { get: jest.Mock; setEx: jest.Mock };
  let service: GeoService;

  beforeEach(() => {
    redis = { get: jest.fn().mockResolvedValue(null), setEx: jest.fn().mockResolvedValue(undefined) };
    service = new GeoService(redis as never, { get: (_k: string, d?: string) => d } as never);
  });


  it('never sends a private or loopback address to the location provider', async () => {
    const fetchSpy = mockFetch(async () => ({
      ok: true,
      json: async () => ({ success: true, country: 'Iran', country_code: 'IR', city: 'Tehran', latitude: 35.7, longitude: 51.4, timezone: { id: 'Asia/Tehran' } }),
    }));

    for (const ip of ['127.0.0.1', '10.39.99.209', '192.168.1.5', '::1', '172.20.0.1']) {
      const result = await service.locate(ip, 'Asia/Tehran');
      // LAN visitors fall back to the server's own location, never their own IP
      expect(result.source).toBe('server');
      expect(result.timezone).toBe('Asia/Tehran');
    }

    for (const call of fetchSpy.mock.calls) {
      const url = String(call[0]);
      expect(url).not.toContain('10.39.99.209');
      expect(url).not.toContain('192.168');
      expect(url).not.toContain('127.0.0.1');
    }
  });

  it('falls back to the user timezone when the server location cannot be resolved', async () => {
    mockFetch(async () => ({ ok: false, json: async () => ({}) }));

    const result = await service.locate('10.0.0.5', 'Asia/Tehran');

    expect(result.source).toBe('local');
    expect(result.timezone).toBe('Asia/Tehran');
    expect(result.latitude).toBeNull();
  });

  it('uses the left-most X-Forwarded-For entry and caches by hashed ip', async () => {
    mockFetch(async () => ({
      ok: true,
      json: async () => ({ success: true, country: 'Iran', country_code: 'IR', city: 'Tehran', latitude: 35.7, longitude: 51.4, timezone: { id: 'Asia/Tehran' } }),
    }));

    const result = await service.locate('5.238.1.1, 10.0.0.1');

    expect(result.city).toBe('Tehran');
    expect(result.hemisphere).toBe('north');
    expect(redis.setEx).toHaveBeenCalledTimes(1);
    const cacheKey = redis.setEx.mock.calls[0][0] as string;
    expect(cacheKey).not.toContain('5.238.1.1'); // raw IP must never be stored
    expect(cacheKey.startsWith('yadavar:geo:')).toBe(true);
  });

  it('serves a cached location without a network call', async () => {
    redis.get.mockResolvedValue(
      JSON.stringify({ source: 'ipwho.is', country: 'Iran', country_code: 'IR', city: 'Shiraz', latitude: 29.6, longitude: 52.5, timezone: 'Asia/Tehran', hemisphere: 'north' }),
    );
    const fetchSpy = mockFetch(async () => ({ ok: true, json: async () => ({}) }));

    const result = await service.locate('5.238.1.1');

    expect(result.city).toBe('Shiraz');
    expect(result.cached).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('degrades to a fallback timezone when every provider fails', async () => {
    mockFetch(async () => {
      throw new Error('network down');
    });

    const result = await service.locate('5.238.1.1', 'Asia/Tehran');

    expect(result.source).toBe('fallback');
    expect(result.timezone).toBe('Asia/Tehran');
    expect(result.latitude).toBeNull();
  });

  it('marks southern-hemisphere coordinates', async () => {
    mockFetch(async () => ({
      ok: true,
      json: async () => ({ success: true, country: 'Australia', country_code: 'AU', city: 'Sydney', latitude: -33.87, longitude: 151.2, timezone: { id: 'Australia/Sydney' } }),
    }));

    const result = await service.locate('1.1.1.1');
    expect(result.hemisphere).toBe('south');
  });
});

describe('WeatherService', () => {
  const redis = () => ({ get: jest.fn().mockResolvedValue(null), setEx: jest.fn().mockResolvedValue(undefined) });

  it('maps WMO codes to i18n keys', () => {
    expect(weatherKey(0)).toBe('weather.clear');
    expect(weatherKey(2)).toBe('weather.partly_cloudy');
    expect(weatherKey(61)).toBe('weather.rain');
    expect(weatherKey(95)).toBe('weather.thunderstorm');
    expect(weatherKey(999)).toBe('weather.unknown');
  });

  it('answers with no data instead of a 500 when the provider is down', async () => {
    const r = redis();
    const service = new WeatherService(r as never);
    mockFetch(async () => {
      throw new Error('ECONNRESET');
    });

    const snap = await service.current(35.7, 51.4);

    // A decorative badge must not turn a page load into a server error: the
    // endpoint answers 200 with `available: false` and the UI hides it.
    expect(snap.available).toBe(false);
    expect(snap.current).toBeNull();
    expect(snap.today).toEqual({ sunrise: null, sunset: null, max_c: null, min_c: null });
    // Nothing is cached, so the next request tries again.
    expect(r.setEx).not.toHaveBeenCalled();
  });

  it('rounds coordinates so nearby users share a cache entry', async () => {
    const r = redis();
    const service = new WeatherService(r as never);
    mockFetch(async () => ({
      ok: true,
      json: async () => ({
        timezone: 'Asia/Tehran',
        current: { temperature_2m: 7.24, apparent_temperature: 5.1, weather_code: 1, is_day: 1, wind_speed_10m: 5.4, relative_humidity_2m: 40 },
        daily: { sunrise: ['2026-12-09T07:00'], sunset: ['2026-12-09T16:50'], temperature_2m_max: [9.4], temperature_2m_min: [1.6] },
      }),
    }));

    const snap = await service.current(35.7001, 51.4002);

    expect(r.setEx.mock.calls[0][0]).toBe('yadavar:weather:35.7:51.4');
    expect(snap.available).toBe(true);
    // `current` is nullable because a provider outage answers 200 with no data.
    expect(snap.current).not.toBeNull();
    expect(snap.current!.temperature_c).toBe(7.2);
    expect(snap.current!.description_key).toBe('weather.mainly_clear');
    expect(snap.current!.is_day).toBe(true);
    expect(snap.today.sunset).toBe('2026-12-09T16:50');
  });
});

describe('calendar views', () => {
  it('computes meteorological seasons for both hemispheres', () => {
    const jan = new Date(Date.UTC(2026, 0, 15));
    const apr = new Date(Date.UTC(2026, 3, 15));
    const jul = new Date(Date.UTC(2026, 6, 15));
    const oct = new Date(Date.UTC(2026, 9, 15));

    expect(seasonFor(jan)).toBe('winter');
    expect(seasonFor(apr)).toBe('spring');
    expect(seasonFor(jul)).toBe('summer');
    expect(seasonFor(oct)).toBe('autumn');
    expect(seasonFor(jan, 'south')).toBe('summer');
    expect(seasonFor(jul, 'south')).toBe('winter');
  });

  it('returns an inclusive month range', () => {
    const { start, end, label } = rangeForView('month', new Date(Date.UTC(2026, 11, 9)));
    expect(label).toBe('2026-12');
    expect(start.toISOString().slice(0, 10)).toBe('2026-12-01');
    expect(end.toISOString().slice(0, 10)).toBe('2026-12-31');
  });

  it('returns a three-month season range that crosses the year boundary for winter', () => {
    const { start, end, label } = rangeForView('season', new Date(Date.UTC(2026, 11, 9)));
    expect(label).toBe('winter-2026');
    expect(start.toISOString().slice(0, 10)).toBe('2026-12-01');
    expect(end.toISOString().slice(0, 10)).toBe('2027-02-28');
  });

  it('returns a full year range', () => {
    const { start, end } = rangeForView('year', new Date(Date.UTC(2026, 5, 1)));
    expect(start.toISOString().slice(0, 10)).toBe('2026-01-01');
    expect(end.toISOString().slice(0, 10)).toBe('2026-12-31');
  });
});
