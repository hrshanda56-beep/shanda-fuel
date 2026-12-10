import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  checkMoneyMaximum,
  limitIssueMessage,
  moneyLimitMessage,
  refineMaxMoney,
} from './money-limit';

describe('money limit', () => {
  it('words the message with the minimum, the maximum and an example', () => {
    expect(moneyLimitMessage('250.00')).toBe(
      'Enter a number between 0.01 and 1,000,000, for example 250.00.',
    );
    expect(moneyLimitMessage('60', 0)).toBe(
      'Enter a number between 0 and 1,000,000, for example 60.',
    );
  });
  it('allows the maximum and refuses anything over it', () => {
    expect(checkMoneyMaximum('1000000', '250.00')).toBeNull();
    expect(checkMoneyMaximum('1,000,000', '250.00')).toBeNull();
    expect(checkMoneyMaximum('1000000.01', '250.00')).toBe(moneyLimitMessage('250.00'));
    expect(checkMoneyMaximum('99999999999999', '250.00')).toBe(moneyLimitMessage('250.00'));
  });
  it('refines a schema and reports the issue so a command can show it', () => {
    const schema = refineMaxMoney(z.string(), '250.00');
    expect(schema.safeParse('1000000').success).toBe(true);
    const bad = schema.safeParse('1000000.01');
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(limitIssueMessage(bad.error.issues)).toBe(moneyLimitMessage('250.00'));
    }
  });
  it('shows nothing for problems that are not limits', () => {
    expect(limitIssueMessage([{ code: 'invalid_type', message: 'Invalid input' }])).toBeNull();
  });
});
