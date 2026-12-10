import { describe, expect, it } from 'vitest';

import { expectedStockProblem } from './tank-expected';

describe('expectedStockProblem', () => {
  it('warns when no expected stock could be worked out', () => {
    expect(expectedStockProblem(null)).toMatch(/No opening stock is recorded/);
    expect(expectedStockProblem('')).toMatch(/No opening stock is recorded/);
    expect(expectedStockProblem(undefined)).toMatch(/cannot be worked out/);
  });

  it('says nothing about a missing figure when the fuel has several tanks', () => {
    expect(expectedStockProblem(null, 'LITRES', true)).toBeNull();
    expect(expectedStockProblem('-5.000', 'LITRES', true)).toMatch(/below empty/);
  });

  it('warns when the books say the tank is below empty', () => {
    expect(expectedStockProblem('-19500.000')).toMatch(/below empty/);
  });

  it('says nothing for a tank with stock, or an empty one', () => {
    expect(expectedStockProblem('4200.000')).toBeNull();
    expect(expectedStockProblem('0.000')).toBeNull();
  });
});
