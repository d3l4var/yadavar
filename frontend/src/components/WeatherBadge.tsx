import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Droplets, MapPin, Moon, Sun, Wind } from 'lucide-react';
import { useTheme } from '../theme/ThemeProvider';

/**
 * Weather for the location inferred from the visitor's IP.
 * Renders nothing when the lookup failed — the app must never block on it.
 */
const ICONS: Record<string, typeof Sun> = {
  'weather.clear': Sun,
  'weather.mainly_clear': Sun,
  'weather.partly_cloudy': CloudSun,
  'weather.overcast': Cloud,
  'weather.fog': CloudFog,
  'weather.drizzle': CloudDrizzle,
  'weather.rain': CloudRain,
  'weather.snow': CloudSnow,
  'weather.showers': CloudRain,
  'weather.snow_showers': CloudSnow,
  'weather.thunderstorm': CloudLightning,
  'weather.unknown': Cloud,
};

const LABELS: Record<string, string> = {
  'weather.clear': 'آسمان صاف',
  'weather.mainly_clear': 'تقریباً صاف',
  'weather.partly_cloudy': 'نیمه‌ابری',
  'weather.overcast': 'ابری',
  'weather.fog': 'مه',
  'weather.drizzle': 'نم‌نم باران',
  'weather.rain': 'بارانی',
  'weather.snow': 'برفی',
  'weather.showers': 'رگبار',
  'weather.snow_showers': 'رگبار برف',
  'weather.thunderstorm': 'رعد و برق',
  'weather.unknown': 'نامشخص',
};

export default function WeatherBadge({ compact = false }: { compact?: boolean }) {
  const { weather, geo, geoLoading } = useTheme();

  if (geoLoading || !weather) return null;

  const key = weather.current.description_key;
  const Icon = ICONS[key] ?? Cloud;
  const label = LABELS[key] ?? LABELS['weather.unknown'];
  const city = geo?.city ?? null;
  const night = !weather.current.is_day;

  return (
    <div
      className="flex items-center gap-2 rounded-xl border border-ink-200 bg-white/70 px-2.5 py-1.5 text-xs text-ink-600 backdrop-blur"
      title={`${label}${city ? ` — ${city}` : ''}`}
    >
      <Icon size={16} className={night ? 'text-primary-300' : 'text-primary-500'} aria-hidden />
      <span className="font-medium text-ink-800">{Math.round(weather.current.temperature_c)}°</span>
      {!compact && (
        <>
          <span className="hidden sm:inline">{label}</span>
          {city && (
            <span className="hidden items-center gap-0.5 text-ink-400 md:inline-flex">
              <MapPin size={12} aria-hidden />
              {city}
            </span>
          )}
        </>
      )}
      {compact && night && <Moon size={12} className="text-ink-400" aria-hidden />}
      {!compact && weather.current.wind_kmh != null && (
        <span className="hidden items-center gap-0.5 text-ink-400 lg:inline-flex">
          <Wind size={12} aria-hidden />
          {weather.current.wind_kmh}
        </span>
      )}
      {!compact && weather.current.humidity != null && (
        <span className="hidden items-center gap-0.5 text-ink-400 lg:inline-flex">
          <Droplets size={12} aria-hidden />
          {weather.current.humidity}%
        </span>
      )}
    </div>
  );
}
