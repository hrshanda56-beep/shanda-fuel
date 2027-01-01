import { describe, expect, it } from 'vitest';
import { withFuelTotals } from '../reporting/table-reports/noic-memos';
import { noicMemoLineSchema } from './contracts';
import { buildNoicMemoPdf, cubicMetres, memoDateText } from './memo-pdf';
import type { NoicMemo, NoicMemoLine } from './memo-queries';
import { balanceLeft, latestByReleaseRef } from './memo-refs';
import type { ReleaseNoteLetterhead } from './queries';

const line: NoicMemoLine = {
  lineDate: '2026-12-31',
  supplierId: null,
  supplierName: 'Example Fuels Pvt Ltd',
  releaseRef: '1000008#1',
  productId: null,
  fuelType: 'Diesel',
  currentBalanceM3: '380.000',
  quantityM3: '100.500',
  location: 'Feruka',
};

const memo = (over: Partial<NoicMemo> = {}): NoicMemo => ({
  id: 'm1',
  status: 'SAVED',
  docNumber: 'NM-2026-0001',
  memoDate: '2026-12-31',
  attention: 'NOIC TEAM',
  cancelReason: null,
  version: 0,
  lines: [line],
  ...over,
});

const letterhead: ReleaseNoteLetterhead = {
  displayName: 'Example Energy Company',
  address: '1 Example Road',
  phone: null,
  email: null,
  taxLabel: 'VAT',
  taxNumber: null,
  tin: '1000000000',
  registrationNumber: null,
  footer: null,
  logoJpegBase64: null,
  brandColour: null,
};

describe('NOIC memos', () => {
  it('writes dates and quantities the way the letter does', () => {
    expect(memoDateText('2026-12-31')).toBe('31/12/26');
    expect(cubicMetres('380.000')).toBe('380M3');
    expect(cubicMetres('12.500')).toBe('12.5M3');
    expect(cubicMetres('100')).toBe('100M3');
  });

  it('prints the supplier, release ref and quantities', () => {
    const pdf = buildNoicMemoPdf({ ...memo(), letterhead }).toString('latin1');
    for (const text of [
      'DEAR : NOIC TEAM',
      '1000008#1',
      '380M3',
      '100.5M3',
      'FERUKA',
      '31/12/26',
    ]) {
      expect(pdf).toContain(text);
    }
    expect(pdf).not.toContain('CANCELLED');
  });

  it('marks a cancelled memo', () => {
    const pdf = buildNoicMemoPdf({ ...memo({ status: 'CANCELLED' }), letterhead });
    expect(pdf.toString('latin1')).toContain('CANCELLED');
  });

  it('offers what the newest saved memo left on a release ref', () => {
    const cancelled = memo({
      status: 'CANCELLED',
      lines: [{ ...line, currentBalanceM3: '1.000' }],
    });
    const latest = latestByReleaseRef([cancelled, memo()]).get('1000008#1')!;
    expect(balanceLeft(latest)).toBe('279.5');
    expect(balanceLeft({ ...latest, quantityM3: '380.000' })).toBe('');
  });

  it('refuses a quantity of zero and numbers that are not exact strings', () => {
    const input = { ...line, fuelType: 'Diesel' };
    expect(noicMemoLineSchema.safeParse(input).success).toBe(true);
    expect(noicMemoLineSchema.safeParse({ ...input, quantityM3: '0' }).success).toBe(false);
    expect(noicMemoLineSchema.safeParse({ ...input, quantityM3: 5 }).success).toBe(false);
  });

  it('totals the report exactly, one line for each fuel', () => {
    const rows = [
      { fuel: 'Diesel', quantity: '0.100' },
      { fuel: 'Diesel', quantity: '0.200' },
      { fuel: 'Petrol', quantity: '20.000' },
    ];
    expect(
      withFuelTotals(rows)
        .slice(3)
        .map((row) => [row.fuel, row.quantity]),
    ).toEqual([
      ['Diesel', '0.300'],
      ['Petrol', '20.000'],
    ]);
  });
});
