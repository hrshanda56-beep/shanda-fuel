import { describe, expect, it } from 'vitest';
import { recordSalesReceiptSchema } from './contracts';
import {
  AMOUNT_DECIMALS_MESSAGE,
  AMOUNT_ZERO_MESSAGE,
  amountOverBalanceMessage,
  isValidDays,
  isValidEmail,
  isValidPhone,
  receiptAmountError,
} from './field-rules';
import { friendlyError } from './format';

describe('receiptAmountError', () => {
  it('gives each bad amount its own message', () => {
    expect(receiptAmountError('10.005')).toBe(AMOUNT_DECIMALS_MESSAGE);
    expect(receiptAmountError('0')).toBe(AMOUNT_ZERO_MESSAGE);
    expect(receiptAmountError('0.00')).toBe(AMOUNT_ZERO_MESSAGE);
    expect(receiptAmountError('-1')).toBe(AMOUNT_ZERO_MESSAGE);
    expect(receiptAmountError('abc')).toBe(AMOUNT_ZERO_MESSAGE);
    expect(receiptAmountError('')).toBe(AMOUNT_ZERO_MESSAGE);
  });
  it('accepts a normal amount', () => {
    expect(receiptAmountError('10.00')).toBeNull();
    expect(receiptAmountError('10')).toBeNull();
    expect(receiptAmountError('0.5')).toBeNull();
  });
  it('is the same check the server contract makes', () => {
    const base = {
      commandType: 'RecordSalesReceipt',
      tenantId: '11111111-1111-4111-8111-111111111111',
      legalEntityId: '11111111-1111-4111-8111-111111111111',
      invoiceId: '11111111-1111-4111-8111-111111111111',
      paymentMethod: 'Cash',
      paidOn: '2026-12-07',
    };
    const bad = recordSalesReceiptSchema.safeParse({ ...base, amount: '10.005' });
    expect(bad.success ? '' : bad.error.issues[0]?.message).toBe(AMOUNT_DECIMALS_MESSAGE);
    expect(recordSalesReceiptSchema.safeParse({ ...base, amount: '10.00' }).success).toBe(true);
  });
  it('shows the specific messages as written', () => {
    const over = amountOverBalanceMessage('$12.50');
    expect(over).toBe("Amount can't be more than the balance due of $12.50.");
    expect(friendlyError(over, 'x')).toBe(over);
    expect(friendlyError(AMOUNT_DECIMALS_MESSAGE, 'x')).toBe(AMOUNT_DECIMALS_MESSAGE);
  });
});

describe('field rules', () => {
  it('checks email, phone and days', () => {
    expect(isValidEmail('abc')).toBe(false);
    expect(isValidEmail('a@b.co')).toBe(true);
    expect(isValidPhone('+263 77 123 4567')).toBe(true);
    expect(isValidPhone('12ab')).toBe(false);
    expect(isValidPhone('123456')).toBe(false);
    expect(isValidDays('365')).toBe(true);
    expect(isValidDays('0')).toBe(false);
    expect(isValidDays('366')).toBe(false);
    expect(isValidDays('1.5')).toBe(false);
  });
});
