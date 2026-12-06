import { describe, expect, it } from 'vitest';

import {
  isPlanKey,
  isSelfServicePlanKey,
  limitFor,
  limitMessage,
  PLAN_KEYS,
  planFitProblems,
  PLANS,
  wouldExceed,
} from './tiers';

describe('plan tiers', () => {
  it('defines every key and limits grow with the tier', () => {
    for (const key of PLAN_KEYS) expect(PLANS[key].key).toBe(key);
    expect(PLANS.STARTER.maxStations!).toBeLessThan(PLANS.GROWTH.maxStations!);
    expect(PLANS.GROWTH.maxStations!).toBeLessThan(PLANS.GROUP.maxStations!);
  });
  it('blocks the add that would pass the limit and allows up to it', () => {
    expect(wouldExceed('STARTER', 'stations', 0)).toBe(false);
    expect(wouldExceed('STARTER', 'stations', 1)).toBe(true);
    expect(wouldExceed('GROWTH', 'staff', 49)).toBe(false);
    expect(wouldExceed('GROWTH', 'staff', 50)).toBe(true);
  });
  it('never blocks the unlimited plan', () => {
    expect(limitFor('UNLIMITED', 'stations')).toBeNull();
    expect(wouldExceed('UNLIMITED', 'stations', 100000)).toBe(false);
  });
  it('rejects unknown plan keys and speaks plainly', () => {
    expect(isPlanKey('FREE')).toBe(false);
    expect(isPlanKey(undefined)).toBe(false);
    expect(limitMessage('STARTER', 'stations')).toContain('up to 1 station.');
  });
  it('keeps UNLIMITED out of self-service', () => {
    expect(isSelfServicePlanKey('GROWTH')).toBe(true);
    expect(isSelfServicePlanKey('UNLIMITED')).toBe(false);
  });
  it('explains in plain words why usage does not fit a plan', () => {
    expect(planFitProblems('STARTER', { stations: 3, staff: 4 })).toEqual([
      'You have 3 stations and Starter allows 1.',
    ]);
    expect(planFitProblems('GROWTH', { stations: 5, staff: 50 })).toEqual([]);
    expect(planFitProblems('UNLIMITED', { stations: 900, staff: 9000 })).toEqual([]);
  });
});
