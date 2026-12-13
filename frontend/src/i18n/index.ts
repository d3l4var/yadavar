import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import fa from './locales/fa';
import en from './locales/en';
import ar from './locales/ar';
import { p3Keys } from './locales/p3-keys';
import { agentKeys } from './locales/agent-keys';

export const LANGS = ['fa', 'en', 'ar'] as const;
export type Lang = (typeof LANGS)[number];

export const LANG_STORAGE_KEY = 'yadavar.lang';

export const LANG_DIR: Record<Lang, 'rtl' | 'ltr'> = {
  fa: 'rtl',
  en: 'ltr',
  ar: 'rtl',
};

/** Intl locale used for dates and numbers. */
export const INTL_LOCALE: Record<Lang, string> = {
  fa: 'fa-IR',
  en: 'en-US',
  ar: 'ar',
};

export function isLang(value: unknown): value is Lang {
  return typeof value === 'string' && (LANGS as readonly string[]).includes(value);
}

/** The active language, coerced to a supported value. */
export function currentLang(): Lang {
  return isLang(i18n.language) ? i18n.language : 'fa';
}

/** Intl locale for the active language. */
export function intlLocale(): string {
  return INTL_LOCALE[currentLang()];
}

function storedUserLanguage(): Lang | null {
  try {
    const raw = localStorage.getItem('yadavar-auth');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { state?: { user?: { locale?: unknown; preferences?: { language?: unknown } } } };
    const value = parsed?.state?.user?.preferences?.language;
    if (isLang(value)) return value;
    // An account always carries a locale; it is the honest fallback when the
    // preference was never written (older accounts).
    const locale = parsed?.state?.user?.locale;
    return isLang(locale) ? locale : null;
  } catch {
    return null;
  }
}

/**
 * Resolution order: localStorage (`yadavar.lang`) → user preference
 * (`preferences.language`, then the account's `locale`) →
 * navigator.language → 'fa'.
 */
export function detectLanguage(): Lang {
  try {
    const stored = localStorage.getItem(LANG_STORAGE_KEY);
    if (isLang(stored)) return stored;
  } catch {
    /* storage may be unavailable */
  }
  const userLang = storedUserLanguage();
  if (userLang) return userLang;
  const navigatorLang = (typeof navigator !== 'undefined' ? navigator.language : '').slice(0, 2).toLowerCase();
  if (isLang(navigatorLang)) return navigatorLang;
  return 'fa';
}

/** Reflect the language on <html> so RTL/LTR and screen readers follow it. */
export function applyDocumentLanguage(lang: Lang): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.documentElement.dir = LANG_DIR[lang];
}

void i18n.use(initReactI18next).init({
  resources: {
    // P3 keys are spread on top of the base locale objects so existing
    // keys are preserved and P3 namespaces (discovery, suggested,
    // integrations, auditLog, etc.) are added.
    fa: { translation: { ...fa, ...p3Keys.fa, ...agentKeys.fa } },
    en: { translation: { ...en, ...p3Keys.en, ...agentKeys.en } },
    ar: { translation: { ...ar, ...p3Keys.ar, ...agentKeys.ar } },
  },
  lng: detectLanguage(),
  fallbackLng: 'fa',
  supportedLngs: LANGS,
  interpolation: { escapeValue: false },
  returnNull: false,
});

applyDocumentLanguage(currentLang());

export default i18n;