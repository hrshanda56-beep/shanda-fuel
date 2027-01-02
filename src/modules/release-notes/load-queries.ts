import 'server-only';

import { sql } from 'drizzle-orm';
import { withTenantTransaction } from '../../platform/db/transaction';
import type { AuthenticatedActorContext } from '../identity';
import { readReleaseNoteContext, releaseNoteScopeQuerySchema } from './queries';

export type CustomerLoad = {
  id: string;
  status: 'RECORDED' | 'CANCELLED';
  loadDate: string;
  deliveryNoteNumber: string;
  customerName: string;
  destination: string;
  supplierName: string | null;
  depotName: string | null;
  sordNumber: string | null;
  fuelName: string;
  litresLoaded: string;
  litresDelivered: string | null;
  transporterName: string | null;
  truckReg: string | null;
  driverName: string | null;
  ratePerLitre: string | null;
  shortsAmount: string | null;
  cancelReason: string | null;
  version: number;
};

export type CustomerLoadScreen = {
  loads: CustomerLoad[];
  suppliers: { id: string; name: string }[];
};

/** The newest 500 customer deliveries of one company. */
export async function getCustomerLoadScreenFromRequest(
  request: Request,
  rawInput: unknown,
  actor?: AuthenticatedActorContext,
): Promise<CustomerLoadScreen> {
  const input = releaseNoteScopeQuerySchema.parse(rawInput);
  const context = await readReleaseNoteContext(request, input, actor);
  return withTenantTransaction(context.authority.transaction, async (transaction) => {
    const loads = await transaction.execute<CustomerLoad>(sql`
      select c.id, c.status, c.load_date::text as "loadDate",
        c.delivery_note_number as "deliveryNoteNumber", c.customer_name as "customerName",
        c.destination, s.legal_name as "supplierName", c.depot_name as "depotName",
        c.sord_number as "sordNumber", p.name as "fuelName",
        c.litres_loaded::text as "litresLoaded", c.litres_delivered::text as "litresDelivered",
        c.transporter_name as "transporterName", c.truck_reg as "truckReg",
        c.driver_name as "driverName", c.rate_per_litre::text as "ratePerLitre",
        c.shorts_amount::text as "shortsAmount", c.cancel_reason as "cancelReason", c.version
      from app.customer_loads c
      join app.products p on p.tenant_id = c.tenant_id and p.id = c.product_id
      left join app.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
      where c.tenant_id = ${context.tenantId} and c.legal_entity_id = ${context.legalEntityId}
      order by c.load_date desc, c.created_at desc limit 500
    `);
    const suppliers = await transaction.execute<{ id: string; name: string }>(sql`
      select id, legal_name as name from app.suppliers
      where tenant_id = ${context.tenantId} and status = 'ACTIVE' and provides_fuel
      order by legal_name
    `);
    return {
      loads: loads.map((row) => ({ ...row, version: Number(row.version) })),
      suppliers: [...suppliers],
    };
  });
}
