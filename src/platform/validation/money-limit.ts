/**
 * The upper limit for a money input that has no limit of its own (round 2, item 1). The same
 * message is shown by the screen and returned by the server when the screen is bypassed.
 */
import type { z } from 'zod';

import { exceedsMaximum, groupedNumber } from './amount-check';
import { MAX_MONEY_INPUT_DEFAULT, MIN_MONEY_INPUT_DEFAULT } from './limits';

export function moneyLimitMessage(example: string, min: number = MIN_MONEY_INPUT_DEFAULT): string {
  const shownMin = min > 0 && min < 1 ? min.toFixed(2) : groupedNumber(min);
  return `Enter a number between ${shownMin} and ${groupedNumber(MAX_MONEY_INPUT_DEFAULT)}, for example ${example}.`;
}

/** The message when the typed amount is over the default maximum, otherwise null. */
export function checkMoneyMaximum(
  text: string,
  example: string,
  max: number = MAX_MONEY_INPUT_DEFAULT,
): string | null {
  return exceedsMaximum(text, max) ? moneyLimitMessage(example) : null;
}

/** Adds the maximum to a money text schema: `refineMaxMoney(decimalText, '250.00')`. */
export function refineMaxMoney<T extends z.ZodType<string>>(
  schema: T,
  example: string,
  min: number = MIN_MONEY_INPUT_DEFAULT,
) {
  return schema.refine((value) => !exceedsMaximum(value, MAX_MONEY_INPUT_DEFAULT), {
    message: moneyLimitMessage(example, min),
  });
}

/**
 * The words of the first limit problem among a command's validation issues, or null. Commands that
 * wrap every problem in one general sentence use this so a limit is explained, not hidden.
 */
export function limitIssueMessage(
  issues: readonly { code: string; message: string }[],
): string | null {
  const found = issues.find(
    (issue) => issue.code === 'custom' && /^(Enter |Use at most )/.test(issue.message),
  );
  return found ? found.message : null;
}
