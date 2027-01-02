import { beforeAll, describe, expect, it } from 'vitest';

import { addChinese, translate } from './locale';
import { createMatcher } from './match';
import screens from './zh-screens.json';

describe('screen text', () => {
  beforeAll(() => addChinese(screens));

  it('translates a whole phrase and a sentence with a value in it', () => {
    expect(translate('zh', 'Add a pump')).toBe('添加加油机');
    expect(translate('zh', 'Delete the tank')).toBe('删除油罐');
  });

  it('uses no slot that the English does not have', () => {
    const bad = Object.entries(screens).filter(([english, chinese]) => {
      const count = english.match(/\{\}/g)?.length ?? 0;
      return [...chinese.matchAll(/\{(\d+)\}/g)].some((slot) => Number(slot[1]) >= count);
    });
    expect(bad).toEqual([]);
  });
});

describe('createMatcher', () => {
  const match = createMatcher({
    'Open shift': '开班',
    '{} of {} ready': '{1} 项中 {0} 项就绪',
    Diesel: '柴油',
    'Delete {}?': '删除{}？',
  });

  it('keeps the spacing around a phrase', () => {
    expect(match(' Open shift ')).toBe(' 开班 ');
  });

  it('moves values into the Chinese order and translates the ones it knows', () => {
    expect(match('3 of 5 ready')).toBe('5 项中 3 项就绪');
    expect(match('Delete Diesel?')).toBe('删除柴油？');
  });

  it('translates joined phrases and dates, and leaves other text alone', () => {
    expect(match('Diesel · Open shift')).toBe('柴油 · 开班');
    expect(match('5 Jan 2026')).toBe('2026年1月5日');
    expect(match('Harare Depot')).toBe('Harare Depot');
  });

  it('prefers the pattern with more fixed text when two are equally weighted', () => {
    const tied = createMatcher({ 'Filters{}': '筛选{}', 'Filters: {}': '筛选：{}', Sales: '销售' });
    expect(tied('Filters: Sales')).toBe('筛选：销售');
  });
});
