import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { BookOpen } from 'lucide-react';
import { get } from '../lib/api';
import { toDateInput } from '../lib/format';
import type { LearningReport } from '../lib/types';

/**
 * A-009 — Learning Center. Short lessons chosen from what today is showing
 * (overload, a block that passed, low energy, overdue work, free time) and
 * offered where the user already is. Dismissible for the day; the lessons come
 * back when the signal does.
 */
export default function LearningCard() {
  const { t } = useTranslation();
  const dateKey = toDateInput(new Date());
  const [dismissed, setDismissed] = useState(() => localStorage.getItem('yadavar-learning-dismissed') === dateKey);

  const lessons = useQuery({
    queryKey: ['learning-lessons', dateKey],
    queryFn: () => get<LearningReport>('/learning/lessons'),
  });

  const items = lessons.data?.lessons ?? [];
  if (lessons.isLoading || lessons.isError || !items.length || dismissed) return null;

  return (
    <section className="card p-4" data-testid="learning-card">
      <div className="mb-2 flex items-center gap-2">
        <BookOpen size={15} className="text-primary-600" aria-hidden />
        <h2 className="section-title">{t('learning.title')}</h2>
        <div className="flex-1" />
        <button
          className="btn-ghost text-xs"
          data-testid="learning-dismiss"
          onClick={() => {
            localStorage.setItem('yadavar-learning-dismissed', dateKey);
            setDismissed(true);
          }}
          type="button"
        >
          {t('learning.dismiss')}
        </button>
      </div>
      <ul className="space-y-2">
        {items.map((lesson) => (
          <li key={lesson.id} className="rounded-xl border border-ink-100 p-2.5" data-testid={`learning-lesson-${lesson.topic}`}>
            <p className="text-sm font-medium">{t(lesson.title_key)}</p>
            <p className="mt-1 text-xs leading-5 text-ink-600">{t(lesson.body_key)}</p>
            <p className="mt-1 text-xs leading-5 text-ink-700">{t(lesson.step_key)}</p>
            <Link
              to={lesson.action_path}
              className="mt-1 inline-block text-xs text-primary-600 underline"
              data-testid={`learning-action-${lesson.topic}`}
            >
              {t('learning.action')}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
