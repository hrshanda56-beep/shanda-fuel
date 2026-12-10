/**
 * What to tell a person when approving a day fails because a tank has too little stock on the day.
 * The checks that refuse it speak in system terms ("no opening balance", "UNVALUED stream",
 * "negative stock"); this turns them into one plain sentence that says what to do.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2026-01-15` as `15 Jan 2026`; anything else is returned as it is. */
export function plainDay(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  return match && month ? `${Number(match[3])} ${month} ${match[1]}` : date;
}

/** True when a server message is one of the stock checks that stop an approval. */
export function isStockShortageMessage(message: string | undefined): boolean {
  // An UNVALUED stream is not here: that tank has stock but no cost, and has its own message.
  return /negative stock|negative inventory|no opening balance/i.test(message ?? '');
}

/** The sentence shown on the approve screen. `hasOpeningStock` is true when an opening balance is dated on or before the day. */
export function stockShortageMessage(date: string, hasOpeningStock: boolean): string {
  const day = plainDay(date);
  return hasOpeningStock
    ? `This tank does not hold enough stock for the fuel sold on ${day}. Check the opening stock and the deliveries dated on or before ${day}, then approve again.`
    : `This tank has no opening stock before this date. Record opening stock dated on or before ${day}, then approve again.`;
}

/** Both sentences start with one of these, so a screen can recognise them and offer the fix. */
export const STOCK_SHORTAGE_PATTERN =
  /^This tank (?:has no opening stock before this date|does not hold enough stock)/;
