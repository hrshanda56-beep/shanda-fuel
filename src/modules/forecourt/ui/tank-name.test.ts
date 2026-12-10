import { describe, expect, it } from 'vitest';

import { tankName } from './tank-name';

const diesel1 = { tankId: 'a', code: 'T1', productId: 'd', productName: 'Diesel' };
const diesel2 = { tankId: 'b', code: 'T2', productId: 'd', productName: 'Diesel' };
const petrol = { tankId: 'c', code: 'T3', productId: 'p', productName: 'Petrol' };

describe('tankName', () => {
  it('uses just the fuel name when it is the only tank of that fuel', () => {
    expect(tankName(petrol, [diesel1, diesel2, petrol])).toBe('Petrol');
  });
  it('adds the tank code when two tanks hold the same fuel', () => {
    expect(tankName(diesel1, [diesel1, diesel2, petrol])).toBe('Diesel (T1)');
    expect(tankName(diesel2, [diesel1, diesel2, petrol])).toBe('Diesel (T2)');
  });
  it('keeps the plain name when the code is blank', () => {
    expect(tankName({ ...diesel1, code: ' ' }, [diesel1, diesel2])).toBe('Diesel');
  });
});
