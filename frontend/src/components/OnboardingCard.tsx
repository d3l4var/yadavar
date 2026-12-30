import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Clock, Compass, ListTodo, Play } from 'lucide-react';
import { errorMessage, get, patch } from '../lib/api';
import { useToast } from './ui';
import type { User } from '../lib/types';

/**
 * v0.37 (C+D) — problem-first onboarding.
 *
 * Competitor Analysis §6: "choose the problem, not the tool". A fresh account
 * lands on Today with no idea which of the many surfaces answers its current
 * pain, so the first screen asks for the pain and routes to the one tool that
 * matches it — including Plan Recovery, which the report (§9 item 6) says must
 * be visible at the start rather than buried in settings.
 *
 * The choice is stored in users.preferences.onboarding (server-side, merged by
 * PATCH /users/me), so it is not tied to one browser.
 */

type Problem = 'start' | 'time' | 'overdue';
type Choice = Problem | 'skipped';

interface OnboardingState {
  done?: boolean;
  problem?: Choice;
  done_at?: string;
}

export default function OnboardingCard() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useToast();

  const me = useQuery({ queryKey: ['me'], queryFn: () => get<User>('/users/me') });

  const finish = useMutation({
    mutationFn: (problem: Choice) =>
      patch<User>('/users/me', {
        preferences: { onboarding: { done: true, problem, done_at: new Date().toISOString() } },
      }),
    onSuccess: (user) => {
      queryClient.setQueryData(['me'], user);
    },
    onError: (error) => notify(errorMessage(error), 'error'),
  });

  const state = (me.data?.preferences as { onboarding?: OnboardingState } | null | undefined)?.onboarding;
  if (!me.data || state?.done) return null;

  const choose = (problem: Problem) => {
    finish.mutate(problem);
    if (problem === 'start') {
      // Layout owns the Quick Capture modal; it listens for this event.
      window.dispatchEvent(new CustomEvent('yadavar:open-capture'));
    } else if (problem === 'time') {
      navigate('/calendar');
    } else {
      navigate('/tasks');
    }
  };

  const options: Array<{ problem: Problem; icon: typeof Play; label: string; hint: string }> = [
    { problem: 'start', icon: Play, label: t('onboarding.start'), hint: t('onboarding.startHint') },
    { problem: 'time', icon: Clock, label: t('onboarding.time'), hint: t('onboarding.timeHint') },
    { problem: 'overdue', icon: ListTodo, label: t('onboarding.overdue'), hint: t('onboarding.overdueHint') },
  ];

  return (
    <section className="card p-5" data-testid="onboarding-card" aria-labelledby="onboarding-title">
      <div className="mb-1 flex items-center gap-2">
        <Compass size={17} className="text-primary-600" />
        <h2 id="onboarding-title" className="section-title">
          {t('onboarding.title')}
        </h2>
      </div>
      <p className="mb-4 text-sm text-ink-500">{t('onboarding.subtitle')}</p>

      <div className="grid gap-3 sm:grid-cols-3">
        {options.map(({ problem, icon: Icon, label, hint }) => (
          <button
            key={problem}
            type="button"
            data-testid={`onboarding-${problem}`}
            className="btn-soft flex h-full flex-col items-start gap-1 text-start"
            disabled={finish.isPending}
            onClick={() => choose(problem)}
          >
            <span className="flex items-center gap-2 font-bold">
              <Icon size={16} /> {label}
            </span>
            <span className="text-xs font-normal text-ink-400">{hint}</span>
          </button>
        ))}
      </div>

      <div className="mt-3">
        <button
          type="button"
          data-testid="onboarding-skip"
          className="btn-ghost text-xs"
          disabled={finish.isPending}
          onClick={() => finish.mutate('skipped')}
        >
          {t('onboarding.skip')}
        </button>
      </div>
    </section>
  );
}
