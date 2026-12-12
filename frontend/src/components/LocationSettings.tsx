import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, Globe2, MapPin, Plus, Search, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import { del, errorMessage, get, post, qs } from '../lib/api';
import { useToast } from './ui';
import { useTheme } from '../theme/ThemeProvider';
import { currentLang } from '../i18n';

/**
 * Locations: where the app thinks the user is, and the places they keep.
 *
 * The detected location drives the weather badge and the automatic day/night
 * switch, so it is a real setting, not decoration — it lives in its own section
 * instead of inside the appearance card. A place is saved with its coordinates
 * (a name alone cannot be resolved offline) and one of them can be activated.
 */

interface PlaceSuggestion {
  id: string;
  name: string;
  admin1: string | null;
  country: string | null;
  latitude: number;
  longitude: number;
  timezone: string | null;
}

interface SavedPlace {
  id: string;
  name: string;
  admin1: string | null;
  country: string | null;
  latitude: number;
  longitude: number;
  timezone: string | null;
  saved_at: string;
}

const coords = (place: { latitude: number; longitude: number }) =>
  `${place.latitude.toFixed(2)}, ${place.longitude.toFixed(2)}`;

export default function LocationSettings() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const { geo, geoLoading, weather, setManualCoordinates } = useTheme();

  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');

  // 350 ms is enough for a city name and keeps the upstream call count sane.
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [query]);

  const saved = useQuery({ queryKey: ['saved-places'], queryFn: () => get<SavedPlace[]>('/places/saved') });

  const suggestions = useQuery({
    queryKey: ['place-search', debounced, currentLang()],
    queryFn: () =>
      get<{ available: boolean; results: PlaceSuggestion[] }>(
        `/places/search${qs({ q: debounced, limit: 8, lang: currentLang() })}`,
      ),
    enabled: debounced.length >= 2,
    staleTime: 5 * 60_000,
  });

  const saveAndActivate = useMutation({
    mutationFn: async (place: PlaceSuggestion) => {
      const list = await post<SavedPlace[]>('/places/saved', {
        name: place.name,
        admin1: place.admin1 ?? undefined,
        country: place.country ?? undefined,
        latitude: place.latitude,
        longitude: place.longitude,
        timezone: place.timezone ?? undefined,
      });
      const savedPlace = list.find(
        (row) => row.latitude.toFixed(2) === place.latitude.toFixed(2) && row.longitude.toFixed(2) === place.longitude.toFixed(2),
      );
      if (savedPlace) await post(`/places/saved/${savedPlace.id}/activate`, {});
      return list;
    },
    onSuccess: (_data, place) => {
      void queryClient.invalidateQueries();
      // The server now holds the choice; the provider holds what the page reads,
      // so it has to be told too — otherwise weather and the day/night switch keep
      // the previous city until a reload.
      setManualCoordinates({ latitude: place.latitude, longitude: place.longitude, city: place.name });
      setQuery('');
      setDebounced('');
      notify(t('location.activatedToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const activate = useMutation({
    mutationFn: (place: SavedPlace) => post(`/places/saved/${place.id}/activate`, {}),
    onSuccess: (_data, place) => {
      void queryClient.invalidateQueries();
      setManualCoordinates({ latitude: place.latitude, longitude: place.longitude, city: place.name });
      notify(t('location.activatedToast'), 'success');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const remove = useMutation({
    mutationFn: (place: SavedPlace) => del(`/places/saved/${place.id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries();
      notify(t('location.removedToast'), 'info');
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const results = useMemo(() => suggestions.data?.results ?? [], [suggestions.data]);
  const list = saved.data ?? [];

  return (
    <section className="card p-5" data-testid="location-settings">
      <h2 className="mb-1 flex items-center gap-2 section-title">
        <MapPin size={17} className="text-primary-600" aria-hidden /> {t('location.title')}
      </h2>
      <p className="mb-3 text-xs text-ink-500">{t('location.subtitle')}</p>

      <div className="rounded-xl border border-ink-200 bg-ink-50 p-3 text-xs text-ink-600" data-testid="location-current">
        {geoLoading ? (
          t('appearance.detecting')
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1 font-medium text-ink-700">
              <MapPin size={13} aria-hidden />
              {geo?.city ?? t('appearance.unknown')}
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
            {/* The value is LTR ("server", "manual"); the label is Persian. Kept
                apart so the colon does not jump to the wrong side of it. */}
            <span className="text-ink-400">
              {t('location.sourceLabel')}: <span dir="ltr">{geo?.source ?? '—'}</span>
            </span>
            {weather?.current && (
              <span className="text-ink-400">
                {Math.round(weather.current.temperature_c)}°
              </span>
            )}
          </div>
        )}
        {geo?.source === 'manual' && (
          <button className="btn-ghost mt-2 px-2 py-1 text-[11px]" onClick={() => setManualCoordinates(null)} type="button">
            {t('location.backToAuto')}
          </button>
        )}
      </div>

      <div className="mt-4">
        <label className="mb-1 block text-xs font-medium text-ink-600" htmlFor="place-search">
          {t('location.searchLabel')}
        </label>
        <div className="relative">
          <Search size={15} className="pointer-events-none absolute end-3 top-2.5 text-ink-400" aria-hidden />
          <input
            id="place-search"
            className="input pe-9"
            placeholder={t('location.searchPlaceholder')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            autoComplete="off"
            data-testid="place-search"
          />
        </div>

        {debounced.length >= 2 && (
          <div className="mt-2 overflow-hidden rounded-xl border border-ink-200" data-testid="place-suggestions">
            {suggestions.isLoading ? (
              <p className="p-3 text-xs text-ink-400">{t('location.searching')}</p>
            ) : suggestions.data && !suggestions.data.available ? (
              <p className="p-3 text-xs text-ink-400">{t('location.unavailable')}</p>
            ) : results.length ? (
              <ul className="divide-y divide-ink-100">
                {results.map((place) => (
                  <li key={`${place.id}-${place.latitude}`} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm text-ink-800">
                        {place.name}
                        {place.admin1 ? <span className="text-ink-400"> · {place.admin1}</span> : null}
                        {place.country ? <span className="text-ink-400"> · {place.country}</span> : null}
                      </p>
                      <p className="text-[10px] text-ink-400" dir="ltr">
                        {coords(place)}
                        {place.timezone ? ` · ${place.timezone}` : ''}
                      </p>
                    </div>
                    <button
                      className="btn-soft shrink-0 px-2 py-1 text-xs"
                      onClick={() => saveAndActivate.mutate(place)}
                      disabled={saveAndActivate.isPending}
                      type="button"
                      data-testid={`place-add-${place.latitude.toFixed(2)}-${place.longitude.toFixed(2)}`}
                    >
                      <Plus size={13} /> {t('location.saveAndUse')}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="p-3 text-xs text-ink-400">{t('location.noResults')}</p>
            )}
          </div>
        )}
      </div>

      <div className="mt-4">
        <h3 className="mb-2 text-xs font-semibold text-ink-600">{t('location.savedTitle')}</h3>
        {saved.isLoading ? (
          <p className="text-xs text-ink-400">…</p>
        ) : list.length ? (
          <ul className="space-y-1.5" data-testid="saved-places">
            {list.map((place) => {
              const active =
                geo?.source === 'manual' &&
                geo.latitude?.toFixed(2) === place.latitude.toFixed(2) &&
                geo.longitude?.toFixed(2) === place.longitude.toFixed(2);
              return (
                <li
                  key={place.id}
                  className={clsx(
                    'flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2',
                    active ? 'border-primary-300 bg-primary-50/60' : 'border-ink-200',
                  )}
                  data-testid={`saved-place-${place.id}`}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm text-ink-800">
                      {place.name}
                      {place.country ? <span className="text-ink-400"> · {place.country}</span> : null}
                      {active && <Check size={13} className="ms-1 inline text-primary-600" aria-hidden />}
                    </p>
                    <p className="text-[10px] text-ink-400" dir="ltr">
                      {coords(place)}
                      {place.timezone ? ` · ${place.timezone}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    {!active && (
                      <button
                        className="btn-soft px-2 py-1 text-xs"
                        onClick={() => activate.mutate(place)}
                        disabled={activate.isPending}
                        type="button"
                        data-testid={`saved-place-use-${place.id}`}
                      >
                        {t('location.use')}
                      </button>
                    )}
                    <button
                      className="btn-ghost px-2 py-1 text-xs text-red-600"
                      onClick={() => remove.mutate(place)}
                      disabled={remove.isPending}
                      aria-label={t('location.removeAria', { name: place.name })}
                      type="button"
                      data-testid={`saved-place-remove-${place.id}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-xs text-ink-400">{t('location.empty')}</p>
        )}
      </div>
    </section>
  );
}