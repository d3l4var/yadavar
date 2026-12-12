import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { get, patch } from '../lib/api';
import { useAuth } from '../store/auth';

/**
 * Theme + season engine.
 *
 * Two independent axes:
 *   mode   auto | light | dark   — auto follows the local sun (sunrise/sunset from
 *                                  the weather service) and falls back to the OS
 *                                  `prefers-color-scheme` when weather is unknown.
 *   season auto | spring | summer | autumn | winter
 *                                — auto derives the season from today's date and
 *                                  the hemisphere reported by the IP lookup.
 *
 * Both choices persist twice: localStorage for an instant boot, and the user's
 * `preferences` on the server so the choice follows the account across devices.
 */

export type ThemeMode = 'auto' | 'light' | 'dark';
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export type SeasonMode = 'auto' | Season;
export type Hemisphere = 'north' | 'south';

export interface GeoInfo {
  source: string;
  country: string | null;
  country_code: string | null;
  city: string | null;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  hemisphere: Hemisphere;
}

export interface WeatherInfo {
  timezone: string;
  /** False when the API could not reach its provider; the badge then hides. */
  available?: boolean;
  current: null | {
    temperature_c: number;
    apparent_c: number | null;
    weather_code: number;
    description_key: string;
    is_day: boolean;
    wind_kmh: number | null;
    humidity: number | null;
  };
  today: { sunrise: string | null; sunset: string | null; max_c: number | null; min_c: number | null };
}

interface ThemeState {
  mode: ThemeMode;
  seasonMode: SeasonMode;
  /** Resolved values actually applied to <html>. */
  resolvedMode: 'light' | 'dark';
  resolvedSeason: Season;
  hemisphere: Hemisphere;
  geo: GeoInfo | null;
  weather: WeatherInfo | null;
  geoLoading: boolean;
  setMode: (mode: ThemeMode) => void;
  setSeasonMode: (season: SeasonMode) => void;
  /** Override the detected location (used by the settings screen). */
  setManualCoordinates: (coords: { latitude: number; longitude: number; city?: string } | null) => void;
}

const STORAGE_KEY = 'yadavar.theme';

/** Meteorological season; flipped for the southern hemisphere. */
export function seasonForDate(date: Date, hemisphere: Hemisphere = 'north'): Season {
  const month = date.getMonth();
  const north: Season[] = [
    'winter', 'winter', 'spring', 'spring', 'spring', 'summer',
    'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter',
  ];
  const season = north[month];
  if (hemisphere === 'north') return season;
  const flip: Record<Season, Season> = { spring: 'autumn', autumn: 'spring', summer: 'winter', winter: 'summer' };
  return flip[season];
}

/** True when the local clock sits between sunrise and sunset. */
function isDaylight(weather: WeatherInfo | null): boolean | null {
  if (!weather) return null;
  if (weather.current?.is_day !== undefined) return weather.current.is_day;
  const { sunrise, sunset } = weather.today ?? {};
  if (!sunrise || !sunset) return null;
  const now = Date.now();
  return now >= new Date(sunrise).getTime() && now <= new Date(sunset).getTime();
}

function readStored(): { mode: ThemeMode; seasonMode: SeasonMode } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        mode: ['auto', 'light', 'dark'].includes(parsed.mode) ? parsed.mode : 'auto',
        seasonMode: ['auto', 'spring', 'summer', 'autumn', 'winter'].includes(parsed.seasonMode) ? parsed.seasonMode : 'auto',
      };
    }
  } catch {
    /* ignore malformed storage */
  }
  return { mode: 'auto', seasonMode: 'auto' };
}

const ThemeContext = createContext<ThemeState | null>(null);

export function ThemeProvider({ children, initialPreferences }: { children: ReactNode; initialPreferences?: Record<string, unknown> | null }) {
  const stored = readStored();
  const [mode, setModeState] = useState<ThemeMode>((initialPreferences?.theme_mode as ThemeMode) ?? stored.mode);
  const [seasonMode, setSeasonModeState] = useState<SeasonMode>((initialPreferences?.season_mode as SeasonMode) ?? stored.seasonMode);
  const [manual, setManual] = useState<{ latitude: number; longitude: number; city?: string } | null>(
    (initialPreferences?.manual_location as { latitude: number; longitude: number; city?: string }) ?? null,
  );
  const [geo, setGeo] = useState<GeoInfo | null>(null);
  const [weather, setWeather] = useState<WeatherInfo | null>(null);
  const [geoLoading, setGeoLoading] = useState(true);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
  // Re-resolve location when the session changes (the provider also mounts on the
  // login screen, where the API is not yet authenticated).
  const token = useAuth((state) => state.token);

  // ---- location + weather -------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let location: GeoInfo | null = null;
        if (manual) {
          location = {
            source: 'manual',
            country: null,
            country_code: null,
            city: manual.city ?? null,
            latitude: manual.latitude,
            longitude: manual.longitude,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            hemisphere: manual.latitude < 0 ? 'south' : 'north',
          };
        } else {
          location = await get<GeoInfo>('/geo/locate');
        }
        if (cancelled) return;
        setGeo(location);

        if (location?.latitude != null && location?.longitude != null) {
          const snapshot = await get<WeatherInfo>(`/weather/current?lat=${location.latitude}&lon=${location.longitude}`);
          if (!cancelled) setWeather(snapshot);
        }
      } catch {
        /* location is best-effort: the UI falls back to the OS theme */
      } finally {
        if (!cancelled) setGeoLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [manual, token]);

  // ---- OS theme listener --------------------------------------------------
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!query) return;
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const hemisphere: Hemisphere = geo?.hemisphere ?? 'north';

  const resolvedMode: 'light' | 'dark' = useMemo(() => {
    if (mode === 'light' || mode === 'dark') return mode;
    const daylight = isDaylight(weather);
    if (daylight !== null) return daylight ? 'light' : 'dark';
    return systemDark ? 'dark' : 'light';
  }, [mode, weather, systemDark]);

  const resolvedSeason: Season = useMemo(
    () => (seasonMode === 'auto' ? seasonForDate(new Date(), hemisphere) : seasonMode),
    [seasonMode, hemisphere],
  );

  // ---- apply to <html> ----------------------------------------------------
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = resolvedMode;
    root.dataset.season = resolvedSeason;
    root.style.colorScheme = resolvedMode;
  }, [resolvedMode, resolvedSeason]);

  const persist = useCallback((next: { theme_mode?: ThemeMode; season_mode?: SeasonMode; manual_location?: unknown }) => {
    try {
      const current = readStored();
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          mode: next.theme_mode ?? current.mode,
          seasonMode: next.season_mode ?? current.seasonMode,
        }),
      );
    } catch {
      /* storage may be unavailable (private mode) — the in-memory choice still applies */
    }
    // Server-side persistence is best-effort: a failure must not break the UI.
    // Send only the keys that changed — the API merges them into the stored
    // object. Sending a whole snapshot read at sign-in used to delete keys other
    // screens had written since (saved locations, AI consent).
    void patch('/users/me', { preferences: next }).catch(() => undefined);
  }, []);

  const setMode = useCallback(
    (next: ThemeMode) => {
      setModeState(next);
      persist({ theme_mode: next });
    },
    [persist],
  );

  const setSeasonMode = useCallback(
    (next: SeasonMode) => {
      setSeasonModeState(next);
      persist({ season_mode: next });
    },
    [persist],
  );

  const setManualCoordinates = useCallback(
    (coords: { latitude: number; longitude: number; city?: string } | null) => {
      setManual(coords);
      persist({ manual_location: coords });
    },
    [persist],
  );

  const value = useMemo<ThemeState>(
    () => ({
      mode,
      seasonMode,
      resolvedMode,
      resolvedSeason,
      hemisphere,
      geo,
      weather,
      geoLoading,
      setMode,
      setSeasonMode,
      setManualCoordinates,
    }),
    [mode, seasonMode, resolvedMode, resolvedSeason, hemisphere, geo, weather, geoLoading, setMode, setSeasonMode, setManualCoordinates],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeState {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>');
  return ctx;
}