import { describe, expect, it } from 'vitest';
import { withTotals } from './logistics';

describe('logistics report totals', () => {
  it('adds each group exactly and leaves a group with no values blank', () => {
    const rows = withTotals(
      [
        { date: '2027-01-01', transporter: 'GGT', charge: '0.1000' },
        { date: '2027-01-02', transporter: 'GGT', charge: '0.2000' },
        { date: '2027-01-02', transporter: 'Bafang', charge: null },
      ],
      'transporter',
      { charge: 4 },
    );
    expect(rows.slice(3)).toEqual([
      { date: 'Total', transporter: 'GGT', charge: '0.3000' },
      { date: 'Total', transporter: 'Bafang', charge: null },
    ]);
  });

  it('adds no total to an empty report', () => {
    expect(withTotals([], 'fuel', { loaded: 3 })).toEqual([]);
  });
});
