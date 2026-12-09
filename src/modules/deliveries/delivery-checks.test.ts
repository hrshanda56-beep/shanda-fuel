import { describe, expect, it } from 'vitest';
import { dipOrderProblem, isFutureDelivery, quantityText } from './delivery-limits';
import {
  checkDips,
  checkNote,
  checkReceived,
  checkSupplier,
  checkTank,
  checkWater,
} from './delivery-checks';

describe('delivery checks', () => {
  it('asks for a supplier and a tank', () => {
    expect(checkSupplier('')['rd-supplier']).toBeTruthy();
    expect(checkSupplier('s1')).toEqual({});
    expect(checkTank('')['rd-tank']).toBeTruthy();
    expect(checkTank('t1')).toEqual({});
  });

  it('asks for the note number, the time and the quantity on the note', () => {
    expect(Object.keys(checkNote('', '', ''))).toEqual([
      'rd-note-number',
      'rd-delivered-at',
      'rd-note-litres',
    ]);
    expect(checkNote('DN-1', '2026-11-19T08:00', '5000')).toEqual({});
    expect(checkNote('DN-1', 'nonsense', '5000')['rd-delivered-at']).toBeTruthy();
    expect(checkNote('DN-1', '2026-11-19T08:00', '5,000')['rd-note-litres']).toMatch(/number/);
  });

  it('accepts up to three decimals for the quantity received', () => {
    expect(checkReceived('4980.5')).toEqual({});
    expect(checkReceived('4980.5555')['rd-received-litres']).toBeTruthy();
    expect(checkReceived('')['rd-received-litres']).toMatch(/Enter/);
  });

  it('lets dips and the water reading be empty but not wrong', () => {
    expect(checkDips('', '')).toEqual({});
    expect(checkDips('abc', '')['rd-dip-before']).toBeTruthy();
    expect(checkDips('', '1200')).toEqual({});
    expect(checkWater('', 'x')).toEqual({});
    expect(checkWater('PASS', '')).toEqual({});
    expect(checkWater('FAIL', 'x')['rd-water-mm']).toBeTruthy();
  });

  const tank = {
    code: 'T1',
    capacity: '10000',
    poolCapacity: '10000',
    books: '6000',
  } as const;

  it('needs litres above 0 and no more than the tank holds', () => {
    const over = 'A single delivery cannot be more than the tank capacity of 10,000 L.';
    expect(checkNote('DN-1', '2026-11-19T08:00', '10000', tank)).toEqual({});
    expect(checkNote('DN-1', '2026-11-19T08:00', '10000.001', tank)['rd-note-litres']).toBe(over);
    expect(checkNote('DN-1', '2026-11-19T08:00', '0', tank)['rd-note-litres']).toMatch(
      /greater than 0/,
    );
    expect(checkReceived('10000.5', { ...tank, books: null })['rd-received-litres']).toBe(over);
    expect(checkReceived('0', tank)['rd-received-litres']).toMatch(/greater than 0/);
  });

  it('limits what is received to the room the books leave, only when the books are known', () => {
    expect(checkReceived('4000', tank)).toEqual({});
    expect(checkReceived('4000.5', tank)['rd-received-litres']).toBe(
      'Tank T1 only has room for 4,000 L.',
    );
    // No books figure: capacity only.
    expect(checkReceived('9000', { ...tank, books: null })).toEqual({});
  });

  it('does not accept an arrival in the future, with 5 minutes of leeway', () => {
    const now = new Date('2026-12-09T18:00:00Z');
    expect(isFutureDelivery('2026-12-09T18:04:59Z', now)).toBe(false);
    expect(isFutureDelivery('2026-12-09T18:05:01Z', now)).toBe(true);
    expect(checkNote('DN-1', '2026-12-09T19:00:00Z', '5000', tank, now)['rd-delivered-at']).toBe(
      'The delivery date cannot be in the future.',
    );
    expect(checkNote('DN-1', '2026-12-09T17:00:00Z', '5000', tank, now)).toEqual({});
  });

  it('keeps each dip between 0 and the tank capacity, and the dip after not below the one before', () => {
    expect(checkDips('0', '10000', tank)).toEqual({});
    expect(checkDips('9000', '5000', tank)['rd-dip-after']).toBe(
      'The dip after the delivery cannot be lower than the dip before.',
    );
    expect(checkDips('5000', '5000', tank)).toEqual({});
    expect(checkDips('10000.5', '', tank)['rd-dip-before']).toBe(
      'Enter a number between 0 and 10,000, for example 5000.',
    );
    expect(dipOrderProblem('1', '')).toBeNull();
  });

  it('writes quantities with units', () => {
    expect(quantityText('9000', 'LITRES')).toBe('9,000 L');
    expect(quantityText('1250.5', 'KILOGRAMS')).toBe('1,250.5 kg');
  });
});
