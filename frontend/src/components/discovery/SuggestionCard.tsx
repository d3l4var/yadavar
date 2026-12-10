import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SuggestedEvent } from '../../lib/api-p3';
import { acceptSuggested, rejectSuggested, saveSuggestedForLater } from '../../lib/api-p3';
import { Badge } from '../ui';

interface Props {
  suggestion: SuggestedEvent;
  onAction?: (result: 'accepted' | 'rejected' | 'saved', suggestion: SuggestedEvent) => void;
}

const EVENT_ICONS: Record<string, string> = {
  CINEMA: '🎬',
  EXHIBITION: '🎨',
  MEETING: '👥',
  CONCERT: '🎤',
  CLASS: '📚',
  SOCIAL: '🎉',
  OTHER: '📅',
};

function formatEventTime(startAt: string, endAt: string | null): string {
  const start = new Date(startAt);
  const now = new Date();
  const isToday = start.toDateString() === now.toDateString();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const isTomorrow = start.toDateString() === tomorrow.toDateString();

  const timeStr = start.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
  const dayStr = isToday
    ? 'امشب'
    : isTomorrow
      ? 'فردا'
      : start.toLocaleDateString('fa-IR', { weekday: 'short', day: 'numeric', month: 'short' });

  if (endAt) {
    const end = new Date(endAt);
    const endTimeStr = end.toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
    return `${dayStr} ${timeStr} - ${endTimeStr}`;
  }
  return `${dayStr} ${timeStr}`;
}

function formatPrice(price: number | null): string | null {
  if (price === null) return null;
  return new Intl.NumberFormat('fa-IR').format(price) + ' ت';
}

export function SuggestionCard({ suggestion, onAction }: Props) {
  const { t } = useTranslation(['suggested', 'suggestedEventTypes', 'discovery']);
  const [showReasons, setShowReasons] = useState(false);
  const [loading, setLoading] = useState<'accept' | 'reject' | 'save' | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [rejected, setRejected] = useState(false);

  const eventType = suggestion.event_type;
  const icon = EVENT_ICONS[eventType] ?? '📅';
  const reasons = suggestion.discovery_metadata?.reasons ?? [];
  const matchScore = suggestion.discovery_metadata?.matchScore;
  const distanceKm = suggestion.discovery_metadata?.distance_km;
  const price = formatPrice(suggestion.price);

  const handleAccept = async () => {
    setLoading('accept');
    try {
      await acceptSuggested(suggestion.id);
      setAccepted(true);
      onAction?.('accepted', suggestion);
    } finally {
      setLoading(null);
    }
  };

  const handleReject = async () => {
    setLoading('reject');
    try {
      await rejectSuggested(suggestion.id);
      setRejected(true);
      onAction?.('rejected', suggestion);
    } finally {
      setLoading(null);
    }
  };

  const handleSave = async () => {
    setLoading('save');
    try {
      await saveSuggestedForLater(suggestion.id);
      onAction?.('saved', suggestion);
    } finally {
      setLoading(null);
    }
  };

  if (accepted) {
    return (
      <article
        className="rounded-lg border border-primary-200 bg-primary-50 dark:bg-primary-900/10 p-4"
        role="status"
        aria-label={t('suggested:added')}
      >
        <p className="text-sm font-medium text-primary-700 dark:text-primary-300">
          ✅ {t('suggested:added')}
        </p>
        <p className="text-xs text-ink-500 mt-1">
          {t('suggested:addedHint', { title: suggestion.title, time: formatEventTime(suggestion.start_at, suggestion.end_at) })}
        </p>
      </article>
    );
  }

  if (rejected) {
    return null; // Card disappears with animation on reject
  }

  return (
    <article
      className="suggestion-card rounded-lg border border-ink-200 dark:border-ink-700 bg-surface p-4 transition-all hover:shadow-md"
      role="article"
      aria-label={t('suggestedEventTypes:' + eventType)}
    >
      <div className="flex items-start gap-3">
        <span className="text-2xl" aria-hidden="true">{icon}</span>
        <div className="flex-1 min-w-0">
          <h3 className="text-base font-semibold text-ink-900 dark:text-ink-50 truncate">
            {suggestion.title}
          </h3>
          {suggestion.location_name && (
            <p className="text-xs text-ink-500 mt-0.5">
              {suggestion.location_name}
              {distanceKm !== undefined && distanceKm !== Infinity && (
                <> · {t('discovery:km', { value: distanceKm.toFixed(1) })}</>
              )}
            </p>
          )}
          <p className="text-sm text-ink-700 dark:text-ink-300 mt-1">
            {formatEventTime(suggestion.start_at, suggestion.end_at)}
            {price && <> · {price}</>}
          </p>
          {suggestion.discount_percent && suggestion.discount_percent > 0 && (
            <span className="mt-1 inline-block">
              <Badge tone="green">{t('suggested:discount', { percent: suggestion.discount_percent })}</Badge>
            </span>
          )}
        </div>
      </div>

      {reasons.length > 0 && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowReasons(!showReasons)}
            aria-expanded={showReasons}
            aria-controls={`reasons-${suggestion.id}`}
            className="text-xs text-ink-500 hover:text-ink-700 dark:hover:text-ink-300 transition-colors"
          >
            {t('suggested:why')} {showReasons ? '▴' : '▾'}
          </button>
          {showReasons && (
            <ul id={`reasons-${suggestion.id}`} className="mt-2 space-y-1">
              {reasons.map((reason) => (
                <li key={reason} className="text-xs text-ink-500 flex items-center gap-1">
                  <span aria-hidden="true">✓</span>
                  {t(`suggested:reasons.${reason}`)}
                </li>
              ))}
              {matchScore !== undefined && (
                <li className="text-xs text-ink-400">
                  {t('suggested:matchScore')}: {matchScore.toFixed(2)}
                </li>
              )}
            </ul>
          )}
        </div>
      )}

      <div className="flex gap-2 mt-3">
        <button
          className="btn-primary px-3 py-1 text-xs"
          onClick={handleAccept}
          disabled={loading !== null}
          aria-label={t('suggested:accept')}
        >
          {loading === 'accept' ? '…' : t('suggested:accept')}
        </button>
        <button
          className="btn-ghost px-3 py-1 text-xs"
          onClick={handleSave}
          disabled={loading !== null}
          aria-label={t('suggested:later')}
        >
          {loading === 'save' ? '…' : t('suggested:later')}
        </button>
        <button
          className="btn-ghost px-3 py-1 text-xs"
          onClick={handleReject}
          disabled={loading !== null}
          aria-label={t('suggested:reject')}
        >
          {loading === 'reject' ? '…' : t('suggested:reject')}
        </button>
      </div>
    </article>
  );
}
