import { describe, expect, it } from 'vitest';
import { executePurchasingCommandFromRequest } from './commands';
import { createPurchaseOrderSchema } from './contracts';
import { checkPoLitres, PO_LITRES_DECIMALS_MESSAGE, PO_LITRES_RANGE } from './po-litres-check';
import { checkOrderLines } from './ui/purchasing-format';

describe('purchase order litres', () => {
  it('uses the exact words', () => {
    expect(PO_LITRES_RANGE).toBe('Enter litres between 1 and 100,000,000, for example 10,000.');
    expect(PO_LITRES_DECIMALS_MESSAGE).toBe('Use at most 3 decimals, for example 10,000.5.');
  });
  it('accepts a normal quantity and both boundaries', () => {
    for (const ok of [
      '10000',
      '1',
      '100000',
      '300000',
      '100000000',
      '100000000.000',
      '10,000',
      '1.001',
      '99999999.999',
    ]) {
      expect(checkPoLitres(ok)).toBeNull();
    }
  });
  it('shows the range message for empty, too small and too large', () => {
    for (const bad of ['', 'abc', '0', '0.999', '0.5', '-1', '99999999999', '100000001']) {
      expect(checkPoLitres(bad)).toBe(PO_LITRES_RANGE);
    }
  });
  it('shows the decimals message for more than 3 decimals', () => {
    expect(checkPoLitres('10000.5555')).toBe(PO_LITRES_DECIMALS_MESSAGE);
    expect(checkPoLitres('1.0005')).toBe(PO_LITRES_DECIMALS_MESSAGE);
    // Three decimals are allowed, so 100,000,000.001 is simply over the top.
    expect(checkPoLitres('100000000.001')).toBe(PO_LITRES_RANGE);
  });
  it('is the check the order screen runs', () => {
    const line = (litres: string) => [{ productId: 'p', litres, price: '' }];
    expect(checkOrderLines(line('99999999999'))).toMatchObject({
      ok: false,
      message: PO_LITRES_RANGE,
    });
    expect(checkOrderLines(line('0.5'))).toMatchObject({ ok: false, message: PO_LITRES_RANGE });
    expect(checkOrderLines(line('100000000.001'))).toMatchObject({
      ok: false,
      message: PO_LITRES_RANGE,
    });
    expect(checkOrderLines(line('10000.5555'))).toMatchObject({
      ok: false,
      message: PO_LITRES_DECIMALS_MESSAGE,
    });
    expect(checkOrderLines(line('100000000'))).toMatchObject({ ok: true });
  });
});

const order = (orderedLitres: string) => ({
  commandType: 'CreatePurchaseOrder',
  tenantId: '7e100000-0000-4000-8000-000000001000',
  stationId: '7e100000-0000-4000-8000-000000010000',
  supplierId: '5e48bef1-0ebc-40f3-82b2-b4742beda6e6',
  orderDate: '2026-12-10',
  lines: [{ productId: '7e100000-0000-4000-8000-000000030000', orderedLitres }],
});

describe('purchase order litres on the server', () => {
  it('accepts the boundaries in the schema', () => {
    for (const litres of ['1', '100000000']) {
      expect(createPurchaseOrderSchema.safeParse(order(litres)).success).toBe(true);
    }
  });
  it.each([
    ['99999999999', PO_LITRES_RANGE],
    ['0.5', PO_LITRES_RANGE],
    ['100000000.001', PO_LITRES_RANGE],
    ['10000.5555', PO_LITRES_DECIMALS_MESSAGE],
  ])('refuses %s with the same words as the screen', async (litres, message) => {
    await expect(
      executePurchasingCommandFromRequest(new Request('http://localhost'), order(litres)),
    ).rejects.toThrow(message);
  });
});
