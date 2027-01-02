import { z } from 'zod';
import { AppError } from '../../platform/errors';
import { authorize, isPermissionGranted } from '../../platform/security/permissions';
import { getStationProductStock, getTankVariance } from './persistence';
import { sql } from 'drizzle-orm';
import {
  authorizeInventoryCommand,
  resolveInventoryCommandContext,
  withInventoryReadContext,
} from './application';

const queryInput = z.object({
  tenantId: z.string().uuid(),
  stationId: z.string().uuid(),
  tankId: z.string().uuid().optional(),
  productId: z.string().uuid().optional(),
});

export async function queryInventoryStock(input: {
  request: Request;
  tenantId: string;
  stationId: string;
  tankId?: string;
  productId?: string;
}) {
  const parsed = queryInput.parse(input);
  const context = await resolveInventoryCommandContext({
    request: input.request,
    requestedTenantId: parsed.tenantId,
    stationId: parsed.stationId,
  });
  // Context resolution proves tenant/station scope only; stock is management data.
  authorize({
    actor: context.authority.authorization,
    permissionCode: 'inventory.view',
    requestedScope: context.scope,
  });
  if (parsed.tankId) {
    if (parsed.productId) {
      const position = await getTankVariance(context, parsed.tankId);
      if (position.productId !== parsed.productId) {
        throw new AppError('NOT_FOUND', 'The requested tank/product position was not found');
      }
      return [position];
    }
    return [await getTankVariance(context, parsed.tankId)];
  }
  if (!parsed.productId) {
    throw new AppError('VALIDATION_FAILED', 'tankId or productId is required');
  }
  return getStationProductStock(context, parsed.productId);
}

export type DeliverySupplierOption = Readonly<{
  id: string;
  code: string;
  name: string;
  /** Sells fuel. Only these are offered as "who supplied it". */
  providesFuel: boolean;
  /** Carries fuel. Only these are offered as "who brought it". */
  providesTransport: boolean;
}>;

/**
 * Suppliers a delivery may be received from: ACTIVE suppliers of the tenant, id/code/name
 * only. This reference read requires inventory.view; CreateDelivery still enforces
 * inventory.delivery.manage when the delivery is saved. No balances or documents are exposed.
 */
export async function queryDeliverySuppliers(input: {
  request: Request;
  tenantId: string;
  stationId: string;
}): Promise<DeliverySupplierOption[]> {
  const parsed = z
    .object({ tenantId: z.string().uuid(), stationId: z.string().uuid() })
    .parse({ tenantId: input.tenantId, stationId: input.stationId });
  return withInventoryReadContext(
    input.request,
    parsed.tenantId,
    parsed.stationId,
    async (transaction, context) => {
      // Loading the supplier reference list is a read operation.  The delivery command
      // still enforces inventory.delivery.manage (and its step-up) when the user saves;
      // requiring that write permission here made the form silently render an empty list
      // for otherwise authorised inventory viewers.
      authorizeInventoryCommand(context, 'inventory.view');
      const rows = await transaction.execute<{
        id: string;
        code: string;
        legal_name: string;
        provides_fuel: boolean;
        provides_transport: boolean;
      }>(sql`
        select id, code, legal_name, provides_fuel, provides_transport
        from app.suppliers
        where tenant_id = ${context.tenantId} and status = 'ACTIVE'
        order by legal_name, code
      `);
      return rows.map((row) => ({
        id: row.id,
        code: row.code,
        name: row.legal_name,
        providesFuel: row.provides_fuel,
        providesTransport: row.provides_transport,
      }));
    },
  );
}

export type DeliveryTruckOption = Readonly<{
  /** As it is kept on a delivery: the truck, and its trailer when it pulls one. */
  registration: string;
  transporterName: string | null;
}>;

/**
 * Trucks saved for the station's company, to pick from when recording a delivery. Registration and
 * owner only. The same inventory.view read as the suppliers above.
 */
export async function queryDeliveryTrucks(input: {
  request: Request;
  tenantId: string;
  stationId: string;
}): Promise<{ trucks: DeliveryTruckOption[]; mayRecordCustomerLoad: boolean }> {
  const parsed = z
    .object({ tenantId: z.string().uuid(), stationId: z.string().uuid() })
    .parse({ tenantId: input.tenantId, stationId: input.stationId });
  return withInventoryReadContext(
    input.request,
    parsed.tenantId,
    parsed.stationId,
    async (transaction, context) => {
      authorizeInventoryCommand(context, 'inventory.view');
      const rows = await transaction.execute<{
        truck_reg: string;
        trailer_reg: string | null;
        transporter_name: string | null;
      }>(sql`
        select t.truck_reg, t.trailer_reg, t.transporter_name
        from app.release_note_trucks t
        join app.stations s on s.tenant_id = t.tenant_id and s.legal_entity_id = t.legal_entity_id
        where t.tenant_id = ${context.tenantId} and s.id = ${context.stationId}
          and t.status = 'ACTIVE'
        order by t.truck_reg
        limit 500
      `);
      return {
        trucks: rows.map((row) => ({
          registration: row.trailer_reg ? `${row.truck_reg} + ${row.trailer_reg}` : row.truck_reg,
          transporterName: row.transporter_name,
        })),
        // Whether to offer "straight to a customer", which is recorded under Logistics.
        mayRecordCustomerLoad: isPermissionGranted({
          actor: context.authority.authorization,
          permissionCode: 'release_note.create',
          requestedScope: context.scope,
        }),
      };
    },
  );
}
