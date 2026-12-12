import { useTranslation } from 'react-i18next';
import { Check, Moon, Palette, Sun, SunMoon } from 'lucide-react';
import { useTheme } from '../theme/ThemeProvider';
import type { SeasonMode, ThemeMode } from '../theme/ThemeProvider';
import { Field } from './ui';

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

/** Appearance controls: theme mode and the seasonal palette. */
export default function AppearanceSettings() {
  const { t } = useTranslation();
  // The location picker is its own section now (LocationSettings); this card is
  // only about how the app looks.
  const { mode, seasonMode, resolvedMode, resolvedSeason, geo, weather, setMode, setSeasonMode } = useTheme();

  const MODES: Array<{ value: ThemeMode; label: string; icon: typeof Sun }> = [
    { value: 'auto', label: t('appearance.modeAuto'), icon: SunMoon },
    { value: 'light', label: t('appearance.modeLight'), icon: Sun },
    { value: 'dark', label: t('appearance.modeDark'), icon: Moon },
  ];

  const SEASONS: Array<{ value: SeasonMode; label: string; swatch: string }> = [
    { value: 'auto', label: t('appearance.seasonAuto'), swatch: 'linear-gradient(135deg,#3fa86b,#e8a317,#c2622d,#4a7fd4)' },
    { value: 'spring', label: t('seasons.spring'), swatch: '#3fa86b' },
    { value: 'summer', label: t('seasons.summer'), swatch: '#e8a317' },
    { value: 'autumn', label: t('seasons.autumn'), swatch: '#c2622d' },
    { value: 'winter', label: t('seasons.winter'), swatch: '#4a7fd4' },
  ];

  return (
    <section className="card p-5">
      <h2 className="mb-3 flex items-center gap-2 section-title">
        <Palette size={16} aria-hidden />
        {t('appearance.title')}
      </h2>

      <div className="space-y-4">
        <Field label={t('appearance.mode')}>
          <Segmented<ThemeMode> options={MODES} value={mode} onChange={setMode} />
          <p className="mt-1.5 text-[11px] text-ink-400">
            {t('appearance.activeMode', { mode: resolvedMode === 'dark' ? t('appearance.modeDark') : t('appearance.modeLight') })}
            {mode === 'auto' && weather?.current
              ? t('appearance.basedOnLocal', { daypart: weather.current.is_day ? t('common.daypartDay') : t('common.daypartNight') })
              : ''}
            {mode === 'auto' && !weather?.current ? t('appearance.basedOnSystem') : ''}
          </p>
        </Field>

        <Field label={t('appearance.seasonPalette')}>
          <Segmented<SeasonMode> options={SEASONS} value={seasonMode} onChange={setSeasonMode} />
          <p className="mt-1.5 text-[11px] text-ink-400">
            {t('appearance.activeSeason', { season: t(`seasons.${resolvedSeason}`) })}
            {seasonMode === 'auto'
              ? t('appearance.seasonFromDate', { hemisphere: geo?.hemisphere === 'south' ? t('common.south') : t('common.north') })
              : ''}
          </p>
        </Field>

      </div>
    </section>
  );
}