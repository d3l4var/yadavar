import { createContext, useCallback, useContext, useEffect, useMemo } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import i18n, {
  LANG_STORAGE_KEY,
  applyDocumentLanguage,
  currentLang,
  isLang,
  type Lang,
} from './index';
import { useAuth } from '../store/auth';
import { patch } from '../lib/api';

interface LanguageState {
  lang: Lang;
  setLanguage: (lang: Lang) => void;
}

const LanguageContext = createContext<LanguageState | null>(null);

/**
 * Keeps i18next, <html lang/dir>, localStorage and the user's server
 * preference (`preferences.language`) in sync.
 */
export function LanguageProvider({ children }: { children: ReactNode }) {
  const { i18n: instance } = useTranslation();
  const user = useAuth((state) => state.user);
  const lang = currentLang();

  // Apply lang/dir whenever the active language changes.
  useEffect(() => {
    applyDocumentLanguage(lang);
  }, [lang]);

  // Honour the account preference when the visitor has not chosen explicitly.
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(LANG_STORAGE_KEY);
    } catch {
      /* ignore */
    }
    if (stored) return;
    const preference = user?.preferences?.language;
    if (isLang(preference) && preference !== instance.language) {
      void instance.changeLanguage(preference);
    }
  }, [user?.preferences, instance]);

  const setLanguage = useCallback(
    (next: Lang) => {
      try {
        localStorage.setItem(LANG_STORAGE_KEY, next);
      } catch {
        /* storage may be unavailable (private mode) */
      }
      void instance.changeLanguage(next);
      applyDocumentLanguage(next);

      // Best-effort server persistence; merge so theme preferences survive.
      const preferences = (useAuth.getState().user?.preferences ?? {}) as Record<string, unknown>;
      void patch('/users/me', { preferences: { ...preferences, language: next }, locale: next }).catch(
        () => undefined,
      );
    },
    [instance],
  );

  const value = useMemo<LanguageState>(() => ({ lang, setLanguage }), [lang, setLanguage]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageState {
  const context = useContext(LanguageContext);
  if (!context) throw new Error('useLanguage must be used inside <LanguageProvider>');
  return context;
}

export { i18n };
