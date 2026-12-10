import { describe, expect, it } from 'vitest';
import { recordCustomerPaymentFromRequest } from './commands';
import { checkPaymentAmount } from './payment-checks';
import { recordCustomerPaymentSchema } from './validation';

const EMPTY = 'Enter the amount received, for example 250.00.';
const RANGE = 'Enter a number between 0.01 and 1,000,000, for example 250.00.';
const DECIMALS = 'Enter an amount with at most 2 decimals, for example 250.00.';

describe('payment amount check', () => {
  it('accepts a normal amount and both boundaries', () => {
    for (const ok of ['250.00', '0.01', '1000000', '1000000.00', '1,000']) {
      expect(checkPaymentAmount(ok)).toBeNull();
    }
  });
  it('shows the "enter the amount" message for nothing or letters', () => {
    expect(checkPaymentAmount('')).toBe(EMPTY);
    expect(checkPaymentAmount('abc')).toBe(EMPTY);
  });
  it('shows the range message for zero, negatives and anything over a million', () => {
    for (const bad of ['0', '-5', '1000000.01', '99999999999999']) {
      expect(checkPaymentAmount(bad)).toBe(RANGE);
    }
  });
  it('shows the decimals message for more than two decimals', () => {
    expect(checkPaymentAmount('12.345')).toBe(DECIMALS);
  });
});

const payment = (amount: string) => ({
  commandType: 'RecordCustomerPayment',
  tenantId: '7e100000-0000-4000-8000-000000001000',
  accountId: '44a2f799-f01d-4a73-b128-34cd011932c9',
  receivingStationId: '7e100000-0000-4000-8000-000000010000',
  amount: { amount, currency: 'USD' },
  source: { sourceType: 'CUSTOMER_PAYMENT', sourceId: '7e100000-0000-4000-8000-000000099999' },
  occurredAt: '2026-12-10T08:00:00+02:00',
  businessDate: '2026-12-10',
});

describe('payment amount on the server', () => {
  it('accepts the boundaries in the schema', () => {
    for (const amount of ['0.01', '1000000', '1000000.00']) {
      expect(recordCustomerPaymentSchema.safeParse(payment(amount)).success).toBe(true);
    }
  });
  it.each([
    ['0', RANGE],
    ['-5', RANGE],
    ['abc', EMPTY],
    ['12.345', DECIMALS],
    ['1000000.01', RANGE],
    ['99999999999999', RANGE],
  ])(
    'refuses %s with the same words as the dialog, before anything is saved',
    async (amount, message) => {
      // The action checks the body first, so no database is reached.
      await expect(
        recordCustomerPaymentFromRequest(new Request('http://localhost'), payment(amount)),
      ).rejects.toThrow(message);
    },
  );
});
