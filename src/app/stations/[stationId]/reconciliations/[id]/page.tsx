import { lookupId } from '@/platform/validation/uuid';
import { AuthorizedAppShell as AppShell } from '@/design-system/authorized-app-shell';
import { stationReconciliationsPath } from '@/app/stations/navigation';
import { DailyOperationsContextRequired } from '@/modules/forecourt/ui/daily-operations-workspace';
import {
  ProductionReconciliationWorkflow,
  type ProductionReconciliationContext,
} from '@/modules/forecourt/ui/production-reconciliation-workflow';

export const metadata = { title: 'Reconciliation' };

export default async function ReconciliationPage({
  params,
  searchParams,
}: {
  params: Promise<{ stationId: string; id: string }>;
  searchParams?: Promise<{
    tenantId?: string;
    businessDayId?: string;
    shiftId?: string;
  }>;
}) {
  const { stationId, id } = await params;
  const search = (await searchParams) ?? {};
  const productionContext: ProductionReconciliationContext | undefined =
    search.tenantId && search.businessDayId && search.shiftId
      ? {
          tenantId: search.tenantId,
          stationId: lookupId(stationId),
          businessDayId: search.businessDayId,
          shiftId: search.shiftId,
          reconciliationId: lookupId(id),
        }
      : undefined;
  return (
    <AppShell
      breadcrumbs={[
        {
          label: 'Reconciliations',
          href: stationReconciliationsPath(stationId, search.tenantId),
        },
        { label: 'Morning shift' },
      ]}
    >
      {productionContext ? (
        <ProductionReconciliationWorkflow context={productionContext} role="SUPERVISOR" />
      ) : (
        <DailyOperationsContextRequired />
      )}
    </AppShell>
  );
}
