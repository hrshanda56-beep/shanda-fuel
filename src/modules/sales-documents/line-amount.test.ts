import { describe, expect, it } from 'vitest';
import { formatMoney } from '@/design-system/formatters';
import { lineAmount } from './line-amount';

describe('lineAmount', () => {
  it('keeps grouped line totals as raw decimals for money formatting', () => {
    const amount = lineAmount('1000', '1.8555');

    expect(amount).toBe('1855.5000');
    expect(formatMoney(amount)).toBe('$1,855.50');
  });

  it('returns no amount until both inputs are valid decimals', () => {
    expect(lineAmount('', '1.8555')).toBe('');
    expect(lineAmount('1000', '1,8555')).toBe('');
  });
});
