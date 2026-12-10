import { describe, expect, it } from 'vitest';
import { checkAmountText, exceedsMaximum, groupedNumber, type AmountSpec } from './amount-check';

const spec: AmountSpec = {
  min: 0.01,
  max: 1000,
  decimals: 2,
  empty: 'EMPTY',
  range: 'RANGE',
  tooManyDecimals: 'DECIMALS',
};

describe('checkAmountText', () => {
  it('accepts a value inside the range, at both boundaries', () => {
    for (const ok of ['0.01', '1', '250.50', '1000', '1000.00', ' 12 ', '1,000']) {
      expect(checkAmountText(ok, spec)).toBeNull();
    }
  });
  it('says "empty" for nothing or a non-number', () => {
    for (const bad of ['', '   ', 'abc', '1e5', '12abc', '--5', '.', '1.2.3']) {
      expect(checkAmountText(bad, spec)).toBe('EMPTY');
    }
  });
  it('says "range" below the minimum, including zero and negatives', () => {
    for (const bad of ['0', '0.00', '-5', '0.009']) {
      expect(checkAmountText(bad, spec)).toBe('RANGE');
    }
  });
  it('checks the minimum before the decimals, and the decimals before the maximum', () => {
    expect(checkAmountText('0.005', spec)).toBe('RANGE');
    expect(checkAmountText('12.345', spec)).toBe('DECIMALS');
    expect(checkAmountText('1000.001', spec)).toBe('DECIMALS');
    expect(checkAmountText('1000.01', spec)).toBe('RANGE');
    expect(checkAmountText('99999999999999', spec)).toBe('RANGE');
  });
  it('lets zeros after the last real decimal go', () => {
    expect(checkAmountText('12.500', spec)).toBeNull();
  });
  it('uses separate wording for too small and too large when given', () => {
    const split = { ...spec, tooSmall: 'SMALL', tooLarge: 'LARGE' };
    expect(checkAmountText('0', split)).toBe('SMALL');
    expect(checkAmountText('1001', split)).toBe('LARGE');
  });
});

describe('exceedsMaximum and groupedNumber', () => {
  it('compares to the maximum', () => {
    expect(exceedsMaximum('1000000', 1_000_000)).toBe(false);
    expect(exceedsMaximum('1000000.01', 1_000_000)).toBe(true);
    expect(exceedsMaximum('abc', 1_000_000)).toBe(false);
  });
  it('groups thousands', () => {
    expect(groupedNumber(1_000_000)).toBe('1,000,000');
  });
});
