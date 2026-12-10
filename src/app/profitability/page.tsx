import { ServerDataPage, type PageSearch } from '@/modules/context/server-page';
import { ContextRequiredState } from '@/design-system/primitives';
import { isAccessRefusal } from '@/platform/errors';
import { getManagementReportFromRequest } from '@/modules/reporting/queries';
import { parseReportFilters, resolveReportFilters } from '@/modules/reporting/filters';
import { businessToday } from '@/modules/reporting/period';
import { reportScopeLabel } from '@/modules/reporting/scope-label';
import { ProfitWorkspace } from '@/modules/profitability/ui/profit-workspace';

export const metadata = { title: 'Profits' };
export const dynamic = 'force-dynamic';

function messageFor(error: unknown): string {
  if (isAccessRefusal(error))
    return 'You do not have access to profit figures for these stations. Ask the owner to give you access to reports.';
  return 'Something went wrong while adding up the figures. Nothing has been changed. Try again in a moment.';
}

export default async function Page({ searchParams }: { searchParams: Promise<PageSearch> }) {
  const search = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) params.set(key, first);
  }
  return (
    <ServerDataPage
      pathname="/profitability"
      search={search}
      shell={{ pageSubtitle: 'How much money the business made, by day and by month' }}
      fallback={
        <ContextRequiredState
          title="Choose a work context"
          message="Use the selector above to choose an organisation."
        />
      }
      load={async (request, resolution) => {
        const current = resolution.current;
        if (!current) return null;
        const tenantId = current.organisationId;
        const filters = parseReportFilters(params);
        const range = resolveReportFilters(filters, businessToday());
        const stations =
          resolution.available.organisations
            .find((organisation) => organisation.id === tenantId)
            ?.legalEntities.flatMap((entity) => entity.stations) ?? [];
        // The figures follow the report's own station filter, not the station chosen at the top.
        const scopeLabel = reportScopeLabel(filters.stationIds, stations);
        const base = { tenantId, current, report: null, error: null, badRange: false, scopeLabel };
        if (!range) return { ...base, badRange: true };
        try {
          const report = await getManagementReportFromRequest(request, {
            tenantId,
            stationIds: filters.stationIds.join(','),
            fromDate: range.fromDate,
            toDate: range.toDate,
          });
          return { ...base, report };
        } catch (error) {
          return { ...base, error: messageFor(error), restricted: isAccessRefusal(error) };
        }
      }}
      render={(data) =>
        data ? (
          <ProfitWorkspace key={JSON.stringify([data.tenantId, search])} initial={data} />
        ) : (
          <ContextRequiredState
            title="Choose a work context"
            message="Use the selector above to choose an authorized context."
          />
        )
      }
    />
  );
}
