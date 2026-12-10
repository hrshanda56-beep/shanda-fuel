import { describe, expect, it } from 'vitest';
import { executeExpenseCommandFromRequest } from './commands';
import {
  checkExpenseAmount,
  EXPENSE_AMOUNT_RANGE,
  EXPENSE_TOO_LARGE_MESSAGE,
} from './amount-limit';
import { checkExpenseMoney, FUTURE_EXPENSE_MESSAGE } from './new-expense-checks';
import { submitExpenseSchema } from './contracts';
import { validateExpenseSubmission } from './domain';

describe('expense amount check', () => {
  it('accepts a normal amount and both boundaries', () => {
    for (const ok of ['25.50', '0.01', '1000000', '1000000.00']) {
      expect(checkExpenseAmount(ok)).toBeNull();
    }
  });
  it('keeps the existing message for empty, zero, negative and 3 decimals', () => {
    for (const bad of ['', 'abc', '0', '-1', '25.555']) {
      expect(checkExpenseAmount(bad)).toBe(EXPENSE_AMOUNT_RANGE);
    }
  });
  it('shows the range message above a million', () => {
    for (const big of ['1000000.01', '99999999999999']) {
      expect(checkExpenseAmount(big)).toBe(EXPENSE_TOO_LARGE_MESSAGE);
    }
    expect(EXPENSE_TOO_LARGE_MESSAGE).toBe(
      'Enter a number between 0.01 and 1,000,000, for example 25.50.',
    );
  });
});

describe('expense date', () => {
  it('refuses a date after today and echoes nothing else on the field', () => {
    expect(checkExpenseMoney('25.50', '2030-01-15', '', false, '2026-12-10')).toEqual({
      'expense-date': FUTURE_EXPENSE_MESSAGE,
    });
    expect(FUTURE_EXPENSE_MESSAGE).toBe('The expense date cannot be in the future.');
  });
  it('accepts today and earlier days', () => {
    expect(checkExpenseMoney('25.50', '2026-12-10', '', false, '2026-12-10')).toEqual({});
    expect(checkExpenseMoney('25.50', '2026-12-09', '', false, '2026-12-10')).toEqual({});
  });
  it('is enforced on the server, by the business day, with the same words', () => {
    const now = new Date('2026-12-10T10:00:00Z');
    const base = { description: 'Hose', amount: '25.50' };
    expect(() =>
      validateExpenseSubmission({ ...base, expenseDate: '2026-12-10' }, now),
    ).not.toThrow();
    expect(() => validateExpenseSubmission({ ...base, expenseDate: '2026-12-11' }, now)).toThrow(
      FUTURE_EXPENSE_MESSAGE,
    );
    expect(() => validateExpenseSubmission({ ...base, expenseDate: '2030-01-15' }, now)).toThrow(
      FUTURE_EXPENSE_MESSAGE,
    );
  });
});

const submit = (amount: string) => ({
  commandType: 'SubmitExpense',
  tenantId: '7e100000-0000-4000-8000-000000001000',
  stationId: '7e100000-0000-4000-8000-000000010000',
  categoryId: '7e100000-0000-4000-8000-000000020000',
  expenseDate: '2026-12-10',
  description: 'Hose',
  amount,
});

describe('expense amount on the server', () => {
  it('accepts the boundaries in the schema', () => {
    for (const amount of ['0.01', '1000000']) {
      expect(submitExpenseSchema.safeParse(submit(amount)).success).toBe(true);
    }
  });
  it.each(['1000000.01', '99999999999999'])(
    'refuses %s with the range message before anything is saved',
    async (amount) => {
      await expect(
        executeExpenseCommandFromRequest(new Request('http://localhost'), submit(amount)),
      ).rejects.toThrow(EXPENSE_TOO_LARGE_MESSAGE);
    },
  );
});
