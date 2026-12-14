import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import clsx from 'clsx';
import { errorMessage, post } from '../lib/api';
import { useAuth } from '../store/auth';
import type { TokenPair, User } from '../lib/types';

interface LoginResponse extends TokenPair {
  user: User;
}

/**
 * Sign in, or sign up.
 *
 * The API has had `POST /auth/register` from the beginning and the product had no way
 * to reach it: a new user could not create an account, only borrow the demo one. That
 * is the kind of gap a route audit finds and a feature test never does.
 *
 * The two forms share one card because they share one decision: who you are. The
 * register form asks for the timezone the browser already knows, because every date in
 * this product is rendered in it — asking later would mean the first day looks wrong.
 */
export default function Login() {
  const { t, i18n } = useTranslation();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('demo@yadavar.app');
  const [password, setPassword] = useState('Demo12345!');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const { setSession } = useAuth();
  const navigate = useNavigate();

  const registering = mode === 'register';

  const switchMode = () => {
    setMode(registering ? 'login' : 'register');
    setError(null);
    // The demo credentials belong to the login form; carrying them into a sign-up would
    // create an account with a password the user never chose.
    if (!registering) {
      setEmail('');
      setPassword('');
    } else {
      setEmail('demo@yadavar.app');
      setPassword('Demo12345!');
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const result = registering
        ? await post<LoginResponse>('/auth/register', {
            email,
            password,
            ...(displayName.trim() ? { display_name: displayName.trim() } : {}),
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Tehran',
            locale: i18n.language,
          })
        : await post<LoginResponse>('/auth/login', { email, password });
      setSession(result.access_token, result.refresh_token, result.user);
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid min-h-screen place-items-center bg-gradient-to-b from-primary-50 to-ink-50 p-4">
      <div className="card w-full max-w-md p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-primary-500 text-white">
            <Sparkles size={22} />
          </div>
          <div>
            <h1 className="text-lg font-bold">{t('nav.appName')}</h1>
            <p className="text-xs text-ink-500">{t('auth.subtitle')}</p>
          </div>
        </div>

        <div className="mb-4 flex rounded-xl bg-ink-50 p-1" role="tablist">
          {(['login', 'register'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              data-testid={`auth-tab-${value}`}
              onClick={() => mode !== value && switchMode()}
              className={clsx(
                'flex-1 rounded-lg px-3 py-1.5 text-xs transition',
                mode === value ? 'bg-white font-semibold text-ink-800 shadow-sm' : 'text-ink-500',
              )}
            >
              {value === 'login' ? t('auth.loginTab') : t('auth.registerTab')}
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="space-y-3" noValidate>
          {registering && (
            <label className="block">
              <span className="label">{t('auth.displayName')}</span>
              <input
                className="input"
                type="text"
                autoComplete="name"
                maxLength={100}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                data-testid="auth-display-name"
              />
            </label>
          )}
          <label className="block">
            <span className="label">{t('auth.email')}</span>
            <input
              className="input"
              type="email"
              required
              autoComplete={registering ? 'email' : 'username'}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              dir="ltr"
              data-testid="auth-email"
            />
          </label>
          <label className="block">
            <span className="label">{t('auth.password')}</span>
            <input
              className="input"
              type="password"
              required
              minLength={registering ? 8 : undefined}
              autoComplete={registering ? 'new-password' : 'current-password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              dir="ltr"
              data-testid="auth-password"
            />
            {registering && <span className="mt-1 block text-[10px] text-ink-400">{t('auth.passwordHint')}</span>}
          </label>
          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700" role="alert" data-testid="auth-error">
              {error}
            </p>
          )}
          <button className="btn-primary w-full" disabled={loading} type="submit" data-testid="auth-submit">
            {loading
              ? registering
                ? t('auth.registering')
                : t('auth.loggingIn')
              : registering
                ? t('auth.register')
                : t('auth.login')}
          </button>
        </form>

        {!registering && (
          <p className="mt-4 rounded-xl bg-ink-50 p-3 text-[11px] leading-5 text-ink-500">
            {t('auth.demoAccount')} <span dir="ltr">demo@yadavar.app / Demo12345!</span>
          </p>
        )}
      </div>
    </div>
  );
}
