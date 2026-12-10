import { describe, expect, it } from 'vitest';
import {
  addressChoosesRange,
  recallRange,
  rememberRange,
  rememberedRangeKey,
  worthApplying,
} from './remembered-range';

function store(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => void (data[key] = value),
  };
}

describe('remembered report range', () => {
  it('gives back what was chosen, per organisation', () => {
    const s = store();
    rememberRange(s, 'tenant-a', { period: 'custom', from: '2026-01-01', to: '2026-01-31' });
    expect(recallRange(s, 'tenant-a')).toEqual({
      period: 'custom',
      from: '2026-01-01',
      to: '2026-01-31',
    });
    expect(recallRange(s, 'tenant-b')).toBeNull();
  });

  it('ignores damaged or unsafe stored values', () => {
    expect(recallRange(store({ [rememberedRangeKey('t')]: 'not json' }), 't')).toBeNull();
    expect(
      recallRange(store({ [rememberedRangeKey('t')]: JSON.stringify({ period: 'forever' }) }), 't'),
    ).toBeNull();
    expect(
      recallRange(
        store({
          [rememberedRangeKey('t')]: JSON.stringify({ period: 'custom', from: 'x', to: 'y' }),
        }),
        't',
      ),
    ).toBeNull();
  });

  it('never overrides an address that already names the dates', () => {
    expect(addressChoosesRange(new URLSearchParams('period=3m'))).toBe(true);
    expect(addressChoosesRange(new URLSearchParams('from=2026-01-01'))).toBe(true);
    expect(addressChoosesRange(new URLSearchParams('tenantId=x'))).toBe(false);
  });

  it('applies a remembered range only when it differs from the default', () => {
    expect(worthApplying({ period: 'this-month', from: '', to: '' })).toBe(false);
    expect(worthApplying({ period: '3m', from: '', to: '' })).toBe(true);
    expect(worthApplying(null)).toBe(false);
  });

  it('survives a blocked store', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(() => rememberRange(blocked, 't', { period: '3m', from: '', to: '' })).not.toThrow();
    expect(recallRange(blocked, 't')).toBeNull();
  });
});
