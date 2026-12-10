import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SuggestedEvent } from '../../lib/api-p3';
import { listSuggested } from '../../lib/api-p3';
import { SuggestionCard } from './SuggestionCard';
import { Button } from '../ui';

export function SuggestionList() {
  const { t } = useTranslation(['discovery', 'suggestedEventTypes']);
  const [suggestions, setSuggestions] = useState<SuggestedEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(5);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listSuggested({ limit: 50 })
      .then((res) => {
        if (!cancelled) {
          setSuggestions(res.data ?? []);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  const handleAction = (
    _result: 'accepted' | 'rejected' | 'saved',
    suggestion: SuggestedEvent,
  ) => {
    // Remove the suggestion from the list after action
    setSuggestions((prev) => prev.filter((s) => s.id !== suggestion.id));
  };

  if (loading) {
    return (
      <div className="text-center py-8 text-ink-400">
        {t('discovery:loading')}
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center py-8 text-error">
        {error}
      </div>
    );
  }

  if (suggestions.length === 0) {
    return (
      <div className="text-center py-12">
        <div className="text-4xl mb-3" aria-hidden="true">🌙</div>
        <p className="text-ink-500 text-sm">{t('discovery:empty')}</p>
        <p className="text-ink-400 text-xs mt-1">{t('discovery:emptyHint')}</p>
      </div>
    );
  }

  const visible = suggestions.slice(0, visibleCount);
  const remaining = suggestions.length - visibleCount;

  return (
    <div className="space-y-3">
      {visible.map((s) => (
        <SuggestionCard
          key={s.id}
          suggestion={s}
          onAction={handleAction}
        />
      ))}
      {remaining > 0 && (
        <button
          type="button"
          onClick={() => setVisibleCount(visibleCount + 5)}
          className="w-full text-center text-sm text-ink-500 hover:text-ink-700 dark:hover:text-ink-300 py-2 transition-colors"
        >
          {t('discovery:showMore', { count: remaining })}
        </button>
      )}
    </div>
  );
}
