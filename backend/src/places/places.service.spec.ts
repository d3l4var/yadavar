import { PlacesService } from './places.service';

/**
 * The city lookup is the only place in the app that calls a third party on the
 * user's behalf, so its failure modes are worth pinning: an outage must not
 * become a 500, a short query must not spend a request, and a repeated query
 * must not hammer the upstream.
 */
describe('PlacesService.search', () => {
  const redis = {
    store: new Map<string, string>(),
    async get(key: string) {
      return this.store.get(key) ?? null;
    },
    async setEx(key: string, value: string, _ttl: number) {
      this.store.set(key, value);
    },
  };
  const prisma = {} as never;

  let service: PlacesService;
  const originalFetch = global.fetch;

  beforeEach(() => {
    redis.store.clear();
    service = new PlacesService(prisma, redis as never);
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('maps the upstream rows into the shape the picker renders', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        results: [
          { id: 2911298, name: 'Hamburg', admin1: 'Hamburg', country: 'Germany', country_code: 'DE', latitude: 53.55, longitude: 9.99, timezone: 'Europe/Berlin', population: 1845229 },
        ],
      }),
    }) as never;

    const result = await service.search('Hamburg', 5, 'en');

    expect(result.available).toBe(true);
    expect(result.results).toHaveLength(1);
    expect(result.results[0]).toMatchObject({ name: 'Hamburg', latitude: 53.55, longitude: 9.99, timezone: 'Europe/Berlin' });
  });

  it('answers 200-with-nothing when the upstream is down, instead of throwing', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) as never;

    const result = await service.search('Hamburg', 5, 'en');

    expect(result).toEqual({ available: false, results: [], cached: false });
  });

  it('does not call the upstream for a query shorter than two characters', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;

    const result = await service.search('h', 5, 'en');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.results).toEqual([]);
  });

  it('serves a repeated query from the cache', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ results: [{ id: 1, name: 'Tehran', latitude: 35.69, longitude: 51.39 }] }),
    });
    global.fetch = fetchMock as never;

    await service.search('Tehran', 5, 'fa');
    const second = await service.search('Tehran', 5, 'fa');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second.cached).toBe(true);
    expect(second.results[0].name).toBe('Tehran');
  });

  it('drops rows without usable coordinates rather than passing them to the map', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ results: [{ id: 1, name: 'Broken' }, { id: 2, name: 'Good', latitude: 1.5, longitude: 2.5 }] }),
    }) as never;

    const result = await service.search('anywhere', 5, 'en');

    expect(result.results.map((row) => row.name)).toEqual(['Good']);
  });
});
