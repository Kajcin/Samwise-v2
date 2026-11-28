import IntlMessageFormat from 'intl-messageformat';
import { createI18n, type MessageCompiler, type MessageContext } from 'vue-i18n';
import cs from './i18n/cs.json';
import en from './i18n/en.json';

export const LANGS = ['en', 'cs'] as const;
export type Lang = (typeof LANGS)[number];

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

export function createSamwiseI18n(locale: Lang = 'en') {
  return createI18n({
    legacy: false,
    locale,
    fallbackLocale: 'en',
    messages: { en, cs },
    messageCompiler: icuCompiler,
  });
}

export const i18n = createSamwiseI18n();
