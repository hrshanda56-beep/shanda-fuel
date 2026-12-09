import { describe, expect, it } from 'vitest';

import { safeDayReturnPath } from './return-path';

describe('safeDayReturnPath', () => {
  it('keeps a daily operations address with its day and shift', () => {
    const path = '/operations/daily?tenantId=t&stationId=s&businessDayId=d&shiftId=h';
    expect(safeDayReturnPath(path)).toBe(path);
  });

  it('refuses anything that could lead somewhere else', () => {
    expect(safeDayReturnPath('https://example.com')).toBeUndefined();
    expect(safeDayReturnPath('//example.com/operations/daily')).toBeUndefined();
    expect(safeDayReturnPath('/operations/dailyx')).toBeUndefined();
    expect(safeDayReturnPath('/settings')).toBeUndefined();
    expect(safeDayReturnPath(undefined)).toBeUndefined();
  });
});
