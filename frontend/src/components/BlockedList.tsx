import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Lock, Wrench } from 'lucide-react';
import type { BlockedTask } from '../lib/types';

/**
 * Tasks that cannot be started right now.
 *
 * This is not a backlog: it exists so a specific obstacle can be removed. No
 * start button, no failure counter, no warning colour — being blocked is a
 * state, not a verdict on the user. When the data does not say why a task is
 * blocked, nothing is invented.
 */
export default function BlockedList({ items }: { items: BlockedTask[] }) {
  const { t } = useTranslation();
  if (!items.length) return null;

  return (
    <section className="card p-4" data-testid="blocked-list">
      <div className="mb-2 flex items-center gap-2">
        <Lock size={15} className="text-ink-500" aria-hidden />
        <h2 className="section-title">{t('blocked.title')}</h2>
        <span className="chip bg-ink-100 text-ink-600">{items.length}</span>
      </div>
      <p className="mb-3 text-[11px] text-ink-500">{t('blocked.hint')}</p>

      <ul className="space-y-2">
        {items.map((item) => (
          <li
            key={item.task_id}
            className="rounded-xl border border-ink-100 p-2.5"
            data-testid={`blocked-item-${item.task_id}`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <Link to={`/tasks?task=${item.task_id}`} className="min-w-0 flex-1 truncate text-sm font-medium hover:underline">
                {item.title || t('blocked.untitled')}
              </Link>
              <span className="chip bg-ink-100 text-ink-600">
                {item.status === 'STUCK' ? t('blocked.stuck') : t('blocked.blocked')}
              </span>
            </div>
            {/* Only what the data actually says — no guessed cause. */}
            {item.unblock_hint && <p className="mt-1 text-[11px] leading-5 text-ink-500">{item.unblock_hint}</p>}
            <div className="mt-2 flex flex-wrap gap-2">
              <Link to={`/tasks?task=${item.task_id}`} className="btn-soft px-2 py-1 text-xs">
                <Wrench size={12} /> {t('blocked.unblock')}
              </Link>
              <Link to={`/tasks?task=${item.task_id}`} className="btn-ghost px-2 py-1 text-xs">
                {t('blocked.viewTask')}
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
