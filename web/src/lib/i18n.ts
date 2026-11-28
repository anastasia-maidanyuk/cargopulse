import dayjs from 'dayjs';
import 'dayjs/locale/en-gb';
import 'dayjs/locale/uk';
import { en } from './messages/en';

/**
 * Interface languages. Ukrainian is the source language: the Ukrainian text itself is the key
 * (as in gettext), the English dictionary maps it to the translation. A missing translation falls
 * back to Ukrainian, and `npm run i18n:check` lists such texts.
 */
export type Locale = 'uk' | 'en';

/** label: the language's own name; other: its name in the other language, shown as a hint */
export const LOCALES: { value: Locale; label: string; other: string; short: string }[] = [
  { value: 'uk', label: 'Українська', other: 'Ukrainian', short: 'UA' },
  { value: 'en', label: 'English', other: 'Англійська', short: 'EN' },
];

const STORAGE_KEY = 'cp-locale';
const DICTIONARIES: Record<Locale, Record<string, string> | null> = { uk: null, en };
// Settings of dates and numbers for each language; dates stay day-first in both
const FORMATS: Record<Locale, { intl: string; dayjs: string; mantine: string }> = {
  uk: { intl: 'uk-UA', dayjs: 'uk', mantine: 'uk' },
  en: { intl: 'en-GB', dayjs: 'en-gb', mantine: 'en-gb' },
};

let current: Locale = 'uk';

export const getLocale = () => current;
export const localeFormats = () => FORMATS[current];

/**
 * Translates a Ukrainian text into the current language and fills {placeholders} in.
 * A context after "|" separates texts that are equal in Ukrainian but differ in English
 * ('Транспорт' — the section, 'Транспорт|одиниця' — one vehicle); it is never shown.
 */
export function t(text: string, params?: Record<string, string | number>) {
  const dictionary = DICTIONARIES[current];
  let result = dictionary?.[text] ?? text.split('|')[0];
  if (params) {
    for (const [key, value] of Object.entries(params)) result = result.split(`{${key}}`).join(String(value));
  }
  return result;
}

/** Applies the language to the global helpers (t, dayjs, number formats, <html lang>). */
export function applyLocale(locale: Locale) {
  current = locale;
  dayjs.locale(FORMATS[locale].dayjs);
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
}

/** Saved choice, otherwise the browser language (Ukrainian unless the browser prefers English). */
export function initialLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'uk' || saved === 'en') return saved;
  } catch {
    // Storage may be unavailable (private mode); the default is used then
  }
  if (typeof navigator !== 'undefined' && /^en\b/i.test(navigator.language)) return 'en';
  return 'uk';
}

export function saveLocale(locale: Locale) {
  try {
    localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // Not critical: the language just won't be remembered
  }
}

// A tiny store, so React components can subscribe to language changes (useSyncExternalStore)
const listeners = new Set<() => void>();

export function subscribeLocale(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setLocale(locale: Locale) {
  if (locale === current) return;
  applyLocale(locale);
  saveLocale(locale);
  for (const l of listeners) l();
}

/** Called after hydration: the server always renders Ukrainian, the saved choice is applied in the browser. */
export function restoreSavedLocale() {
  const saved = initialLocale();
  if (saved === current) return;
  applyLocale(saved);
  for (const l of listeners) l();
}
