import { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Brain,
  CalendarDays,
  CheckSquare,
  FileText,
  Home,
  LogOut,
  Settings,
  Sparkles,
  Tag,
  Ticket,
  Zap,
} from 'lucide-react';
import clsx from 'clsx';
import { useAuth } from '../store/auth';
import { signOut } from '../lib/api';
import WeatherBadge from './WeatherBadge';
import { QuickCapture } from './QuickCapture';
import { AgentAssistant } from './AgentAssistant';
import { NotificationBell } from './NotificationBell';
import { BrainDump } from './BrainDump';

const NAV = [
  { to: '/', labelKey: 'nav.today', icon: Home },
  { to: '/calendar', labelKey: 'nav.calendar', icon: CalendarDays },
  { to: '/tasks', labelKey: 'nav.tasks', icon: CheckSquare },
  { to: '/notes', labelKey: 'nav.notes', icon: FileText },
  { to: '/events', labelKey: 'nav.events', icon: Ticket },
  { to: '/labels', labelKey: 'nav.labels', icon: Tag },
  { to: '/settings', labelKey: 'nav.settings', icon: Settings },
];

export default function Layout() {
  const { t } = useTranslation();
  const { user, clear } = useAuth();
  const [captureOpen, setCaptureOpen] = useState(false);
  const [brainDumpOpen, setBrainDumpOpen] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCaptureOpen(true);
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'n' && !typing) {
        event.preventDefault();
        navigate('/tasks?new=1');
      }
    };
    window.addEventListener('keydown', onKey);
    // The onboarding card (v0.37) asks Layout to open Quick Capture; the modal
    // state lives here, so the card cannot call setCaptureOpen itself.
    const onOpenCapture = () => setCaptureOpen(true);
    window.addEventListener('yadavar:open-capture', onOpenCapture);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('yadavar:open-capture', onOpenCapture);
    };
  }, [navigate]);

  // Tell the server, then leave. `signOut` clears local state even if the request
  // fails, so the navigation cannot strand a signed-in shell.
  const logout = async () => {
    await signOut();
    navigate('/login');
  };

  const navItems = (
    <nav className="flex flex-1 flex-col gap-1" aria-label={t('nav.mainNav')}>
      {NAV.map(({ to, labelKey, icon: Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={to === '/'}
          onClick={() => setMobileNav(false)}
          className={({ isActive }) => clsx('nav-link', isActive && 'nav-link-active')}
        >
          <Icon size={18} />
          {t(labelKey)}
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-ink-50">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-l border-ink-200 bg-white p-4 md:flex">
        <div className="mb-6 flex items-center gap-2 px-2">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-primary-500 text-white">
            <Sparkles size={19} />
          </div>
          <div>
            <p className="text-sm font-bold leading-tight">{t('nav.appName')}</p>
            <p className="text-[11px] text-ink-400">{t('nav.appTagline')}</p>
          </div>
        </div>

        <button className="btn-primary mb-2 w-full" onClick={() => setCaptureOpen(true)} type="button">
          <Zap size={16} /> {t('nav.quickCapture')}
          <kbd className="kbd bg-white/20 text-white">Ctrl K</kbd>
        </button>
        <button className="btn-ghost mb-4 w-full justify-start px-3 text-xs" onClick={() => setBrainDumpOpen(true)} type="button">
          <Brain size={15} /> {t('nav.brainDump')}
        </button>

        {navItems}

        <div className="mt-4 rounded-xl bg-ink-50 p-3">
          <p className="truncate text-xs font-medium">{user?.display_name || user?.email}</p>
          <p className="mb-2 truncate text-[11px] text-ink-400">{user?.email}</p>
          <button className="btn-ghost w-full justify-start px-2 py-1 text-xs" onClick={logout} type="button">
            <LogOut size={14} /> {t('nav.logout')}
          </button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-ink-200 bg-white/90 px-4 py-2.5 backdrop-blur md:px-8">
          <WeatherBadge />
          <div className="flex items-center gap-2">
            <NotificationBell />
            <button
              className="btn-ghost px-2 py-1 md:hidden"
              onClick={() => setMobileNav((value) => !value)}
              aria-expanded={mobileNav}
              aria-label={t('nav.navMenu')}
              type="button"
            >
              <span className="text-lg">☰</span>
            </button>
            <span className="text-sm font-bold md:hidden">{t('nav.appName')}</span>
            <span className="hidden text-xs text-ink-400 md:block">
              {user?.display_name ? t('nav.greeting', { name: user.display_name }) : t('nav.greetingNoName')}
            </span>
          </div>
          <button className="btn-soft md:hidden" onClick={() => setCaptureOpen(true)} type="button">
            <Zap size={16} /> {t('nav.capture')}
          </button>
        </header>

        {mobileNav && (
          <div className="border-b border-ink-200 bg-white p-3 md:hidden">{navItems}</div>
        )}

        <main className="mx-auto max-w-6xl p-4 md:p-8">
          <Outlet />
        </main>
      </div>

      <AgentAssistant />
      <QuickCapture open={captureOpen} onClose={() => setCaptureOpen(false)} />
      <BrainDump open={brainDumpOpen} onClose={() => setBrainDumpOpen(false)} />
    </div>
  );
}