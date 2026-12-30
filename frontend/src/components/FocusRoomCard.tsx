import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Users, LogOut, DoorOpen } from 'lucide-react';
import { errorMessage, post } from '../lib/api';
import { useToast } from './ui';

/**
 * v0.40 (A) — focus room card (body doubling, presence only; ADR-BD-001).
 *
 * The card joins a room by code, shows who is present (name or "همراه", state,
 * minutes) and leaves. A heartbeat every 30s refreshes the 120s presence TTL;
 * unmounting stops it, so closing the tab removes the person within two minutes.
 * Nothing from the user's tasks or notes is sent or shown.
 */

interface FocusParticipant {
  participant_id: string;
  name: string | null;
  state: 'focusing' | 'break';
  minutes: 25 | 50;
  joined_at: string;
  ends_at: string;
}

interface FocusRoomView {
  room: string;
  participant_id: string;
  participants: FocusParticipant[];
}

const HEARTBEAT_MS = 30_000;

export default function FocusRoomCard() {
  const { t } = useTranslation();
  const { notify } = useToast();
  const [code, setCode] = useState('');
  const [minutes, setMinutes] = useState<25 | 50>(25);
  const [joined, setJoined] = useState<FocusRoomView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const join = useMutation({
    mutationFn: (roomCode: string) =>
      post<FocusRoomView>(`/focus/rooms/${encodeURIComponent(roomCode)}/join`, { state: 'focusing', minutes }),
    onSuccess: (view) => {
      setJoined(view);
      setError(null);
      notify(t('focus.joined'), 'success');
    },
    onError: (err) => setError(errorMessage(err)),
  });

  const heartbeat = useMutation({
    mutationFn: (roomCode: string) =>
      post<FocusRoomView>(`/focus/rooms/${encodeURIComponent(roomCode)}/heartbeat`, { state: 'focusing', minutes }),
    onSuccess: (view) => setJoined(view),
    onError: () => setJoined(null),
  });

  const leave = useMutation({
    mutationFn: (roomCode: string) => post(`/focus/rooms/${encodeURIComponent(roomCode)}/leave`, {}),
    onSuccess: () => {
      setJoined(null);
      notify(t('focus.left'), 'info');
    },
    onError: (err) => notify(errorMessage(err), 'error'),
  });

  useEffect(() => {
    if (!joined) return;
    const roomCode = joined.room;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      heartbeat.mutate(roomCode);
    }, HEARTBEAT_MS);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined?.room]);

  const self = joined?.participants.find((participant) => participant.participant_id === joined.participant_id);
  const remaining = self ? Math.max(0, Math.round((new Date(self.ends_at).getTime() - now) / 60_000)) : 0;

  return (
    <section className="card p-5" data-testid="focus-card">
      <h2 className="section-title mb-1 flex items-center gap-2">
        <Users size={16} className="text-primary-600" aria-hidden /> {t('focus.title')}
      </h2>

      {!joined ? (
        <>
          <p className="mb-3 text-sm text-ink-500">{t('focus.subtitle')}</p>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const roomCode = code.trim().toLowerCase();
              if (!roomCode) return;
              join.mutate(roomCode);
            }}
          >
            <input
              className="input max-w-[220px]"
              data-testid="focus-code"
              placeholder={t('focus.codePlaceholder')}
              aria-label={t('focus.codePlaceholder')}
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
            <select
              className="input max-w-[130px]"
              aria-label={t('focus.minutesLabel')}
              value={minutes}
              onChange={(event) => setMinutes(Number(event.target.value) as 25 | 50)}
            >
              <option value={25}>{t('focus.minutes25')}</option>
              <option value={50}>{t('focus.minutes50')}</option>
            </select>
            <button className="btn-primary" data-testid="focus-join" type="submit" disabled={join.isPending}>
              <DoorOpen size={15} /> {t('focus.join')}
            </button>
          </form>
          {error && (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-300" role="alert" data-testid="focus-error">
              {error}
            </p>
          )}
        </>
      ) : (
        <>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink-600" data-testid="focus-room">
              {t('focus.room', { room: joined.room })} · {t('focus.participants', { count: joined.participants.length })} ·{' '}
              {t('focus.remaining', { minutes: remaining })}
            </p>
            <button
              className="btn-ghost text-xs"
              data-testid="focus-leave"
              type="button"
              onClick={() => leave.mutate(joined.room)}
              disabled={leave.isPending}
            >
              <LogOut size={14} /> {t('focus.leave')}
            </button>
          </div>
          <ul className="space-y-1" data-testid="focus-participants">
            {joined.participants.map((participant) => (
              <li
                key={participant.participant_id}
                className="flex items-center justify-between rounded-lg bg-ink-50 px-3 py-1.5 text-sm"
                data-testid="focus-participant"
              >
                <span>
                  {participant.name ?? t('focus.anonymous')}
                  {participant.participant_id === joined.participant_id && (
                    <span className="ms-2 text-xs text-ink-400">({t('focus.you')})</span>
                  )}
                </span>
                <span className="text-xs text-ink-500">
                  {participant.state === 'break' ? t('focus.stateBreak') : t('focus.stateFocusing')} ·{' '}
                  {participant.minutes === 50 ? t('focus.minutes50') : t('focus.minutes25')}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
