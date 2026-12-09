import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import { errorMessage, post } from '../lib/api';
import { useAuth } from '../store/auth';
import type { TokenPair, User } from '../lib/types';

interface LoginResponse extends TokenPair {
  user: User;
}

export default function Login() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('demo@yadavar.app');
  const [password, setPassword] = useState('Demo12345!');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const { setSession } = useAuth();
  const navigate = useNavigate();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const result = await post<LoginResponse>('/auth/login', { email, password });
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

        <form onSubmit={submit} className="space-y-3" noValidate>
          <label className="block">
            <span className="label">{t('auth.email')}</span>
            <input
              className="input"
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              dir="ltr"
            />
          </label>
          <label className="block">
            <span className="label">{t('auth.password')}</span>
            <input
              className="input"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              dir="ltr"
            />
          </label>
          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700" role="alert">
              {error}
            </p>
          )}
          <button className="btn-primary w-full" disabled={loading} type="submit">
            {loading ? t('auth.loggingIn') : t('auth.login')}
          </button>
        </form>

        <p className="mt-4 rounded-xl bg-ink-50 p-3 text-[11px] leading-5 text-ink-500">
          {t('auth.demoAccount')} <span dir="ltr">demo@yadavar.app / Demo12345!</span>
        </p>
      </div>
    </div>
  );
}
