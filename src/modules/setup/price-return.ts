/**
 * "Set price" on a day being recorded sends the person to the price form with the day to start
 * the price on and the page to come back to. Pure, so the rules are tested without a screen.
 */
export type PriceReturn = {
  /** The station day (YYYY-MM-DD) the price should start on, or null. */
  startsOn: string | null;
  /** A page on this site to go back to once the price is saved, or null. */
  back: string | null;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar day written YYYY-MM-DD. */
export function isRealDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

/** Only a path on this site: it starts with one slash and carries no address of its own. */
export function isSafeBackPath(value: string): boolean {
  return value.startsWith('/') && !value.startsWith('//') && !value.includes('\\');
}

export function readPriceReturn(search: string): PriceReturn {
  const params = new URLSearchParams(search);
  const day = params.get('startsOn') ?? '';
  const back = params.get('back') ?? '';
  return {
    startsOn: isRealDay(day) ? day : null,
    back: isSafeBackPath(back) ? back : null,
  };
}

/** The address of the price form for one station, optionally for one day and a way back. */
export function priceFormHref(input: {
  stationId: string;
  startsOn?: string;
  back?: string;
}): string {
  const params = new URLSearchParams({ tab: 'stations', setup: input.stationId, focus: 'prices' });
  if (input.startsOn && isRealDay(input.startsOn)) params.set('startsOn', input.startsOn);
  if (input.back && isSafeBackPath(input.back)) params.set('back', input.back);
  return `/settings?${params.toString()}`;
}
