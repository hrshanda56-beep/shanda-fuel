import { describe, expect, it } from 'vitest';

import { dailyDayHref, dailyStepHref, overviewApiHref } from './daily-href';

const base = { tenantId: 't1', stationId: 's1' };

describe('daily operations addresses keep the day and the shift', () => {
  it('a past day returns to its own day and shift after saving the opening readings', () => {
    const url = new URL(
      dailyDayHref({ ...base, businessDayId: 'day-15-jan', shiftId: 'shift-15-jan' }),
      'http://x',
    );
    expect(url.pathname).toBe('/operations/daily');
    expect(url.searchParams.get('businessDayId')).toBe('day-15-jan');
    expect(url.searchParams.get('shiftId')).toBe('shift-15-jan');
  });

  it('the next-step card asks the overview for the day it is showing', () => {
    const url = new URL(overviewApiHref({ ...base, businessDayId: 'day-15-jan' }), 'http://x');
    expect(url.pathname).toBe('/api/forecourt/operations/overview');
    expect(url.searchParams.get('businessDayId')).toBe('day-15-jan');
  });

  it('can open a daily-operations address on the pump-readings step', () => {
    const url = new URL(
      dailyStepHref(
        dailyDayHref({ ...base, businessDayId: 'day-15-jan', shiftId: 'shift-15-jan' }),
        1,
      ),
      'http://x',
    );
    expect(url.searchParams.get('businessDayId')).toBe('day-15-jan');
    expect(url.searchParams.get('shiftId')).toBe('shift-15-jan');
    expect(url.searchParams.get('step')).toBe('1');
  });

  it("without a day it is today's day, as before", () => {
    expect(new URL(overviewApiHref(base), 'http://x').searchParams.has('businessDayId')).toBe(
      false,
    );
    expect(new URL(dailyDayHref(base), 'http://x').searchParams.has('shiftId')).toBe(false);
  });
});
