import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Sparkles, X, Loader2 } from 'lucide-react';
import clsx from 'clsx';
import { get, post } from '../lib/api';
import { AgentRunHistory } from './AgentRunHistory';
import { useQuery, useQueryClient } from '@tanstack/react-query';

/**
 * A1 — the floating assistant.
 *
 * Three things this UI refuses to do, because the API makes them impossible and
 * the interface should not pretend otherwise:
 *
 *  * it never offers an action. There is no "create", "move" or "delete" button,
 *    and the panel says it is read-only — a read-only copilot that *looks* like it
 *    can write teaches the wrong expectation.
 *  * it never shows an answer without saying what it read. `tool_calls` is rendered
 *    as a list, so the user can check the claim instead of trusting the prose.
 *  * it never hides a refusal. When the planner does not understand the question,
 *    the refusal is shown verbatim — it names the three shapes it does understand.
 */

interface Citation {
  type: 'task' | 'event' | 'note';
  id: string;
  title: string;
}

interface ToolCall {
  tool: string;
  reason: string;
  status: 'OK' | 'FAILED';
  error: string | null;
}

interface Proposal {
  id: string;
  tool: string;
  summary: string;
  expires_at: string;
}

interface KnowledgeSource {
  id: string;
  title: string;
  source_ref: string | null;
}

interface ActivityDraft {
  kind: 'task' | 'event' | 'note';
  title: string;
  activity: string | null;
  when: { start: string; end: string; all_day: boolean; date: string } | null;
  where: string | null;
  duration_minutes: number | null;
}

interface AskResponse {
  run_id: string;
  intent: string;
  answer: string;
  /** Activity details: what the sentence carried, and the draft while one is missing. */
  activity?: unknown | null;
  activity_draft?: ActivityDraft | null;
  citations: Citation[];
  tool_calls: ToolCall[];
  /** KAP-5 — the KB entries a counsel answer was built from. Empty for the template. */
  sources: KnowledgeSource[];
  answer_engine: 'llm' | 'template' | null;
  deterministic: boolean;
  proposal: Proposal | null;
  /** Converse — the shape of this turn: many requests, a continuation, or a chat turn. */
  turn?: TurnShape;
  /** A4/converse — the mode the server took, the batch of proposals, and a stored plan. */
  mode?: 'ANSWER' | 'TOOLS' | 'CLARIFY' | 'PLAN' | 'FALLBACK';
  proposals?: Array<{ id: string; tool: string; summary: string; expires_at: string }>;
  plan?: { id: string; status: string; expires_at: string | null; steps: number; reads: number; writes: number } | null;
}

/** Converse — mirrors `backend/src/agent/converse/turn-shape.ts`. */
interface TurnShape {
  kind: 'single_request' | 'multi_request' | 'continuation' | 'companionship';
  requests: number;
  continuation: boolean;
  companionship: boolean;
}

/**
 * AX-1/AX-4/AX-5 — the plan and ReAct surfaces, reachable only when the account
 * holds the separate `agent.converse` consent (AX-4).
 *
 * The mode chips exist instead of guessing the route from keywords here: the
 * server already decides `needsReactLoop` and the plan gate, and a client copy of
 * that rule would drift. The user picks what they are asking for; the server
 * stays the judge of what it will do.
 */
type AgentMode = 'ask' | 'plan' | 'react';

interface PlanStep {
  tool: string;
  why: string;
  kind: 'read' | 'write';
}

interface CreatePlanResult {
  conversation_id: string;
  intent: 'MULTI_STEP_PLAN' | 'TEMPLATE_FALLBACK';
  plan: { steps: PlanStep[] } | null;
  plan_id: string | null;
  expires_at: string | null;
  answer: string;
  answer_engine: 'llm' | 'template';
  model: string | null;
}

interface ReactIteration {
  iteration: number;
  step: { type: string; tool?: string; reason?: string };
  error: string | null;
  duration_ms: number;
}

interface ReactResult {
  iterations: ReactIteration[];
  final_answer: string;
  status: 'completed' | 'max_iterations' | 'failed';
  tool_calls: number;
}

interface ApproveResult {
  plan_id: string;
  status: string;
  undo_token: string | null;
}

type PlanDecision =
  | { kind: 'approved'; undoToken: string | null }
  | { kind: 'rejected' }
  | { kind: 'undone' }
  | { kind: 'expired' }
  | { kind: 'failed' };

const citationHref = (citation: Citation): string => {
  switch (citation.type) {
    case 'task':
      return `/tasks?task=${citation.id}`;
    case 'event':
      return `/calendar?entry=${citation.id}`;
    default:
      return `/notes?note=${citation.id}`;
  }
};

export function AgentAssistant() {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<AskResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [decision, setDecision] = useState<{ id: string; outcome: 'applied' | 'rejected' | 'expired' | 'failed' } | null>(null);
  /** AX — plan and ReAct results live beside the ask answer, one mode at a time. */
  const [mode, setMode] = useState<AgentMode>('ask');
  const [plan, setPlan] = useState<CreatePlanResult | null>(null);
  const [react, setReact] = useState<ReactResult | null>(null);
  const [planDecision, setPlanDecision] = useState<PlanDecision | null>(null);
  /**
   * Converse — the last turns as this tab heard them (max 6). Sent back with the
   * next ask so "اونو هم ببین" reads as a continuation; the server stores none of it.
   */
  const [history, setHistory] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);
  const [lastQuestion, setLastQuestion] = useState('');
  const [captured, setCaptured] = useState(false);
  const [capturing, setCapturing] = useState(false);
  /** The unfinished one-line request: the server asks one detail, we send the draft back. */
  const [activityDraft, setActivityDraft] = useState<ActivityDraft | null>(null);
  /** A5.4 — approve the plan to run at a chosen time (needs BACKGROUND_EXECUTION). */
  const [scheduleAt, setScheduleAt] = useState('');
  const [scheduleOutcome, setScheduleOutcome] = useState<string | null>(null);
  const [scheduling, setScheduling] = useState(false);
  /**
   * A3.2 — the previous turn's entity, kept in the browser so a pronoun ("این رو
   * تبدیل کن") resolves. The server stores no conversation text; this is a hint the
   * client sends, and it dies with the tab.
   */
  const [lastEntity, setLastEntity] = useState<{ type: 'task' | 'note' | 'event'; id: string; title: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  // AX-4 — the separate converse consent decides whether plan/react are offered
  // at all. Read when the panel first opens; the server enforces the same gate.
  const consent = useQuery({
    queryKey: ['agent-converse-consent'],
    queryFn: () => get<{ enabled: boolean }>('/agent/converse-consent'),
    enabled: open,
  });
  const converseOn = consent.data?.enabled === true;

  useEffect(() => {
    if (!converseOn && mode !== 'ask') setMode('ask');
  }, [converseOn, mode]);

  /**
   * Approving is the only action this panel offers, and it acts on a *proposal id*
   * — not on the sentence in the answer. The server decides whether it is still
   * PENDING and unexpired; the UI only reports the verdict.
   */
  const decide = async (id: string, action: 'approve' | 'reject') => {
    try {
      await post(`/agent/proposals/${id}/${action}`, {});
      setDecision({ id, outcome: action === 'approve' ? 'applied' : 'rejected' });
      if (action === 'approve') void queryClient.invalidateQueries();
    } catch (error) {
      const status = (error as { status?: number }).status;
      setDecision({ id, outcome: status === 409 ? 'expired' : 'failed' });
    }
  };

  useEffect(() => {
    if (open) {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
      return () => window.clearTimeout(timer);
    }
  }, [open]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const locale = () => (i18n.language === 'en' ? 'en' : 'fa');

  const ask = async (trimmed: string) => {
    const payload = {
      locale: locale(),
      ...(lastEntity ? { context: { last_entity: lastEntity } } : {}),
      ...(history.length ? { history: history.slice(-6) } : {}),
      // Both endpoints understand the draft and the offset now: one payload.
      utc_offset_minutes: -new Date().getTimezoneOffset(),
      ...(activityDraft ? { activity_draft: activityDraft } : {}),
    };
    // A4 — with the converse consent the turn goes to the unified endpoint; the
    // server degrades to the ask pipeline itself when no provider is usable.
    const result = converseOn
      ? await post<AskResponse>('/agent/converse', { message: trimmed, ...payload })
      : await post<AskResponse>('/agent/ask', { question: trimmed, ...payload });
    setActivityDraft(result.activity_draft ?? null);
    setAnswer(result);
    setLastQuestion(trimmed);
    setCaptured(false);
    setHistory((prev) =>
      [...prev, { role: 'user' as const, text: trimmed }, { role: 'assistant' as const, text: result.answer.slice(0, 380) }].slice(-6),
    );
    // Remember what this turn was about, so the next one can say "این".
    const first = result.citations[0];
    if (first) setLastEntity({ type: first.type, id: first.id, title: first.title });
  };

  /**
   * Converse — "put this in a note", only on the user's click. A companionship
   * turn is a reply, not a command; the note is PRIVATE and encrypted like any
   * journal, and the server does nothing until this call arrives.
   */
  const captureNote = async () => {
    if (!lastQuestion || capturing) return;
    setCapturing(true);
    try {
      await post('/agent/notes/capture', { message: lastQuestion, locale: locale() });
      setCaptured(true);
    } catch {
      setError(t('agent.noteCaptureFailed'));
    } finally {
      setCapturing(false);
    }
  };

  /**
   * One form, three doors: /agent/ask (A1), /agent/plans (AX-1) and /agent/react
   * (AX-5). Plan and react are offered only behind the converse consent the
   * server enforces; if consent flips off in another tab the 403 lands here as
   * the same generic error, and the mode chips disappear on the next refetch.
   */
  const run = async () => {
    const trimmed = question.trim();
    if (trimmed.length < 2 || pending) return;
    setPending(true);
    setError(null);
    setDecision(null);
    setAnswer(null);
    setPlan(null);
    setReact(null);
    setPlanDecision(null);
    setScheduleOutcome(null);
    try {
      if (mode === 'plan' && converseOn) {
        setPlan(await post<CreatePlanResult>('/agent/plans', { message: trimmed, locale: locale() }));
      } else if (mode === 'react' && converseOn) {
        setReact(await post<ReactResult>('/agent/react', { message: trimmed, locale: locale() }));
      } else {
        await ask(trimmed);
      }
    } catch {
      setError(t('agent.error'));
    } finally {
      setPending(false);
    }
  };

  /** AX-2/AX-3 — approve or reject a plan on screen; the server owns the claim. */
  const decidePlanFor = async (planId: string | null | undefined, action: 'approve' | 'reject') => {
    if (!planId) return;
    try {
      if (action === 'approve') {
        const result = await post<ApproveResult>(`/agent/plans/${planId}/approve`, {});
        setPlanDecision({ kind: 'approved', undoToken: result.undo_token ?? null });
        void queryClient.invalidateQueries();
      } else {
        await post(`/agent/plans/${planId}/reject`, {});
        setPlanDecision({ kind: 'rejected' });
      }
    } catch (e) {
      const details = (e as { details?: { status?: string } }).details;
      setPlanDecision({ kind: details?.status === 'EXPIRED' ? 'expired' : 'failed' });
    }
  };

  const undoplanFor = async (planId: string | null | undefined, undoToken: string | null | undefined) => {
    if (!planId || !undoToken) return;
    try {
      await post(`/agent/plans/${planId}/undo`, { undo_token: undoToken });
      setPlanDecision({ kind: 'undone' });
      void queryClient.invalidateQueries();
    } catch {
      setPlanDecision({ kind: 'failed' });
    }
  };

  /** A5.4 — approve the plan to run later; the click is the authorization, the clock the trigger. */
  const schedulePlan = async () => {
    if (!plan?.plan_id || !scheduleAt || scheduling) return;
    setScheduling(true);
    try {
      const when = new Date(scheduleAt);
      await post(`/agent/plans/${plan.plan_id}/schedule`, { scheduled_for: when.toISOString() });
      setScheduleOutcome(t('agent.scheduleOutcome'));
      void queryClient.invalidateQueries();
    } catch (e) {
      const code = (e as { code?: string }).code;
      setScheduleOutcome(code === 'ENTITLEMENT_REQUIRED' ? t('agent.scheduleNeedsCap') : t('agent.scheduleFailed'));
    } finally {
      setScheduling(false);
    }
  };

  const decidePlan = (action: 'approve' | 'reject') => decidePlanFor(plan?.plan_id, action);
  const undoPlan = () => undoplanFor(plan?.plan_id, planDecision?.kind === 'approved' ? planDecision.undoToken : null);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={t('agent.open')}
        className="fixed bottom-5 end-5 z-40 flex items-center gap-2 rounded-full bg-primary-600 px-4 py-3 text-sm font-semibold text-white shadow-lg hover:bg-primary-700"
        data-testid="agent-open"
      >
        <Sparkles size={18} aria-hidden />
        <span className="hidden sm:inline">{t('agent.open')}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t('agent.title')}
          className="fixed bottom-20 end-5 z-40 flex max-h-[70vh] w-[min(26rem,calc(100vw-2.5rem))] flex-col rounded-xl border border-ink-200 bg-white shadow-2xl"
          data-testid="agent-panel"
        >
          <header className="flex items-start justify-between gap-2 border-b border-ink-200 p-3">
            <div>
              <h2 className="text-sm font-bold text-ink-900">{t('agent.title')}</h2>
              <p className="text-xs text-ink-500">{t('agent.subtitle')}</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t('agent.close')}
              className="btn-ghost px-2 py-1"
            >
              <X size={16} aria-hidden />
            </button>
          </header>

          <div className="flex-1 space-y-3 overflow-y-auto p-3">
            {converseOn && (
              <div
                role="group"
                aria-label={t('agent.modeLabel')}
                className="flex items-center gap-1 rounded-lg bg-ink-50 p-1"
                data-testid="agent-modes"
              >
                {(['ask', 'plan', 'react'] as AgentMode[]).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={mode === value}
                    data-testid={`agent-mode-${value}`}
                    onClick={() => setMode(value)}
                    className={clsx(
                      'flex-1 rounded-md px-2 py-1 text-[11px] transition',
                      mode === value ? 'bg-white font-medium text-primary-700 shadow-sm' : 'text-ink-500 hover:text-ink-700',
                    )}
                  >
                    {t(`agent.modes.${value}`)}
                  </button>
                ))}
              </div>
            )}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void run();
              }}
              className="flex gap-2"
            >
              <input
                ref={inputRef}
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                placeholder={t('agent.placeholder')}
                aria-label={t('agent.placeholder')}
                className="input flex-1"
                data-testid="agent-question"
              />
              <button type="submit" className="btn-primary" disabled={pending || question.trim().length < 2}>
                {pending ? <Loader2 size={16} className="animate-spin" aria-hidden /> : t('agent.ask')}
              </button>
            </form>

            {!answer && !plan && !react && !error && (
              <div className="space-y-2">
                <p className="text-xs text-ink-500">{t('agent.empty')}</p>
                <p className="text-xs text-ink-500">{t('agent.hint')}</p>
                <p className="text-xs text-ink-500">{t('agent.readOnly')}</p>
              </div>
            )}

            {error && (
              <p role="alert" className="rounded-lg bg-red-50 p-2 text-xs text-red-700">
                {error}
              </p>
            )}

            {plan && (
              <div className="space-y-2" data-testid="agent-plan">
                <p className="whitespace-pre-line text-sm text-ink-900">{plan.answer}</p>
                {plan.plan_id && plan.plan?.steps?.length ? (
                  <div className="rounded-lg border border-primary-200 bg-primary-50 p-2" data-testid="agent-plan-card">
                    <h3 className="text-xs font-semibold text-primary-800">{t('agent.planTitle')}</h3>
                    <ol className="mt-1 space-y-1">
                      {plan.plan.steps.map((step, index) => (
                        <li key={`${step.tool}-${index}`} className="flex items-start justify-between gap-2 text-xs">
                          <span className="text-ink-800">
                            <span className="me-1 text-ink-500">{index + 1}.</span>
                            {step.why}
                          </span>
                          <span className="badge shrink-0 bg-white/70 text-ink-600">
                            {step.kind === 'write' ? t('agent.planStepWrite') : t('agent.planStepRead')}
                          </span>
                        </li>
                      ))}
                    </ol>
                    {!planDecision && (
                      <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="agent-plan-schedule-box">
                        <input
                          type="datetime-local"
                          className="input text-xs"
                          data-testid="agent-plan-schedule-at"
                          value={scheduleAt}
                          onChange={(event) => setScheduleAt(event.target.value)}
                        />
                        <button
                          type="button"
                          className="btn-ghost px-3 py-1 text-xs"
                          data-testid="agent-plan-schedule"
                          disabled={!scheduleAt || scheduling}
                          onClick={() => void schedulePlan()}
                        >
                          {t('agent.scheduleButton')}
                        </button>
                      </div>
                    )}
                    {scheduleOutcome && (
                      <p className="mt-1 text-xs text-ink-600" data-testid="agent-plan-schedule-outcome">
                        {scheduleOutcome}
                      </p>
                    )}
                    {planDecision ? (
                      <p className="mt-2 text-xs text-ink-600" data-testid="agent-plan-outcome">
                        {planDecision.kind === 'approved' && t('agent.planApplied')}
                        {planDecision.kind === 'rejected' && t('agent.planRejectedOutcome')}
                        {planDecision.kind === 'undone' && t('agent.planUndone')}
                        {planDecision.kind === 'expired' && t('agent.planExpired')}
                        {planDecision.kind === 'failed' && t('agent.planFailed')}
                      </p>
                    ) : (
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          className="btn-primary px-3 py-1 text-xs"
                          onClick={() => void decidePlan('approve')}
                          data-testid="agent-plan-approve"
                        >
                          {t('agent.planApprove')}
                        </button>
                        <button
                          type="button"
                          className="btn-ghost px-3 py-1 text-xs"
                          onClick={() => void decidePlan('reject')}
                          data-testid="agent-plan-reject"
                        >
                          {t('agent.reject')}
                        </button>
                      </div>
                    )}
                    {planDecision?.kind === 'approved' && planDecision.undoToken && (
                      <button
                        type="button"
                        className="btn-ghost mt-2 px-3 py-1 text-xs"
                        onClick={() => void undoPlan()}
                        data-testid="agent-plan-undo"
                      >
                        {t('agent.planUndo')}
                      </button>
                    )}
                  </div>
                ) : null}
              </div>
            )}

            {react && (
              <div className="space-y-2" data-testid="agent-react">
                <p className="whitespace-pre-line text-sm text-ink-900">{react.final_answer}</p>
                <p className="text-[11px] text-ink-500" data-testid="agent-react-meta">
                  {t('agent.reactMeta', { calls: react.tool_calls, iterations: react.iterations.length })}
                </p>
                {react.iterations.length > 0 && (
                  <ul className="space-y-0.5 text-xs text-ink-500" data-testid="agent-react-steps">
                    {react.iterations.map((item) => (
                      <li key={item.iteration} className="flex items-center justify-between gap-2">
                        <span dir="ltr" className="font-mono text-[11px]">
                          {item.step.tool ?? '—'}
                        </span>
                        <span className={item.error ? 'text-red-600' : 'text-ink-500'}>
                          {item.error ?? item.step.reason ?? ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {answer && (
              <div className="space-y-3" data-testid="agent-answer">
                <p className="whitespace-pre-line text-sm text-ink-900">{answer.answer}</p>

                {answer.proposals && answer.proposals.length > 1 && (
                  <div className="rounded-lg border border-primary-200 bg-primary-50 p-2" data-testid="agent-proposals">
                    <h3 className="text-xs font-semibold text-primary-800">{t('agent.proposalsTitle')}</h3>
                    <ul className="mt-1 space-y-0.5 text-xs text-ink-800">
                      {answer.proposals.map((proposal) => (
                        <li key={proposal.id}>{proposal.summary}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {answer.plan && (
                  <div className="rounded-lg border border-primary-200 bg-primary-50 p-2" data-testid="agent-converse-plan">
                    <h3 className="text-xs font-semibold text-primary-800">{t('agent.planTitle')}</h3>
                    <p className="mt-1 text-xs text-ink-800">
                      {t('agent.planMeta', { steps: answer.plan.steps, writes: answer.plan.writes })}
                    </p>
                    {planDecision ? (
                      <p className="mt-2 text-xs text-ink-600" data-testid="agent-converse-plan-outcome">
                        {planDecision.kind === 'approved' && t('agent.planApplied')}
                        {planDecision.kind === 'rejected' && t('agent.planRejectedOutcome')}
                        {planDecision.kind === 'undone' && t('agent.planUndone')}
                        {planDecision.kind === 'expired' && t('agent.planExpired')}
                        {planDecision.kind === 'failed' && t('agent.planFailed')}
                      </p>
                    ) : (
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          className="btn-primary px-3 py-1 text-xs"
                          data-testid="agent-converse-plan-approve"
                          onClick={() => void decidePlanFor(answer.plan?.id, 'approve')}
                        >
                          {t('agent.planApprove')}
                        </button>
                        <button
                          type="button"
                          className="btn-ghost px-3 py-1 text-xs"
                          data-testid="agent-converse-plan-reject"
                          onClick={() => void decidePlanFor(answer.plan?.id, 'reject')}
                        >
                          {t('agent.reject')}
                        </button>
                      </div>
                    )}
                    {planDecision?.kind === 'approved' && planDecision.undoToken && (
                      <button
                        type="button"
                        className="btn-ghost mt-2 px-3 py-1 text-xs"
                        data-testid="agent-converse-plan-undo"
                        onClick={() => void undoplanFor(answer.plan?.id, planDecision.undoToken)}
                      >
                        {t('agent.planUndo')}
                      </button>
                    )}
                  </div>
                )}

                {answer.turn?.companionship && (
                  <div className="flex items-center gap-2" data-testid="agent-capture-note">
                    {captured ? (
                      <span className="text-[11px] text-emerald-700" data-testid="agent-capture-done">
                        {t('agent.noteCaptured')}
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="btn-ghost px-3 py-1 text-xs"
                        data-testid="agent-capture-button"
                        disabled={capturing || !lastQuestion}
                        onClick={() => void captureNote()}
                      >
                        {t('agent.captureNote')}
                      </button>
                    )}
                  </div>
                )}

                {answer.citations.length > 0 && (
                  <div>
                    <h3 className="mb-1 text-xs font-semibold text-ink-600">{t('agent.citations')}</h3>
                    <ul className="flex flex-wrap gap-1">
                      {answer.citations.map((citation) => (
                        <li key={`${citation.type}-${citation.id}`}>
                          <Link
                            to={citationHref(citation)}
                            onClick={() => setLastEntity({ type: citation.type, id: citation.id, title: citation.title })}
                            className="badge bg-primary-50 text-primary-800 hover:bg-primary-100"
                          >
                            {citation.title}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {answer.sources?.length > 0 && (
                  <div data-testid="agent-sources">
                    <h3 className="mb-1 text-xs font-semibold text-ink-600">{t('agent.sources')}</h3>
                    <ul className="space-y-1">
                      {answer.sources.map((source) => (
                        <li key={source.id} className="text-xs text-ink-600">
                          <span className="font-medium text-ink-900">{source.title}</span>
                          {source.source_ref && <span className="ms-1">— {source.source_ref}</span>}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-[11px] text-ink-600">{t('agent.sourcesNote')}</p>
                  </div>
                )}

                {answer.proposal && (
                  <div className="rounded-lg border border-primary-200 bg-primary-50 p-2" data-testid="agent-proposal">
                    <h3 className="text-xs font-semibold text-primary-800">{t('agent.proposalTitle')}</h3>
                    <p className="mt-1 text-sm text-ink-900">{answer.proposal.summary}</p>
                    {decision?.id === answer.proposal.id ? (
                      <p className="mt-2 text-xs text-ink-600" data-testid="agent-proposal-outcome">
                        {decision.outcome === 'applied' && t('agent.applied')}
                        {decision.outcome === 'rejected' && t('agent.rejectedNote')}
                        {decision.outcome === 'expired' && t('agent.proposalExpired')}
                        {decision.outcome === 'failed' && t('agent.proposalFailed')}
                      </p>
                    ) : (
                      <>
                        <p className="mt-1 text-xs text-ink-600">{t('agent.proposalNote')}</p>
                        <div className="mt-2 flex gap-2">
                          <button
                            type="button"
                            className="btn-primary px-3 py-1 text-xs"
                            onClick={() => void decide(answer.proposal!.id, 'approve')}
                            data-testid="agent-approve"
                          >
                            {t('agent.approve')}
                          </button>
                          <button
                            type="button"
                            className="btn-ghost px-3 py-1 text-xs"
                            onClick={() => void decide(answer.proposal!.id, 'reject')}
                            data-testid="agent-reject"
                          >
                            {t('agent.reject')}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {answer.tool_calls.length > 0 && (
                  <div>
                    <h3 className="mb-1 text-xs font-semibold text-ink-600">{t('agent.readWhat')}</h3>
                    <ul className="space-y-0.5 text-xs text-ink-500" data-testid="agent-tool-calls">
                      {answer.tool_calls.map((call) => (
                        <li key={call.tool} className="flex items-center justify-between gap-2">
                          <span dir="ltr" className="font-mono text-[11px]">
                            {call.tool}
                          </span>
                          <span className={call.status === 'OK' ? 'text-ink-500' : 'text-red-600'}>
                            {call.status === 'OK' ? call.reason : `${t('agent.failedCall')} — ${call.error}`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <AgentRunHistory />
          </div>
        </div>
      )}
    </>
  );
}