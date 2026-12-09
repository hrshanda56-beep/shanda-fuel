import 'server-only';

import type { AvailableContext } from '@/modules/context/contracts';
import { buildActionCenter } from '@/modules/approvals/action-center-model';
import { loadActionCenterFacts } from '@/modules/approvals/action-center';
import { requireAuthenticatedActor } from '@/modules/identity';
import { withRequestReadScope } from '@/platform/security/request-read-scope';

import type { AttentionRow } from './today-overview-model';

export type WorkItemRow = AttentionRow & {
  needsAction: boolean;
  /** The text without any station name in front of it. */
  plainTitle: string;
  /** Whose item this is: the station's name, or "All stations" when it is the company's. */
  scope: string;
};

export const ALL_STATIONS_SCOPE = 'All stations';

/**
 * Approvals, banking and payables waiting for a person, from the same list the Finance page
 * shows, so "Needs attention" never says all clear while a report waits for approval. With no
 * station chosen it looks at every live station of the company and names the station.
 */
export async function loadWorkItems(
  request: Request,
  scope: { tenantId: string; legalEntityId?: string; stationId?: string },
  available?: AvailableContext,
): Promise<{ items: WorkItemRow[]; unavailable: boolean }> {
  const entities =
    available?.organisations
      .find((organisation) => organisation.id === scope.tenantId)
      ?.legalEntities.filter(
        (entity) => !scope.legalEntityId || entity.id === scope.legalEntityId,
      ) ?? [];
  const chosenStationName = scope.stationId
    ? (entities
        .flatMap((entity) => entity.stations)
        .find((station) => station.id === scope.stationId)?.name ?? null)
    : null;
  const targets = scope.stationId
    ? [
        {
          legalEntityId: scope.legalEntityId,
          stationId: scope.stationId,
          name: null as string | null,
          stationName: chosenStationName,
        },
      ]
    : entities.flatMap((entity) =>
        entity.stations
          .filter((station) => station.status !== 'ONBOARDING')
          .map((station) => ({
            legalEntityId: entity.id,
            stationId: station.id,
            name: station.name as string | null,
            stationName: station.name as string | null,
          })),
      );
  if (targets.length === 0) return { items: [], unavailable: false };
  try {
    const actor = await requireAuthenticatedActor(request);
    // One read scope for every station, so reads that do not depend on the station run once.
    const results = await withRequestReadScope(() =>
      Promise.all(
        targets.map(async (target) => {
          const center = buildActionCenter(
            await loadActionCenterFacts(
              request,
              {
                organisationId: scope.tenantId,
                ...(target.legalEntityId ? { legalEntityId: target.legalEntityId } : {}),
                stationId: target.stationId,
                allStations: false,
              },
              actor,
            ),
          );
          return {
            unavailable: center.unavailable.length > 0,
            items: center.items
              .filter((item) => item.area !== 'Operations')
              .map((item) => {
                // What a company owes or is owed is the same whichever station is asked.
                const shared = item.area === 'Payables' || item.area === 'Receivables';
                // Shorter wording for the dashboard; other screens keep the full sentence.
                const shortTitle = item.title
                  .replace(
                    / falls due to suppliers in the next (\d+) days/,
                    ' due to suppliers in $1 days',
                  )
                  .replace(' falls due to suppliers today', ' due to suppliers today')
                  .replace(' collected but not yet banked', ' not yet banked')
                  .replace(/ is waiting for approval$/, ' needs approval');
                return {
                  id: shared ? `work-${item.id}` : `work-${target.stationId}-${item.id}`,
                  title: target.name && !shared ? `${target.name}: ${shortTitle}` : shortTitle,
                  detail: item.detail,
                  href: item.href,
                  plainTitle: shortTitle,
                  scope: shared ? ALL_STATIONS_SCOPE : (target.stationName ?? ALL_STATIONS_SCOPE),
                  needsAction: item.tone === 'attention',
                };
              }),
          };
        }),
      ),
    );
    // Each station's list is already most-urgent-first; merge them so one station's
    // information-only items cannot push another station's approval out of view.
    const all = [
      ...new Map(results.flatMap((result) => result.items).map((item) => [item.id, item])).values(),
    ].sort((a, b) => Number(b.needsAction) - Number(a.needsAction));
    return { items: all, unavailable: results.some((result) => result.unavailable) };
  } catch {
    return { items: [], unavailable: true };
  }
}
