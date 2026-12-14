import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Sparkles, X, Loader2 } from 'lucide-react';
import { post } from '../lib/api';
import { AgentRunHistory } from './AgentRunHistory';
import { useQueryClient } from '@tanstack/react-query';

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

interface AskResponse {
  run_id: string;
  intent: string;
  answer: string;
  citations: Citation[];
  tool_calls: ToolCall[];
  /** KAP-5 — the KB entries a counsel answer was built from. Empty for the template. */
  sources: KnowledgeSource[];
  answer_engine: 'llm' | 'template' | null;
  deterministic: boolean;
  proposal: Proposal | null;
}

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
  /**
   * A3.2 — the previous turn's entity, kept in the browser so a pronoun ("این رو
   * تبدیل کن") resolves. The server stores no conversation text; this is a hint the
   * client sends, and it dies with the tab.
   */
  const [lastEntity, setLastEntity] = useState<{ type: 'task' | 'note' | 'event'; id: string; title: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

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

  const ask = async () => {
    const trimmed = question.trim();
    if (trimmed.length < 2 || pending) return;
    setPending(true);
    setError(null);
    try {
      const locale = i18n.language === 'en' ? 'en' : 'fa';
      const result = await post<AskResponse>('/agent/ask', {
        question: trimmed,
        locale,
        ...(lastEntity ? { context: { last_entity: lastEntity } } : {}),
      });
      setAnswer(result);
      // Remember what this turn was about, so the next one can say "این".
      const first = result.citations[0];
      if (first) setLastEntity({ type: first.type, id: first.id, title: first.title });
    } catch {
      setError(t('agent.error'));
    } finally {
      setPending(false);
    }
  };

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
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void ask();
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

            {!answer && !error && (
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

            {answer && (
              <div className="space-y-3" data-testid="agent-answer">
                <p className="whitespace-pre-line text-sm text-ink-900">{answer.answer}</p>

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