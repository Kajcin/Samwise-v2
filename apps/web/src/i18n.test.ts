// Port of the Angular app's core/i18n/i18n.spec.ts.
import { parse, TYPE, type MessageFormatElement } from '@formatjs/icu-messageformat-parser';
import IntlMessageFormat from 'intl-messageformat';
import { afterEach, describe, expect, it } from 'vitest';
import { browserLanguage, currentLang, LANGS, t, text, TRANSLATIONS, useLang } from './i18n';

type Tree = { [key: string]: string | Tree };

/** Every text in a translation file, by its dotted key. */
function leaves(tree: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out.set(path, value);
    else for (const [k, v] of leaves(value, path)) out.set(k, v);
  }
  return out;
}

/** The arguments a message uses ({name}, {count, plural, …}), from the ICU parser. */
function placeholders(message: string): string[] {
  const args = new Set<string>();
  const visit = (elements: MessageFormatElement[]) => {
    for (const el of elements) {
      if (el.type === TYPE.literal || el.type === TYPE.pound) continue;
      if (el.type === TYPE.tag) {
        visit(el.children);
        continue;
      }
      args.add(el.value);
      if ('options' in el) for (const option of Object.values(el.options)) visit(option.value);
    }
  };
  visit(parse(message));
  return [...args].sort();
}

const en = leaves(TRANSLATIONS.en as Tree);
const cs = leaves(TRANSLATIONS.cs as Tree);

describe('translation files', () => {
  it('have the same keys in English and Czech', () => {
    expect(
      [...cs.keys()].filter((k) => !en.has(k)),
      'only in cs.json',
    ).toEqual([]);
    expect(
      [...en.keys()].filter((k) => !cs.has(k)),
      'only in en.json',
    ).toEqual([]);
  });

  it('use the same placeholders in both languages', () => {
    for (const [key, message] of en) {
      expect(placeholders(cs.get(key) ?? ''), key).toEqual(placeholders(message));
    }
  });

  it('are valid ICU messages', () => {
    for (const lang of LANGS) {
      for (const [key, message] of lang === 'en' ? en : cs) {
        expect(() => new IntlMessageFormat(message, lang), `${lang}: ${key}`).not.toThrow();
      }
    }
  });

  it('give every Czech plural its "few" form (2-4)', () => {
    for (const [key, message] of cs) {
      if (/plural,/.test(message) && /\bone\s*\{/.test(message) && !/\bfew\s*\{/.test(message)) {
        // Allowed only where the "few" form is the same as "other" (e.g. "z # políček").
        expect(['dashboard.nothingToDo', 'dashboard.cellsPlanted'], key).toContain(key);
      }
    }
  });
});

describe('translating', () => {
  afterEach(() => useLang('en'));

  it('speaks English until told otherwise', () => {
    expect(currentLang()).toBe('en');
    expect(t('nav.settings')).toBe('Settings');
  });

  it('uses Czech plural forms', () => {
    useLang('cs');
    const days = (n: number) => t('rules.daysAfterPlanting', { days: n });

    // Czech: 1 → "one", 2-4 → "few", everything else (also 21, 22) → "other".
    expect([days(1), days(3), days(5), days(21), days(22)]).toEqual([
      '1 den po výsadbě',
      '3 dny po výsadbě',
      '5 dní po výsadbě',
      '21 dní po výsadbě',
      '22 dní po výsadbě',
    ]);
    expect(t('settings.calendar.pending', { count: 3 })).toBe(
      '3 změny jsou ještě na cestě do Kalendáře Google.',
    );
    expect(t('settings.calendar.pending', { count: 5 })).toContain('5 změn je');
  });

  it('switches back, and marks the page language', () => {
    useLang('cs');
    expect(document.documentElement.lang).toBe('cs');
    useLang('en');

    expect(t('rules.everyDays', { days: 1 })).toBe('every day');
    expect(t('rules.everyDays', { days: 3 })).toBe('every 3 days');
    expect(document.documentElement.lang).toBe('en');
  });

  it('translates a message given as a parameter first', () => {
    const early = { key: 'rules.yearlyEarly', params: { month: { key: 'dates.monthOf.5' } } };
    expect(text(early)).toBe('every year in early May');
    useLang('cs');
    expect(text(early)).toBe('každý rok začátkem května');
  });

  it('joins several messages into one text', () => {
    expect(text([{ key: 'nav.tasks' }, { key: 'nav.garden' }])).toBe('Tasks Garden');
    expect(text(null)).toBeNull();
  });

  it('refuses keys that exist in neither language (a typo in the code)', () => {
    expect(() => t('nav.nope')).toThrow(/Missing translation: nav.nope/);
    useLang('cs');
    expect(() => t('nav.nope')).toThrow(/Missing translation: nav.nope/);
  });
});

describe('browserLanguage', () => {
  it('picks Czech or English by the browser’s first preference among them', () => {
    expect(browserLanguage(['cs-CZ', 'en-US'])).toBe('cs');
    expect(browserLanguage(['en-GB', 'cs'])).toBe('en');
    expect(browserLanguage(['de-DE', 'cs'])).toBe('cs');
    expect(browserLanguage(['CS'])).toBe('cs');
  });

  it('falls back to English', () => {
    expect(browserLanguage(['de-DE', 'fr'])).toBe('en');
    expect(browserLanguage([])).toBe('en');
  });
});
