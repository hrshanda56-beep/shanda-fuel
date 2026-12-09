import { lookupId } from '@/platform/validation/uuid';
import { AuthorizedAppShell as AppShell } from '@/design-system/authorized-app-shell';
import { stationReconciliationsPath } from '@/app/stations/navigation';
import { DailyOperationsContextRequired } from '@/modules/forecourt/ui/daily-operations-workspace';
import {
  ProductionReconciliationWorkflow,
  type ProductionReconciliationContext,
} from '@/modules/forecourt/ui/production-reconciliation-workflow';

export const metadata = { title: 'New reconciliation' };

export default async function NewReconciliationPage({
  params,
  searchParams,
}: {
  params: Promise<{ stationId: string }>;
  searchParams?: Promise<{
    tenantId?: string;
    businessDayId?: string;
    shiftId?: string;
    reconciliationId?: string;
  }>;
}) {
  const { stationId } = await params;
  const search = (await searchParams) ?? {};
  const productionContext: ProductionReconciliationContext | undefined =
    search.tenantId && search.businessDayId && search.shiftId && search.reconciliationId
      ? {
          tenantId: search.tenantId,
          stationId: lookupId(stationId),
          businessDayId: search.businessDayId,
          shiftId: search.shiftId,
          reconciliationId: search.reconciliationId,
        }
      : undefined;
  return (
    <AppShell
      breadcrumbs={[
        {
          label: 'Reconciliations',
          href: stationReconciliationsPath(stationId, search.tenantId),
        },
        { label: 'New' },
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
