import { describe, expect, it } from 'vitest';
import {
  STOCK_SHORTAGE_PATTERN,
  isStockShortageMessage,
  plainDay,
  stockShortageMessage,
} from './stock-approval-message';

describe('stock shortage message at approval', () => {
  it('says what to do when the tank has no opening stock', () => {
    expect(stockShortageMessage('2026-01-15', false)).toBe(
      'This tank has no opening stock before this date. Record opening stock dated on or before 15 Jan 2026, then approve again.',
    );
  });

  it('says what to check when there is opening stock but not enough', () => {
    const text = stockShortageMessage('2026-01-15', true);
    expect(text).toContain('does not hold enough stock');
    expect(text).toContain('then approve again');
  });

  it('is recognised by the screen for both sentences', () => {
    expect(STOCK_SHORTAGE_PATTERN.test(stockShortageMessage('2026-01-15', false))).toBe(true);
    expect(STOCK_SHORTAGE_PATTERN.test(stockShortageMessage('2026-01-15', true))).toBe(true);
  });

  it('matches the system wordings that stop an approval', () => {
    for (const text of [
      'That would create negative stock: the tank would hold less than zero litres',
      'The requested tank has no opening balance',
      'The costing replay would create negative inventory',
    ]) {
      expect(isStockShortageMessage(text)).toBe(true);
    }
    // A tank with stock but no cost has its own message and is left alone.
    expect(
      isStockShortageMessage('A sale cannot be costed while the inventory stream is UNVALUED'),
    ).toBe(false);
    expect(isStockShortageMessage('Only a submitted reconciliation can be approved')).toBe(false);
    expect(isStockShortageMessage(undefined)).toBe(false);
  });

  it('writes the day in plain words', () => {
    expect(plainDay('2026-12-07')).toBe('7 Dec 2026');
    expect(plainDay('not a date')).toBe('not a date');
  });
});
