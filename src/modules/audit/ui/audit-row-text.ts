import { formatStationDateTime } from '@/platform/time/station-time';

import type { AuditItem } from '../audit-view';

/**
 * The grey line under an Activity log entry: area, who, and when. The time is always shown on
 * the station's clock (Africa/Harare when the station's zone is missing), never in UTC.
 */
export function auditMetaLine(
  item: Pick<AuditItem, 'occurredAt' | 'who'>,
  areaName: string,
  stationZone?: string | null,
  viewerZone?: string | null,
): string {
  return [
    areaName,
    `by ${item.who}`,
    formatStationDateTime(item.occurredAt, stationZone, viewerZone),
  ]
    .filter(Boolean)
    .join(' · ');
}
