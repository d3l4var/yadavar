import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

/* ------------------------------------------------------------------ */
/* Modal — accessible dialog with focus trap and focus restoration.    */
/* ------------------------------------------------------------------ */

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  wide?: boolean;
  footer?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const timer = window.setTimeout(() => {
      const panel = panelRef.current;
      if (!panel) return;
      // Never steal focus from a field the user already moved into: under load
      // this timer fired between two fills and typed the location into the
      // title input.
      if (panel.contains(document.activeElement)) return;
      const preferred = panel.querySelector<HTMLElement>('[data-autofocus]');
      const first = panel.querySelector<HTMLElement>(FOCUSABLE);
      (preferred ?? first ?? panel).focus();
    }, 30);
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = previousOverflow;
      restoreRef.current?.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const panel = panelRef.current;
      if (!panel) return;
      const nodes = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (node) => node.offsetParent !== null,
      );
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-900/40 p-4 pt-[8vh] backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title ?? t('a11y.dialog')}
        tabIndex={-1}
        className={clsx('card w-full p-5 outline-none', wide ? 'max-w-3xl' : 'max-w-lg')}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-ink-800">{title}</h2>
          <button className="btn-ghost p-1" onClick={onClose} aria-label={t('a11y.closeModal')} type="button">
            <X size={18} />
          </button>
        </div>
        {children}
        {footer && <div className="mt-4 flex justify-end gap-2 border-t border-ink-100 pt-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Drawer — detail panel used for tasks and notes.                     */
/* ------------------------------------------------------------------ */

export function Drawer({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const timer = window.setTimeout(() => {
      const panel = panelRef.current;
      if (!panel || panel.contains(document.activeElement)) return;
      panel.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    }, 30);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown);
      restoreRef.current?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-40 bg-ink-900/30" onMouseDown={onClose}>
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(event) => event.stopPropagation()}
        className="absolute inset-y-0 left-0 flex w-full max-w-[460px] flex-col overflow-y-auto bg-white p-5 shadow-panel"
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <h2 className="min-w-0 truncate text-base font-semibold">{title}</h2>
          <button className="btn-ghost p-1" onClick={onClose} aria-label={t('a11y.closeDrawer')} type="button">
            <X size={18} />
          </button>
        </div>
        {children}
      </aside>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Small presentational primitives.                                   */
/* ------------------------------------------------------------------ */

export function Badge({
  children,
  tone = 'ink',
}: {
  children: React.ReactNode;
  tone?: 'ink' | 'brand' | 'green' | 'amber' | 'red' | 'violet';
}) {
  const tones: Record<string, string> = {
    ink: 'bg-ink-100 text-ink-600',
    brand: 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-600',
    green: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
    amber: 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
    red: 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300',
    violet: 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
  };
  return <span className={clsx('chip', tones[tone])}>{children}</span>;
}

export function Spinner({ className }: { className?: string }) {
  return (
    <div className={clsx('h-5 w-5 animate-spin rounded-full border-2 border-ink-200 border-t-primary-500', className)} />
  );
}

export function LoadingBlock({ label }: { label?: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2 rounded-2xl border border-ink-100 bg-white p-4 text-sm text-ink-500" role="status">
      <Spinner />
      {label ?? t('common.loading')}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-red-100 bg-red-50/60 p-5 text-center" role="alert">
      <AlertCircle size={20} className="text-red-500" />
      <p className="text-sm text-red-700">{message}</p>
      {onRetry && (
        <button className="btn-ghost mt-1 text-xs" onClick={onRetry} type="button">
          {t('common.retry')}
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: React.ReactNode;
}) {
  return (
    <div
      className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-ink-200 bg-white/60 p-8 text-center"
      data-testid="empty-state"
    >
      <p className="text-sm font-medium text-ink-700">{title}</p>
      {hint && <p className="max-w-sm text-xs leading-6 text-ink-400">{hint}</p>}
      {action}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold text-ink-800">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-500">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] leading-5 text-ink-400">{hint}</span>}
    </label>
  );
}

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

type ToastTone = 'success' | 'info' | 'error';

interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastContextValue {
  notify: (message: string, tone?: ToastTone, action?: { label: string; onClick: () => void }) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  const [items, setItems] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  const remove = useCallback((id: number) => {
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback<ToastContextValue['notify']>(
    (message, tone = 'success', action) => {
      const id = ++counter.current;
      setItems((current) => [...current, { id, tone, message, actionLabel: action?.label, onAction: action?.onClick }]);
      window.setTimeout(() => remove(id), tone === 'error' ? 5000 : 3500);
    },
    [remove],
  );

  const value = useMemo(() => ({ notify }), [notify]);

  const icons: Record<ToastTone, React.ReactNode> = {
    success: <CheckCircle2 size={17} className="text-emerald-500" />,
    info: <Info size={17} className="text-primary-500" />,
    error: <AlertCircle size={17} className="text-red-500" />,
  };

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-4 left-1/2 z-[60] flex w-[calc(100vw-1.5rem)] max-w-sm -translate-x-1/2 flex-col gap-2" aria-live="polite">
        {items.map((item) => (
          <div
            key={item.id}
            className={clsx(
              'pointer-events-auto flex items-center gap-2 rounded-xl border bg-white px-3 py-2.5 text-sm shadow-panel',
              item.tone === 'error' ? 'border-red-100' : item.tone === 'info' ? 'border-primary-100' : 'border-emerald-100',
            )}
          >
            {icons[item.tone]}
            <span className="flex-1 leading-6 text-ink-700">{item.message}</span>
            {item.actionLabel && (
              <button
                className="text-xs font-medium text-primary-700 hover:underline"
                onClick={() => {
                  item.onAction?.();
                  remove(item.id);
                }}
                type="button"
              >
                {item.actionLabel}
              </button>
            )}
            <button className="text-ink-300 hover:text-ink-500" onClick={() => remove(item.id)} aria-label={t('a11y.closeToast')} type="button">
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider');
  return context;
}
