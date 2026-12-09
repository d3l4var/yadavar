import { useState } from 'react';
import { Check, Globe2, MapPin, Moon, Palette, Sun, SunMoon } from 'lucide-react';
import { useTheme } from '../theme/ThemeProvider';
import type { Season, SeasonMode, ThemeMode } from '../theme/ThemeProvider';
import { Field } from './ui';

const MODES: Array<{ value: ThemeMode; label: string; icon: typeof Sun }> = [
  { value: 'auto', label: 'خودکار (طلوع/غروب)', icon: SunMoon },
  { value: 'light', label: 'روشن', icon: Sun },
  { value: 'dark', label: 'تاریک', icon: Moon },
];

const SEASONS: Array<{ value: SeasonMode; label: string; swatch: string }> = [
  { value: 'auto', label: 'خودکار (تاریخ و نیم‌کره)', swatch: 'linear-gradient(135deg,#3fa86b,#e8a317,#c2622d,#4a7fd4)' },
  { value: 'spring', label: 'بهار', swatch: '#3fa86b' },
  { value: 'summer', label: 'تابستان', swatch: '#e8a317' },
  { value: 'autumn', label: 'پاییز', swatch: '#c2622d' },
  { value: 'winter', label: 'زمستان', swatch: '#4a7fd4' },
];

function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string; icon?: typeof Sun; swatch?: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((option) => {
        const active = option.value === value;
        const Icon = option.icon;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={active}
            className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs transition ${
              active
                ? 'border-primary-500 bg-primary-50 text-primary-700'
                : 'border-ink-200 bg-white text-ink-600 hover:border-ink-300'
            }`}
          >
            {option.swatch && (
              <span className="h-3.5 w-3.5 rounded-full border border-black/10" style={{ background: option.swatch }} aria-hidden />
            )}
            {Icon && <Icon size={14} aria-hidden />}
            {option.label}
            {active && <Check size={13} aria-hidden />}
          </button>
        );
      })}
    </div>
  );
}

/** Appearance controls: theme mode, seasonal palette, and the detected location. */
export default function AppearanceSettings() {
  const { mode, seasonMode, resolvedMode, resolvedSeason, geo, weather, geoLoading, setMode, setSeasonMode, setManualCoordinates } = useTheme();
  const [coords, setCoords] = useState({ latitude: '', longitude: '', city: '' });
  const [editingLocation, setEditingLocation] = useState(false);

  const applyManual = () => {
    const lat = Number(coords.latitude);
    const lon = Number(coords.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    setManualCoordinates({ latitude: lat, longitude: lon, city: coords.city || undefined });
    setEditingLocation(false);
  };

  return (
    <section className="card p-5">
      <h2 className="mb-3 flex items-center gap-2 section-title">
        <Palette size={16} aria-hidden />
        ظاهر و پالت فصلی
      </h2>

      <div className="space-y-4">
        <Field label="حالت نمایش">
          <Segmented<ThemeMode> options={MODES} value={mode} onChange={setMode} />
          <p className="mt-1.5 text-[11px] text-ink-400">
            حالت فعال: {resolvedMode === 'dark' ? 'تاریک' : 'روشن'}
            {mode === 'auto' && weather ? ` — بر اساس ${weather.current.is_day ? 'روز' : 'شب'} محلی` : ''}
            {mode === 'auto' && !weather ? ' — بر اساس تنظیم سیستم' : ''}
          </p>
        </Field>

        <Field label="پالت فصل">
          <Segmented<SeasonMode> options={SEASONS} value={seasonMode} onChange={setSeasonMode} />
          <p className="mt-1.5 text-[11px] text-ink-400">
            فصل فعال: {SEASON_LABELS[resolvedSeason]}
            {seasonMode === 'auto' ? ` — از تاریخ امروز و نیم‌کرهٔ ${geo?.hemisphere === 'south' ? 'جنوبی' : 'شمالی'}` : ''}
          </p>
        </Field>

        <Field label="موقعیت مکانی (برای تم و آب‌وهوا)">
          <div className="rounded-xl border border-ink-200 bg-ink-50 p-3 text-xs text-ink-600">
            {geoLoading ? (
              'در حال تشخیص موقعیت…'
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-1">
                  <MapPin size={13} aria-hidden />
                  {geo?.city ?? 'نامشخص'}
                  {geo?.country ? `، ${geo.country}` : ''}
                </span>
                <span className="inline-flex items-center gap-1 text-ink-400">
                  <Globe2 size={13} aria-hidden />
                  {geo?.timezone ?? '—'}
                </span>
                {geo?.latitude != null && (
                  <span dir="ltr" className="text-ink-400">
                    {geo.latitude.toFixed(2)}, {geo.longitude?.toFixed(2)}
                  </span>
                )}
                <span className="text-ink-400">منبع: {geo?.source ?? '—'}</span>
              </div>
            )}
            {weather && (
              <p className="mt-1.5 text-ink-400">
                {Math.round(weather.current.temperature_c)}° — طلوع {weather.today.sunrise?.slice(11, 16) ?? '—'} / غروب{' '}
                {weather.today.sunset?.slice(11, 16) ?? '—'}
              </p>
            )}
          </div>

          {editingLocation ? (
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              <input className="input" dir="ltr" placeholder="lat" value={coords.latitude} onChange={(e) => setCoords({ ...coords, latitude: e.target.value })} aria-label="عرض جغرافیایی" />
              <input className="input" dir="ltr" placeholder="lon" value={coords.longitude} onChange={(e) => setCoords({ ...coords, longitude: e.target.value })} aria-label="طول جغرافیایی" />
              <input className="input" placeholder="شهر (اختیاری)" value={coords.city} onChange={(e) => setCoords({ ...coords, city: e.target.value })} aria-label="شهر" />
              <div className="flex gap-2 sm:col-span-3">
                <button type="button" className="btn-primary" onClick={applyManual}>
                  اعمال موقعیت
                </button>
                <button type="button" className="btn-ghost" onClick={() => setEditingLocation(false)}>
                  انصراف
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn-soft" onClick={() => setEditingLocation(true)}>
                تنظیم دستی موقعیت
              </button>
              {geo?.source === 'manual' && (
                <button type="button" className="btn-ghost" onClick={() => setManualCoordinates(null)}>
                  بازگشت به تشخیص خودکار
                </button>
              )}
            </div>
          )}
        </Field>
      </div>
    </section>
  );
}

const SEASON_LABELS: Record<Season, string> = {
  spring: 'بهار',
  summer: 'تابستان',
  autumn: 'پاییز',
  winter: 'زمستان',
};
