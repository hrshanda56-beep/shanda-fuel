import { describe, expect, it } from 'vitest';

import { checkNumericText, rangeMessage } from './numeric-range';

const credit = { min: 1, max: 1_000_000, decimals: 2, example: '1000' };

describe('numeric range check', () => {
  it('states the range with the real limits', () => {
    expect(rangeMessage(credit)).toBe('Enter a number between 1 and 1,000,000, for example 1000.');
  });

  it('accepts values inside the range, including both ends', () => {
    expect(checkNumericText('1', credit)).toBeNull();
    expect(checkNumericText('1000000', credit)).toBeNull();
    expect(checkNumericText('250.5', credit)).toBeNull();
    expect(checkNumericText(' 60.50 ', credit)).toBeNull();
  });

  it('rejects values outside the range', () => {
    expect(checkNumericText('0', credit)).toBe(rangeMessage(credit));
    expect(checkNumericText('0.99', credit)).toBe(rangeMessage(credit));
    expect(checkNumericText('1000000.01', credit)).toBe(rangeMessage(credit));
  });

  it('rejects too many decimals, non-numbers and empty text', () => {
    expect(checkNumericText('10.123', credit)).toBe(rangeMessage(credit));
    expect(checkNumericText('abc', credit)).toBe(rangeMessage(credit));
    expect(checkNumericText('1e3', credit)).toBe(rangeMessage(credit));
    expect(checkNumericText('-5', credit)).toBe(rangeMessage(credit));
    expect(checkNumericText('', credit)).toBe(rangeMessage(credit));
  });

  it('ignores zeros after the last real decimal, as stored values carry them', () => {
    expect(checkNumericText('1000.0000', credit)).toBeNull();
    expect(checkNumericText('1000.5000', credit)).toBeNull();
    expect(checkNumericText('1000.5500', credit)).toBeNull();
    expect(checkNumericText('1000.0001', credit)).toBe(rangeMessage(credit));
  });

  it('whole-number rules reject decimals', () => {
    const days = { min: 0, max: 365, decimals: 0, example: '30' };
    expect(checkNumericText('30', days)).toBeNull();
    expect(checkNumericText('365', days)).toBeNull();
    expect(checkNumericText('366', days)).toBe(rangeMessage(days));
    expect(checkNumericText('3.5', days)).toBe(rangeMessage(days));
  });
});
