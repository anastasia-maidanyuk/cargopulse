'use client';

import { DatesProvider } from '@mantine/dates';
import { createContext, type ReactNode, useContext, useEffect, useSyncExternalStore } from 'react';
import { getLocale, type Locale, localeFormats, restoreSavedLocale, setLocale, subscribeLocale } from '@/lib/i18n';

const LocaleContext = createContext<{ locale: Locale; setLocale: (locale: Locale) => void } | null>(null);

/**
 * Keeps the interface language. Texts are translated by the global t(), so on a change the subtree is
 * re-mounted (key) and every component renders again in the new language; data caches above stay.
 */
export function I18nProvider({ children }: { children: ReactNode }) {
  // The server and hydration always see Ukrainian; the saved language is restored right after mounting
  const locale = useSyncExternalStore(subscribeLocale, getLocale, () => 'uk' as Locale);

  useEffect(() => {
    restoreSavedLocale();
  }, []);

  return (
    <LocaleContext.Provider value={{ locale, setLocale }}>
      <DatesProvider key={locale} settings={{ locale: localeFormats().mantine, firstDayOfWeek: 1 }}>
        {children}
      </DatesProvider>
    </LocaleContext.Provider>
  );
}

export function useLocale() {
  const ctx = useContext(LocaleContext);
  if (!ctx) throw new Error('useLocale must be used inside I18nProvider');
  return ctx;
}
