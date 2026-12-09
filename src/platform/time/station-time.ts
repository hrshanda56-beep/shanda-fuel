/** The zone used when a station's own zone is missing or unreadable. */
export const FALLBACK_TIME_ZONE = 'Africa/Harare';

function usable(zone: string | null | undefined): string | null {
  if (!zone) return null;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

/**
 * "7 Dec 2026, 17:53" in the station's time zone (else Africa/Harare). A zone name such as
 * "GMT+2" is added only when the station's zone differs from the viewer's own, so nobody
 * mistakes the station's clock for theirs. Only the display changes; times are stored in UTC.
 */
export function formatStationDateTime(
  iso: string,
  stationZone?: string | null,
  viewerZone?: string | null,
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const zone = usable(stationZone) ?? FALLBACK_TIME_ZONE;
  const base = date.toLocaleString('en-GB', {
    timeZone: zone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const viewer =
    viewerZone === undefined
      ? new Intl.DateTimeFormat().resolvedOptions().timeZone
      : (viewerZone ?? '');
  if (!viewer || viewer === zone) return base;
  const name = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'short' })
    .formatToParts(date)
    .find((part) => part.type === 'timeZoneName')?.value;
  return name ? `${base} ${name}` : base;
}
