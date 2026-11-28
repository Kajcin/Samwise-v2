import { describe, expect, it } from 'vitest';
import { createSamwiseI18n } from './i18n';

describe('i18n', () => {
  it('formats ICU plurals in English', () => {
    const { t } = createSamwiseI18n('en').global;
    expect(t('nav.garden')).toBe('Garden');
    expect(t('rules.everyDays', { days: 1 })).toBe('every day');
    expect(t('rules.everyDays', { days: 3 })).toBe('every 3 days');
  });

  it('uses the Czech plural categories (one, few, other)', () => {
    const { t } = createSamwiseI18n('cs').global;
    expect(t('rules.everyDays', { days: 1 })).toBe('každý den');
    expect(t('rules.everyDays', { days: 3 })).toBe('každé 3 dny');
    expect(t('rules.everyDays', { days: 5 })).toBe('každých 5 dní');
  });
});
