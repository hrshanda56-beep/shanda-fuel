/** The first question of a new invoice or quotation: who is it for? Pure, so it is tested alone. */

export const PICK_ONE_MESSAGE = 'Pick one to continue.';

/**
 * Nothing is chosen at first. A customer from the list, or "Other" with a name typed, is an answer.
 * Keys are element ids.
 */
export function checkRecipientChoice(
  customerId: string,
  otherChosen: boolean,
  name: string,
): Record<string, string> {
  if (!customerId && !otherChosen) return { 'sd-who': PICK_ONE_MESSAGE };
  if (otherChosen && !name.trim()) return { 'sd-who-other': 'Type their name.' };
  return {};
}
