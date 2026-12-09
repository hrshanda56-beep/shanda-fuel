import { describe, expect, it } from 'vitest';

import { isRealDay, isSafeBackPath, priceFormHref, readPriceReturn } from './price-return';
import { planPriceChange } from './price-wizard';

describe('price form link from a day being recorded', () => {
  it('reads the day and the way back', () => {
    expect(
      readPriceReturn('?tab=stations&startsOn=2026-12-06&back=%2Foperations%2Fdaily%3Fa%3D1'),
    ).toEqual({
      startsOn: '2026-12-06',
      back: '/operations/daily?a=1',
    });
  });

  it('ignores a day that is not real and a way back that leaves the site', () => {
    expect(readPriceReturn('?startsOn=2026-02-30&back=https%3A%2F%2Fevil.example')).toEqual({
      startsOn: null,
      back: null,
    });
    expect(isSafeBackPath('//evil.example')).toBe(false);
    expect(isSafeBackPath('/\\evil')).toBe(false);
    expect(isSafeBackPath('/operations/daily')).toBe(true);
    expect(isRealDay('2026-13-01')).toBe(false);
    expect(isRealDay('2026-12-06')).toBe(true);
  });

  it('builds the address of the price form', () => {
    const href = priceFormHref({
      stationId: 's1',
      startsOn: '2026-12-06',
      back: '/operations/daily',
    });
    expect(href).toContain('focus=prices');
    expect(href).toContain('startsOn=2026-12-06');
    expect(priceFormHref({ stationId: 's1', startsOn: 'nope', back: '//x' })).not.toMatch(
      /startsOn|back/,
    );
  });
});

describe('planning a price that starts on a chosen day', () => {
  const capabilities = {
    priceRequest: true,
    priceApprove: true,
    priceActivate: true,
  } as Parameters<typeof planPriceChange>[0]['capabilities'];
  const base = { tenantId: 't', stationId: 's', productId: 'p', price: '1.65', capabilities };

  it('sends the chosen day to the server', () => {
    const [draft] = planPriceChange({ ...base, startsOn: '2026-12-06' });
    expect(draft!.body.startsOn).toBe('2026-12-06');
  });

  it('sends none when no day was chosen', () => {
    const [draft] = planPriceChange({ ...base });
    expect(draft!.body).not.toHaveProperty('startsOn');
  });
});
