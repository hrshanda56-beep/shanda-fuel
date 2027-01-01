import { describe, expect, it } from 'vitest';
import { recordNoicSordSchema } from './contracts';
import {
  depotFuel,
  litresText,
  memoReplyState,
  requestedM3,
  sordProblems,
  type SordBalance,
} from './sord';

const sord: SordBalance = {
  sordNumber: 'S-ORD22-000001',
  productId: 'diesel',
  fuelType: 'Diesel',
  leftLitres: '40000.000',
};
const line = (over: Record<string, string> = {}) => ({
  sOrdNumber: 'S-ORD22-000001',
  productId: 'diesel',
  quantity: '30000',
  unitLabel: 'Litres',
  ...over,
});

describe('drawing from an S-ORD', () => {
  it('allows up to exactly what is left, however the number is spaced', () => {
    expect(sordProblems([line({ quantity: '40000.000' })], [sord])).toEqual([]);
    expect(sordProblems([line({ sOrdNumber: 's-ord22-000001 ' })], [sord])).toEqual([]);
  });

  it('adds the lines of one note together before comparing', () => {
    expect(sordProblems([line(), line({ quantity: '10000.001' })], [sord])).toEqual([
      'Only 40,000 litres are left on S-ORD22-000001, and this note takes 40,000.001',
    ]);
  });

  it('refuses another fuel or unit, and leaves unrecorded numbers alone', () => {
    expect(sordProblems([line({ productId: 'petrol' })], [sord])).toEqual([
      'S-ORD22-000001 is for Diesel',
    ]);
    expect(sordProblems([line({ unitLabel: 'Kilograms' })], [sord])).toEqual([
      'S-ORD22-000001 is counted in litres',
    ]);
    expect(sordProblems([line({ sOrdNumber: 'OLD-1', quantity: '999999' })], [sord])).toEqual([]);
  });

  it('totals what is left by depot and fuel exactly, leaving out used and cancelled ones', () => {
    const row = (depotName: string, leftLitres: string, status = 'RECORDED' as const) => ({
      status,
      depotName,
      fuelType: 'Diesel',
      leftLitres,
    });
    expect(
      depotFuel([
        row('Msasa', '0.100'),
        row('MSASA ', '0.200'),
        row('Feruka', '0.000'),
        { ...row('Feruka', '5.000'), status: 'CANCELLED' },
      ]),
    ).toEqual([{ depotName: 'Msasa', fuelType: 'Diesel', leftLitres: '0.300', sords: 2 }]);
  });

  it('writes litres with thousands separators', () => {
    expect(litresText('140000.000')).toBe('140,000');
    expect(litresText('1234.500')).toBe('1,234.5');
  });

  it('refuses a record with no litres or an inexact number', () => {
    const input = {
      commandType: 'RecordNoicSord',
      tenantId: '6a000000-0000-4000-8000-000000000001',
      legalEntityId: '6a000000-0000-4000-8000-000000000011',
      memoLineId: '6a000000-0000-4000-8000-000000000012',
      sordNumber: 'S-ORD22-000001',
      sordDate: '2026-12-31',
      depotName: 'Msasa',
      fuelType: 'Diesel',
      litres: '140000',
    };
    expect(recordNoicSordSchema.safeParse(input).success).toBe(true);
    expect(recordNoicSordSchema.safeParse({ ...input, litres: '0' }).success).toBe(false);
    expect(recordNoicSordSchema.safeParse({ ...input, litres: 5 }).success).toBe(false);
  });
});

describe('the memo list', () => {
  const memo = { id: 'm1', status: 'SAVED' as const, lines: [{ id: 'l1' }, { id: 'l2' }] };
  const reply = { memoId: 'm1', status: 'RECORDED' as const };

  it('says where each memo stands with NOIC', () => {
    expect(memoReplyState(memo, { sords: [], waiting: [{ memoLineId: 'l1' }] })).toBe('WAITING');
    expect(memoReplyState(memo, { sords: [reply], waiting: [{ memoLineId: 'l2' }] })).toBe('PART');
    expect(memoReplyState(memo, { sords: [reply], waiting: [{ memoLineId: 'other' }] })).toBe(
      'REPLIED',
    );
    expect(memoReplyState(memo, { sords: [{ ...reply, status: 'CANCELLED' }], waiting: [] })).toBe(
      'WAITING',
    );
    expect(memoReplyState({ ...memo, status: 'CANCELLED' }, { sords: [], waiting: [] })).toBe(
      'CANCELLED',
    );
  });

  it('adds the quantity requested exactly', () => {
    expect(requestedM3([{ quantityM3: '0.100' }, { quantityM3: '0.200' }])).toBe('0.300');
  });
});
