import { describe, expect, it } from 'vitest';

import { assertWithinPlan } from './enforce';

// The executor returns the plan row first, then the count row, in the order enforce.ts asks.
function fake(plan: string | undefined, count: number) {
  const answers: unknown[][] = [plan ? [{ plan_key: plan }] : [], [{ n: count }]];
  return { execute: (async () => answers.shift() ?? []) as never };
}

describe('assertWithinPlan', () => {
  it('allows an add under the limit', async () => {
    await expect(assertWithinPlan(fake('STARTER', 0), 't', 'stations')).resolves.toBeUndefined();
  });
  it('blocks an add at the limit with a plain message', async () => {
    await expect(assertWithinPlan(fake('STARTER', 1), 't', 'stations')).rejects.toMatchObject({
      message: expect.stringContaining('Starter plan includes up to 1 station'),
    });
    await expect(assertWithinPlan(fake('STARTER', 10), 't', 'staff')).rejects.toBeTruthy();
  });
  it('never blocks the unlimited plan', async () => {
    await expect(assertWithinPlan(fake('UNLIMITED', 9999), 't', 'staff')).resolves.toBeUndefined();
  });
  it('fails closed when the plan cannot be read', async () => {
    await expect(assertWithinPlan(fake(undefined, 0), 't', 'stations')).rejects.toBeTruthy();
    await expect(assertWithinPlan(fake('MYSTERY', 0), 't', 'stations')).rejects.toBeTruthy();
  });
});
