import { describe, expect, it } from 'vitest';
import {
  chargeText,
  checkRate,
  deliveredOverLoaded,
  transportCharge,
  transportPayable,
  transportProblems,
} from './transport';

describe('transport price', () => {
  it("works out the client's example exactly", () => {
    expect(transportCharge('40000', '0.05')).toBe('2000.0000');
    expect(transportCharge('39999.999', '0.033333')).toBe('1333.3200');
  });

  it('gives no charge without a price or litres', () => {
    expect(transportCharge('40000', '')).toBeNull();
    expect(transportCharge(null, '0.05')).toBeNull();
  });

  it('refuses a price that is zero, negative, too precise or not a number', () => {
    for (const bad of ['0', '0.000000', '-1', '0.1234567', 'abc', '123456789']) {
      expect(checkRate(bad), bad).not.toBeNull();
    }
    expect(checkRate('')).toBeNull();
    expect(checkRate(' 0.05 ')).toBeNull();
  });

  it('takes shorts off the charge exactly', () => {
    expect(transportPayable('1995.0000', '150')).toBe('1845.0000');
    expect(transportPayable('1995.0000', '')).toBe('1995.0000');
    expect(transportPayable(null, '150')).toBeNull();
  });

  it('refuses shorts without a price, above the charge, or not an amount', () => {
    expect(transportProblems('', '150', '39900').shorts).toBeDefined();
    expect(transportProblems('0.05', '1995.0001', '39900').shorts).toBeDefined();
    for (const bad of ['0', '-1', '1.23456', 'abc']) {
      expect(transportProblems('0.05', bad, '39900').shorts, bad).toBeDefined();
    }
    expect(transportProblems('0.05', '1995', '39900')).toEqual({});
    // Nothing has arrived, so there is no charge to compare with yet.
    expect(transportProblems('0.05', '150', null)).toEqual({});
  });

  it('spots more delivered than loaded', () => {
    expect(deliveredOverLoaded('50000', '40000')).toBe(true);
    expect(deliveredOverLoaded('40000.001', '40000.000')).toBe(true);
    expect(deliveredOverLoaded('40000', '40000.000')).toBe(false);
    expect(deliveredOverLoaded('', '40000')).toBe(false);
    expect(deliveredOverLoaded('abc', '40000')).toBe(false);
  });

  it('writes a charge with thousands and at least two decimals', () => {
    expect(chargeText('2000.0000')).toBe('2,000.00');
    expect(chargeText('1333.2970')).toBe('1,333.297');
  });
});
