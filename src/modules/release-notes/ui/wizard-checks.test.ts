import { describe, expect, it } from 'vitest';
import {
  checkDates,
  checkDepot,
  checkDriver,
  checkQuantity,
  checkSigner,
  checkTruck,
  firstLineProblem,
} from './wizard-checks';

describe('release note guide checks', () => {
  it('rejects a valid-until before the note date', () => {
    expect(checkDates('2026-11-30', '2026-11-01')).toHaveProperty('rn-valid');
    expect(checkDates('', '')).toHaveProperty('rn-date');
    expect(checkDates('2026-11-30', '')).toEqual({});
  });

  it('accepts a saved truck or a typed one, never neither', () => {
    expect(checkTruck('ABC 123', '')).toEqual({});
    expect(checkTruck(null, '  ')).toHaveProperty('rn-truck-reg');
    expect(checkDriver(null, '')).toHaveProperty('rn-driver-name');
  });

  it('accepts a saved depot or a typed one, never neither', () => {
    expect(checkDepot('Msasa', '')).toEqual({});
    expect(checkDepot(null, 'Chitungwiza Depot')).toEqual({});
    expect(checkDepot(null, '  ')).toHaveProperty('rn-depot');
  });

  it('wants a positive quantity of at most three decimals', () => {
    expect(checkQuantity('35000')).toEqual({});
    expect(checkQuantity('0')).toHaveProperty('rn-qty');
    expect(checkQuantity('1.2345')).toHaveProperty('rn-qty');
    expect(checkQuantity('abc')).toHaveProperty('rn-qty');
  });

  it('needs a signer only for a stored signature', () => {
    expect(checkSigner('HAND', '')).toEqual({});
    expect(checkSigner('STORED', '')).toHaveProperty('rn-signatory');
    expect(checkSigner('STORED', 'a', ['b', 'c'])).toEqual({});
    expect(checkSigner('STORED', 'a', [''])).toHaveProperty('rn-signatory2');
    expect(checkSigner('STORED', 'a', ['b', 'a'])).toHaveProperty('rn-signatory3');
    expect(checkSigner('STORED', 'a', ['b', 'b'])).toHaveProperty('rn-signatory3');
  });

  it('finds the first line step with a mistake', () => {
    const ok = { description: 'Diesel', sOrdNumber: 'S-1', quantity: '100' };
    expect(firstLineProblem([ok, ok])).toBeNull();
    // A blank S-ORD number is allowed on a draft, so it is not a mistake here.
    expect(firstLineProblem([ok, { ...ok, sOrdNumber: '' }])).toBeNull();
    expect(firstLineProblem([{ ...ok, quantity: '0' }])).toEqual({ index: 0, step: 'qty' });
  });
});
