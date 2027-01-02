import 'server-only';

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AppError } from '../../platform/errors';
import {
  OVER_LOADED_MESSAGE,
  TRANSPORTER_MESSAGE,
  deliveredOverLoaded,
  transportProblems,
} from '../deliveries/transport';
import type { ReleaseNoteContext, ReleaseNoteTransaction } from './application';
import type { ReleaseNoteCommandInput } from './contracts';

type Tx = ReleaseNoteTransaction;
type Ctx = ReleaseNoteContext;

const actorId = (context: Ctx): string => context.authority.membership.membershipId;

/** More cannot arrive than was loaded, and a price needs someone to be paid. */
function assertTransport(
  delivered: string | null | undefined,
  loaded: string,
  rate: string | null | undefined,
  transporter: string | null | undefined,
  shorts: string | null | undefined,
) {
  if (delivered && deliveredOverLoaded(delivered, loaded)) {
    throw new AppError('VALIDATION_FAILED', OVER_LOADED_MESSAGE);
  }
  if (rate && !transporter) throw new AppError('VALIDATION_FAILED', TRANSPORTER_MESSAGE);
  const problem = transportProblems(rate ?? '', shorts ?? '', delivered ?? null).shorts;
  if (problem) throw new AppError('VALIDATION_FAILED', problem);
}

async function assertKnown(tx: Tx, query: ReturnType<typeof sql>, message: string) {
  if ((await tx.execute(query)).length === 0) throw new AppError('VALIDATION_FAILED', message);
}

/** A load sent from the depot straight to a customer. It never touches a station's stock. */
export async function recordCustomerLoadInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'RecordCustomerLoad'>,
) {
  assertTransport(
    input.litresDelivered,
    input.litresLoaded,
    input.ratePerLitre,
    input.transporterName,
    input.shortsAmount,
  );
  await assertKnown(
    tx,
    sql`select 1 from app.products where tenant_id = ${ctx.tenantId} and id = ${input.productId}`,
    'That fuel does not exist',
  );
  if (input.customerId) {
    await assertKnown(
      tx,
      sql`select 1 from app.customers where tenant_id = ${ctx.tenantId} and id = ${input.customerId}`,
      'That customer does not exist',
    );
  }
  if (input.supplierId) {
    await assertKnown(
      tx,
      sql`select 1 from app.suppliers where tenant_id = ${ctx.tenantId} and id = ${input.supplierId}`,
      'That supplier does not exist',
    );
  }
  const taken = await tx.execute(sql`
    select 1 from app.customer_loads
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId}
      and status = 'RECORDED'
      and upper(replace(delivery_note_number, ' ', ''))
        = upper(replace(${input.deliveryNoteNumber}, ' ', ''))
  `);
  if (taken.length > 0) {
    throw new AppError('CONFLICT', 'That delivery note number is already recorded');
  }
  const loadId = randomUUID();
  await tx.execute(sql`
    insert into app.customer_loads (
      id, tenant_id, legal_entity_id, load_date, delivery_note_number, customer_id, customer_name,
      destination, supplier_id, depot_name, sord_number, product_id, litres_loaded,
      litres_delivered, transporter_name, truck_reg, driver_name, rate_per_litre, shorts_amount,
      created_by
    ) values (
      ${loadId}, ${ctx.tenantId}, ${ctx.legalEntityId}, ${input.loadDate},
      ${input.deliveryNoteNumber}, ${input.customerId ?? null}, ${input.customerName},
      ${input.destination}, ${input.supplierId ?? null}, ${input.depotName ?? null},
      ${input.sordNumber ?? null}, ${input.productId}, ${input.litresLoaded},
      ${input.litresDelivered ?? null}, ${input.transporterName ?? null},
      ${input.truckReg ?? null}, ${input.driverName ?? null}, ${input.ratePerLitre ?? null},
      ${input.shortsAmount ?? null}, ${actorId(ctx)}
    )
  `);
  return { loadId, deliveryNoteNumber: input.deliveryNoteNumber };
}

async function lockLoad(tx: Tx, ctx: Ctx, loadId: string, expectedVersion: number) {
  const rows = await tx.execute<{
    status: string;
    version: number;
    delivery_note_number: string;
    litres_loaded: string;
    transporter_name: string | null;
  }>(sql`
    select status, version, delivery_note_number, litres_loaded::text as litres_loaded,
      transporter_name
    from app.customer_loads
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId}
      and id = ${loadId}
    for update
  `);
  const load = rows[0];
  if (!load) throw new AppError('NOT_FOUND', 'That customer delivery does not exist');
  if (Number(load.version) !== expectedVersion) {
    throw new AppError('CONFLICT', 'It changed since it was opened; reload and try again');
  }
  if (load.status === 'CANCELLED') {
    throw new AppError('CONFLICT', 'That customer delivery is already cancelled');
  }
  return load;
}

/** Fills in what arrived and what the transporter is paid, often known only later. */
export async function setCustomerLoadTransportInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'SetCustomerLoadTransport'>,
) {
  const load = await lockLoad(tx, ctx, input.loadId, input.expectedVersion);
  const transporter = load.transporter_name ?? input.transporterName ?? null;
  assertTransport(
    input.litresDelivered,
    load.litres_loaded,
    input.ratePerLitre,
    transporter,
    input.shortsAmount,
  );
  await tx.execute(sql`
    update app.customer_loads set litres_delivered = ${input.litresDelivered},
      transporter_name = ${transporter},
      rate_per_litre = ${input.ratePerLitre}, shorts_amount = ${input.shortsAmount}, version = version + 1
    where tenant_id = ${ctx.tenantId} and id = ${input.loadId}
  `);
  return { loadId: input.loadId, deliveryNoteNumber: load.delivery_note_number };
}

export async function cancelCustomerLoadInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'CancelCustomerLoad'>,
) {
  const load = await lockLoad(tx, ctx, input.loadId, input.expectedVersion);
  await tx.execute(sql`
    update app.customer_loads set status = 'CANCELLED', cancelled_at = now(),
      cancelled_by = ${actorId(ctx)}, cancel_reason = ${input.reason}, version = version + 1
    where tenant_id = ${ctx.tenantId} and id = ${input.loadId}
  `);
  return { loadId: input.loadId, deliveryNoteNumber: load.delivery_note_number };
}
