import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Bell, Check, X } from 'lucide-react';
import clsx from 'clsx';
import { errorMessage, get, patch, post } from '../lib/api';
import { useToast } from './ui';

/**
 * Reminders the server has already decided to show.
 *
 * The notifications service has existed with scheduling, four types and a dispatcher
 * that flips PENDING to SENT when the time comes -- and nothing in the product ever
 * displayed one. A reminder nobody sees is a database row.
 *
 * What is shown is `SENT`: due, and not yet handled. `PENDING` is deliberately excluded,
 * because showing a reminder before its time teaches the user to ignore the bell.
 * Dismissing is not deleting: the row stays with status DISMISSED, so "I saw it and said
 * no" remains distinguishable from "it never arrived".
 */

interface Notification {
  id: string;
  notification_type: 'TIME_BASED' | 'PREPARATION_BASED' | 'CONTEXT_BASED' | 'RECOVERY_BASED';
  title: string;
  body: string;
  status: 'PENDING' | 'SENT' | 'READ' | 'DISMISSED';
  scheduled_at: string;
}

export function NotificationBell() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [open, setOpen] = useState(false);

  const delivered = useQuery({
    queryKey: ['notifications', 'SENT'],
    queryFn: () => get<Notification[]>('/notifications?status=SENT&limit=20'),
    // A reminder that appears only after a manual reload is not a reminder.
    refetchInterval: 60_000,
  });

  const items = delivered.data ?? [];

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };

  const markRead = useMutation({
    mutationFn: (id: string) => patch<Notification>(`/notifications/${id}`, { status: 'READ' }),
    onSuccess: invalidate,
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const dismiss = useMutation({
    mutationFn: (id: string) => post<Notification>(`/notifications/${id}/dismiss`, {}),
    onSuccess: invalidate,
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  return (
    <div className="relative">
      <button
        type="button"
        className="btn-ghost relative px-2 py-1"
        aria-label={t('notifications.bell')}
        aria-expanded={open}
        data-testid="notification-bell"
        onClick={() => setOpen((value) => !value)}
      >
        <Bell size={16} />
        {items.length > 0 && (
          <span
            className="absolute -end-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary-600 px-1 text-[10px] font-bold text-white"
            data-testid="notification-count"
          >
            {items.length}
          </span>
        )}
      </button>

      {open && (
        <div
          className="absolute end-0 top-full z-30 mt-2 w-80 rounded-2xl border border-ink-200 bg-white p-2 shadow-lg"
          data-testid="notification-panel"
        >
          <p className="px-2 py-1 text-[11px] font-semibold text-ink-600">{t('notifications.title')}</p>

          {delivered.isLoading ? (
            <p className="px-2 py-3 text-[11px] text-ink-400">{t('common.loading')}</p>
          ) : items.length === 0 ? (
            <p className="px-2 py-3 text-[11px] text-ink-400" data-testid="notification-empty">
              {t('notifications.empty')}
            </p>
          ) : (
            <ul className="max-h-80 space-y-1 overflow-y-auto">
              {items.map((item) => (
                <li key={item.id} className="rounded-xl p-2 hover:bg-ink-50" data-testid="notification-item">
                  <p className="text-xs font-medium text-ink-800">{item.title}</p>
                  <p className="mt-0.5 text-[11px] leading-5 text-ink-500">{item.body}</p>
                  <div className="mt-1 flex items-center gap-1">
                    <button
                      type="button"
                      className="btn-ghost px-1.5 py-0.5 text-[10px]"
                      onClick={() => markRead.mutate(item.id)}
                      disabled={markRead.isPending}
                      data-testid="notification-read"
                    >
                      <Check size={11} /> {t('notifications.markRead')}
                    </button>
                    <button
                      type="button"
                      className={clsx('btn-ghost px-1.5 py-0.5 text-[10px]')}
                      onClick={() => dismiss.mutate(item.id)}
                      disabled={dismiss.isPending}
                      data-testid="notification-dismiss"
                    >
                      <X size={11} /> {t('notifications.dismiss')}
                    </button>
                    <span className="ms-auto text-[10px] text-ink-400" dir="ltr">
                      {new Date(item.scheduled_at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <p className="mt-1 px-2 text-[10px] leading-4 text-ink-400">{t('notifications.hint')}</p>
        </div>
      )}
    </div>
  );
}
