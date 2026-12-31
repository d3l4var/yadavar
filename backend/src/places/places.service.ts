import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';
import { AppError } from '../common/http/app-error';
import { IanaTimezone } from '../common/validation/iana-timezone';

/**
 * Places: city lookup and the user's saved locations.
 *
 * The lookup proxies Open-Meteo's geocoding API (no key, same upstream as the
 * weather badge). It is `@Public()` for the same reason `/weather/current` is:
 * the appearance provider mounts on the login screen too, and a 401 there would
 * silently leave the picker empty after sign-in.
 *
 * The saved list lives in `users.preferences.saved_locations` — a small array,
 * read and written in one transaction so two tabs cannot lose a row. Activating
 * a place writes the existing `manual_location` key the theme provider already
 * reads, so nothing else has to learn a new shape.
 */

export interface PlaceSuggestion {
  id: string;
  name: string;
  admin1: string | null;
  country: string | null;
  country_code: string | null;
  latitude: number;
  longitude: number;
  timezone: string | null;
  population: number | null;
}

export interface SavedPlace {
  id: string;
  name: string;
  admin1: string | null;
  country: string | null;
  latitude: number;
  longitude: number;
  timezone: string | null;
  saved_at: string;
}

const SEARCH_TTL_SECONDS = 60 * 60;
const SEARCH_TIMEOUT_MS = 4000;
const MAX_SAVED = 20;

/** Round to ~1 km so "the same city" is not "the same string". */
const coordKey = (latitude: number, longitude: number) => `${latitude.toFixed(2)},${longitude.toFixed(2)}`;

@Injectable()
export class PlacesService {
  private readonly logger = new Logger(PlacesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /**
   * City suggestions. A provider outage is not an error the user can act on, so
   * the endpoint answers 200 with `available: false` and an empty list — the
   * picker then says "no suggestions" instead of the page showing a 500.
   */
  async search(query: string, limit: number, language: string) {
    const q = query.trim();
    if (q.length < 2) return { available: true, results: [] as PlaceSuggestion[], cached: false };

    const key = `places:search:${language}:${q.toLowerCase()}:${limit}`;
    const cachedRaw = await this.redis.get(key);
    if (cachedRaw) {
      try {
        return { ...(JSON.parse(cachedRaw) as { available: boolean; results: PlaceSuggestion[] }), cached: true };
      } catch {
        /* a corrupt cache entry is not worth a 500 — fall through and refetch */
      }
    }

    const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
    url.searchParams.set('name', q);
    url.searchParams.set('count', String(limit));
    url.searchParams.set('language', language);
    url.searchParams.set('format', 'json');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
    try {
      const response = await fetch(url, { signal: controller.signal, headers: { 'user-agent': 'yadavar/0.1 (+https://github.com/d3l4var/yadavar)' } });
      if (!response.ok) throw new Error(`geocoding answered ${response.status}`);
      const payload = (await response.json()) as { results?: Array<Record<string, unknown>> };
      const results: PlaceSuggestion[] = (payload.results ?? []).slice(0, limit).map((row) => ({
        id: String(row.id ?? `${row.latitude},${row.longitude}`),
        name: String(row.name ?? ''),
        admin1: row.admin1 ? String(row.admin1) : null,
        country: row.country ? String(row.country) : null,
        country_code: row.country_code ? String(row.country_code) : null,
        latitude: Number(row.latitude),
        longitude: Number(row.longitude),
        timezone: row.timezone ? String(row.timezone) : null,
        population: row.population ? Number(row.population) : null,
      })).filter((row) => Number.isFinite(row.latitude) && Number.isFinite(row.longitude) && row.name);

      const body = { available: true, results };
      await this.redis.setEx(key, JSON.stringify(body), SEARCH_TTL_SECONDS);
      return { ...body, cached: false };
    } catch (error) {
      this.logger.warn(`place search failed for "${q}": ${(error as Error).message}`);
      return { available: false, results: [] as PlaceSuggestion[], cached: false };
    } finally {
      clearTimeout(timer);
    }
  }

  async list(userId: string): Promise<SavedPlace[]> {
    const user = await this.prisma.users.findUnique({ where: { id: userId }, select: { preferences: true } });
    return this.readSaved(user);
  }

  async save(userId: string, dto: z.infer<typeof SavePlaceSchema>) {
    return this.mutate(userId, (saved) => {
      const exists = saved.find((place) => coordKey(place.latitude, place.longitude) === coordKey(dto.latitude, dto.longitude));
      if (exists) throw new AppError('CONFLICT_STATUS', `Place "${exists.name}" is already saved`, 409);
      if (saved.length >= MAX_SAVED) throw AppError.validation(`At most ${MAX_SAVED} places can be saved`);
      saved.push({
        id: randomUUID(),
        name: dto.name,
        admin1: dto.admin1 ?? null,
        country: dto.country ?? null,
        latitude: dto.latitude,
        longitude: dto.longitude,
        timezone: dto.timezone ?? null,
        saved_at: new Date().toISOString(),
      });
      return saved;
    });
  }

  async remove(userId: string, placeId: string) {
    return this.mutate(userId, (saved) => {
      const next = saved.filter((place) => place.id !== placeId);
      if (next.length === saved.length) throw AppError.notFound('SavedPlace', placeId);
      return next;
    });
  }

  /** Make a saved place the manual location the theme and weather read. */
  async activate(userId: string, placeId: string) {
    const saved = await this.list(userId);
    const place = saved.find((row) => row.id === placeId);
    if (!place) throw AppError.notFound('SavedPlace', placeId);

    const result = await this.mutatePreferences(userId, (preferences) => ({
      ...preferences,
      manual_location: { latitude: place.latitude, longitude: place.longitude, city: place.name },
    }));
    return {
      activated: place.id,
      manual_location: (result.preferences as Record<string, unknown> | null)?.manual_location ?? null,
      saved: this.readSaved(result),
    };
  }

  /** Read-modify-write of the saved array, under a row lock. */
  private async mutate(userId: string, change: (saved: SavedPlace[]) => SavedPlace[]) {
    const result = await this.mutatePreferences(userId, (preferences) => ({
      ...preferences,
      saved_locations: change(this.savedFrom(preferences)),
    }));
    return this.readSaved(result);
  }

  private async mutatePreferences(userId: string, change: (preferences: Record<string, unknown>) => Record<string, unknown>) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ preferences: Prisma.JsonValue }>>`
        SELECT preferences FROM users WHERE id = ${userId}::uuid FOR UPDATE
      `;
      if (!rows.length) throw AppError.notFound('User', userId);
      const current = (rows[0].preferences ?? {}) as Record<string, unknown>;
      const next = change(current);
      return tx.users.update({
        where: { id: userId },
        data: { preferences: next as Prisma.InputJsonValue },
        select: { preferences: true },
      });
    });
  }

  private savedFrom(preferences: Record<string, unknown> | null | undefined): SavedPlace[] {
    const rows = (preferences as { saved_locations?: unknown } | null)?.saved_locations;
    if (!Array.isArray(rows)) return [];
    return rows.filter((row): row is SavedPlace => {
      const place = row as SavedPlace;
      return !!place && typeof place.id === 'string' && Number.isFinite(place.latitude) && Number.isFinite(place.longitude);
    });
  }

  private readSaved(user: { preferences: Prisma.JsonValue } | null): SavedPlace[] {
    return this.savedFrom((user?.preferences ?? null) as Record<string, unknown> | null);
  }
}

export const SavePlaceSchema = z.object({
  name: z.string().trim().min(1).max(120),
  admin1: z.string().trim().max(120).optional(),
  country: z.string().trim().max(120).optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  timezone: IanaTimezone.optional(),
});
