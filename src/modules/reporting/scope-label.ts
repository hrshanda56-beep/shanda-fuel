/**
 * What the figures on a report page cover. These pages read the report's own station filter (the
 * `stations` link parameter), not the station chosen at the top of the page: with no filter the
 * figures are for every station, otherwise for the named ones.
 */
export const ALL_STATIONS_LABEL = 'All stations';

export function reportScopeLabel(
  stationIds: readonly string[],
  stations: readonly { id: string; name: string }[],
): string {
  if (stationIds.length === 0) return ALL_STATIONS_LABEL;
  const wanted = new Set(stationIds.map((id) => id.toLowerCase()));
  const names = stations
    .filter((station) => wanted.has(station.id.toLowerCase()))
    .map((station) => station.name);
  if (names.length > 0) return names.join(', ');
  return stationIds.length === 1 ? '1 station' : `${stationIds.length} stations`;
}
