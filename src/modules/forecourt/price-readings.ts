/**
 * A new price for a fuel that is already on sale cannot start until each pump's meter has been
 * read. Pure, so the wording, the way to the meter-reading page and the way back are tested
 * without a screen.
 */

/** The first sentence of the refusal. The screen recognises the refusal by it. */
export const METERS_UNREAD_LEAD = 'The new price cannot start yet.';

/** The page where the pump meters are read and the price is switched. */
export const PRICE_READINGS_PATH = '/operations/daily/price-change';

/** The refusal sentence, naming the pumps still to read (e.g. "pump 2 (nozzle 1)"). */
export function metersUnreadMessage(pumps: string): string {
  return `${METERS_UNREAD_LEAD} Read the meter of ${pumps} first.`;
}

/**
 * Says whether a refusal means "the meters must be read first", and which pumps. `pumps` is null
 * when the refusal does not name them.
 */
export function readMetersUnread(message: string | undefined): { pumps: string | null } | null {
  if (!message || !message.startsWith(METERS_UNREAD_LEAD)) return null;
  const named = /Read the meter of (.+?) first\./.exec(message);
  return { pumps: named?.[1] ?? null };
}

/** Only a path on this site: it starts with one slash and carries no address of its own. */
export function isSafeReturnPath(value: string): boolean {
  return value.startsWith('/') && !value.startsWith('//') && !value.includes('\\');
}

/**
 * The address of the meter-reading page. `back` is the page to return to once the price is
 * switched; `keep` carries the station choice over so the same station opens.
 */
export function priceReadingsHref(input: { back: string; keep?: URLSearchParams }): string {
  const params = new URLSearchParams();
  for (const key of ['legalEntityId', 'stationId']) {
    const value = input.keep?.get(key);
    if (value) params.set(key, value);
  }
  if (isSafeReturnPath(input.back)) params.set('back', input.back);
  const query = params.toString();
  return query ? `${PRICE_READINGS_PATH}?${query}` : PRICE_READINGS_PATH;
}

/** The page to go back to, read from the address of the meter-reading page. */
export function readReturnPath(search: string): string | null {
  const back = new URLSearchParams(search).get('back') ?? '';
  return isSafeReturnPath(back) ? back : null;
}

/** The words of the way-back link, from where it leads. */
export function returnLabel(path: string): string {
  return path === '/settings' || path.startsWith('/settings?') ? 'Back to Settings' : 'Go back';
}
