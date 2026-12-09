import { useTranslation } from 'react-i18next';
import { Check, Globe2 } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageProvider';
import { LANGS, type Lang } from '../i18n';
import { Field } from './ui';

const LABEL_KEY: Record<Lang, string> = {
  fa: 'settings.fa',
  en: 'settings.en',
  ar: 'settings.ar',
};

/** Language switcher for fa / en / ar. */
export default function LanguageSettings() {
  const { t } = useTranslation();
  const { lang, setLanguage } = useLanguage();

  return (
    <section className="card p-5">
      <h2 className="mb-3 flex items-center gap-2 section-title">
        <Globe2 size={16} aria-hidden />
        {t('settings.languageTitle')}
      </h2>
      <Field label={t('settings.language')} hint={t('settings.languageHint')}>
        <div className="flex flex-wrap gap-2">
          {LANGS.map((value) => {
            const active = value === lang;
            return (
              <button
                key={value}
                type="button"
                onClick={() => setLanguage(value)}
                aria-pressed={active}
                data-testid={`lang-${value}`}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                  active
                    ? 'border-primary-500 bg-primary-50 text-primary-700'
                    : 'border-ink-200 bg-white text-ink-600 hover:border-ink-300'
                }`}
              >
                {t(LABEL_KEY[value])}
                {active && <Check size={13} aria-hidden />}
              </button>
            );
          })}
        </div>
      </Field>
    </section>
  );
}
