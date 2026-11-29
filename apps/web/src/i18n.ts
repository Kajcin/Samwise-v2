import IntlMessageFormat from 'intl-messageformat';
import { createI18n, type MessageCompiler, type MessageContext } from 'vue-i18n';
import cs from './i18n/cs.json';
import en from './i18n/en.json';

/** The app's languages; English is the default. Stored per user (GET/PUT /api/preferences). */
export const LANGS = ['en', 'cs'] as const;
export type Lang = (typeof LANGS)[number];

/** How each language calls itself, for the language picker. */
export const LANG_NAMES: Record<Lang, string> = { en: 'English', cs: 'Čeština' };

export const TRANSLATIONS: Record<Lang, object> = { en, cs };

export type Params = Record<string, unknown>;

/** A text to show, translated when it's displayed (so it follows a language switch). */
export interface Message {
  key: string;
  params?: Params;
}

export function msg(key: string, params?: Params): Message {
  return params ? { key, params } : { key };
}

function isMessage(value: unknown): value is Message {
  return typeof value === 'object' && value !== null && typeof (value as Message).key === 'string';
}

/**
 * The translations use ICU MessageFormat (`{days, plural, one {…} other {…}}`), as they did
 * with Transloco, so the JSON files carry over unchanged. vue-i18n's own syntax differs, so
 * messages are compiled with intl-messageformat instead.
 */
const icuCompiler: MessageCompiler = (message, { locale, key, onError }) => {
  if (typeof message !== 'string') {
    onError?.(new Error(`Message "${key}" is not a string`) as never);
    return () => key;
  }
  const formatter = new IntlMessageFormat(message, locale);
  return (ctx: MessageContext) => formatter.format(ctx.values as Record<string, unknown>) as string;
};

/**
 * A key in neither language is a bug: in development and tests it throws, so it can't go
 * unnoticed; in production the key is shown. (A Czech gap falls back to English first;
 * i18n.test.ts checks the files match.)
 */
function missing(locale: string, key: string): string {
  if (locale === 'en' && import.meta.env.DEV) throw new Error(`Missing translation: ${key}`);
  return key;
}

export function createSamwiseI18n(locale: Lang = 'en') {
  return createI18n({
    legacy: false,
    locale,
    fallbackLocale: 'en',
    messages: { en, cs },
    messageCompiler: icuCompiler,
    missing,
    missingWarn: false,
    fallbackWarn: false,
  });
}

export const i18n = createSamwiseI18n();

/** The current language (reactive: templates and computeds reading it follow a switch). */
export function currentLang(): Lang {
  return i18n.global.locale.value as Lang;
}

/** Switches the language and marks the page with it. */
export function useLang(lang: Lang): void {
  i18n.global.locale.value = lang;
  document.documentElement.lang = lang;
}

/** Translates; a parameter may itself be a Message, translated first ("early {month}" → "early May"). */
export function t(key: string, params?: Params): string {
  if (!params) return i18n.global.t(key);
  const resolved: Params = {};
  for (const [name, value] of Object.entries(params)) {
    resolved[name] = isMessage(value) ? t(value.key, value.params) : value;
  }
  return i18n.global.t(key, resolved as Record<string, unknown>);
}

/**
 * Translates a Message, or several as one text (sentences joined by a space); null stays
 * null (for optional messages in templates).
 */
export function text(message: Message | readonly Message[] | null | undefined): string | null {
  if (!message) return null;
  const messages: readonly Message[] = Array.isArray(message) ? message : [message as Message];
  return messages.map((m) => t(m.key, m.params)).join(' ');
}

/**
 * The language the browser prefers among ours: the first of its preferred languages that
 * is Czech or English; English if it lists neither.
 */
export function browserLanguage(
  languages: readonly string[] = navigator.languages ?? [navigator.language],
): Lang {
  for (const language of languages) {
    const code = language.toLowerCase().split('-')[0];
    if (code === 'cs' || code === 'en') return code;
  }
  return 'en';
}
