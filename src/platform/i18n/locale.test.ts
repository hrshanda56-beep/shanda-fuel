import { describe, expect, it } from 'vitest';

import { navigationSections } from '../../design-system/navigation';
import { parseLocale, translate } from './locale';
import { zh } from './zh';

describe('translate', () => {
  it('keeps English, and falls back to it for text with no translation', () => {
    expect(translate('en', 'Settings')).toBe('Settings');
    expect(translate('zh', 'Settings')).toBe('设置');
    expect(translate('zh', 'Harare Depot')).toBe('Harare Depot');
    expect(translate('zh', 'constructor')).toBe('constructor');
  });

  it('fills placeholders after the lookup', () => {
    expect(translate('zh', 'Account: {name}', { name: 'Rudo' })).toBe('账户：Rudo');
  });

  it('treats an unknown cookie value as English', () => {
    expect(parseLocale('fr')).toBe('en');
    expect(parseLocale(undefined)).toBe('en');
    expect(parseLocale('zh')).toBe('zh');
  });

  it('has Chinese for every navigation label', () => {
    const labels = navigationSections.flatMap((section) => [
      section.label,
      ...section.items.flatMap((item) => [item.label, item.searchLabel]),
    ]);
    expect(labels.filter((label) => !Object.hasOwn(zh, label))).toEqual([]);
  });

  it('keeps the same placeholders in both languages', () => {
    const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();
    expect(Object.entries(zh).filter(([en, cn]) => slots(en) !== slots(cn))).toEqual([]);
  });
});
