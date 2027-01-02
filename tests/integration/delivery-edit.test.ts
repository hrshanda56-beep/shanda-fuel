import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres, { type Sql } from 'postgres';
import { createQa1ScenarioContext, QA1_TIMES, type Qa1ScenarioContext } from './qa1/fixture';
import {
  confirmDelivery,
  createDelivery,
  deliveryDetail,
  inventory,
  postOpeningPosition,
  supplier,
} from './qa1/commands';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for delivery edit tests.');
let client: Sql;

const hoursAfterOpening = (hours: number) =>
  new Date(Date.parse(QA1_TIMES.opening) + hours * 3_600_000).toISOString();

async function createSupplier(ctx: Qa1ScenarioContext, key: string, name: string): Promise<string> {
  const created = await supplier(
    ctx,
    {
      commandType: 'CreateSupplier',
      tenantId: ctx.tenantId,
      legalEntityId: ctx.legalEntityId,
      code: `ED-${key}-${ctx.runId.slice(0, 6)}`,
      legalName: name,
    },
    `edit-supplier-${key}`,
  );
  return created.body.supplierId as string;
}

function update(ctx: Qa1ScenarioContext, key: string, deliveryId: string, extra: object = {}) {
  return inventory(
    ctx,
    {
      commandType: 'UpdateDelivery',
      tenantId: ctx.tenantId,
      stationId: ctx.stationId,
      deliveryId,
      tankId: ctx.tankId,
      noteQuantityLitres: '500',
      actualQuantityLitres: '500',
      deliveredAt: hoursAfterOpening(3),
      noPoReason: 'EMERGENCY_PURCHASE',
      ...extra,
    },
    key,
  );
}

function cancel(
  ctx: Qa1ScenarioContext,
  key: string,
  deliveryId: string,
  actor: 'admin' | 'supervisor' = 'admin',
) {
  return deliveryDetail(
    ctx,
    {
      commandType: 'CancelDelivery',
      tenantId: ctx.tenantId,
      stationId: ctx.stationId,
      deliveryId,
      reason: 'Entered by mistake',
    },
    key,
    actor,
  );
}

describe('editing a draft delivery (PostgreSQL)', { timeout: 120_000 }, () => {
  beforeAll(() => {
    process.env.APP_ENV ??= 'test';
    process.env.APP_URL ??= 'http://127.0.0.1:3000';
    process.env.AUDIT_SIGNING_KEY_ID ??= 'integration-delivery-edit-key';
    process.env.AUDIT_SIGNING_KEY ??= 'integration-delivery-edit-secret';
    client = postgres(databaseUrl!, { max: 1, prepare: false });
  });
  afterAll(async () => client?.end());

  it('changes the details and keeps the one allocation in step with the litres received', async () => {
    const ctx = await createQa1ScenarioContext(client, 'edit-draft');
    await postOpeningPosition(client, ctx, 'edit-draft-opening', '1000.000', '1000.0000');
    const supplierA = await createSupplier(ctx, 'a', 'Supplier A');
    const supplierB = await createSupplier(ctx, 'b', 'Supplier B');
    const delivery = await createDelivery(ctx, 'edit-draft', {
      quantityLitres: '500.000',
      deliveredAt: hoursAfterOpening(3),
      supplierId: supplierA,
    });

    const changed = await update(ctx, 'edit-draft-update', delivery.deliveryId, {
      supplierId: supplierB,
      deliveryNoteNumber: 'EDITED-NOTE-1',
      noteQuantityLitres: '520',
      actualQuantityLitres: '510.5',
      varianceCause: 'TEMPERATURE',
      transporter: 'Moyo Haulage',
      truckRegistration: 'ABC 1234',
    });
    expect(changed.response.status, JSON.stringify(changed.body)).toBe(200);

    const [row] = await client<
      {
        supplier_id: string;
        delivery_note_number: string;
        note: string;
        actual: string;
        shortage: string;
        transporter: string;
        allocated: string;
      }[]
    >`
      select d.supplier_id, d.delivery_note_number,
        d.note_quantity_litres::text as note, d.actual_quantity_litres::text as actual,
        d.shortage_excess_litres::text as shortage, d.transporter,
        (select sum(quantity_litres)::text from app.fuel_delivery_allocations a
          where a.delivery_id = d.id) as allocated
      from app.fuel_deliveries d where d.id = ${delivery.deliveryId}
    `;
    expect(row!.supplier_id).toBe(supplierB);
    expect(row!.delivery_note_number).toBe('EDITED-NOTE-1');
    expect(Number(row!.note)).toBe(520);
    expect(Number(row!.actual)).toBe(510.5);
    expect(Number(row!.shortage)).toBe(-9.5);
    expect(row!.transporter).toBe('Moyo Haulage');
    // The allocation moved with the litres, so the delivery can still be confirmed.
    expect(Number(row!.allocated)).toBe(510.5);
    await confirmDelivery(ctx, delivery.deliveryId, 'edit-draft-confirm');
  });

  it('refuses a note number another delivery already uses, naming it', async () => {
    const ctx = await createQa1ScenarioContext(client, 'edit-dup');
    await postOpeningPosition(client, ctx, 'edit-dup-opening', '1000.000', '1000.0000');
    const supplierId = await createSupplier(ctx, 'dup', 'Supplier D');
    const first = await createDelivery(ctx, 'edit-dup-1', {
      quantityLitres: '100.000',
      deliveredAt: hoursAfterOpening(2),
      supplierId,
    });
    const second = await createDelivery(ctx, 'edit-dup-2', {
      quantityLitres: '100.000',
      deliveredAt: hoursAfterOpening(3),
      supplierId,
    });
    const clash = await update(ctx, 'edit-dup-update', second.deliveryId, {
      supplierId,
      deliveryNoteNumber: 'QA1-DN-edit-dup-1',
      noteQuantityLitres: '100',
      actualQuantityLitres: '100',
    });
    expect(first.deliveryId).not.toBe(second.deliveryId);
    expect(clash.response.status, JSON.stringify(clash.body)).toBe(409);
    expect(JSON.stringify(clash.body)).toContain('QA1-DN-edit-dup-1');
  });

  it('refuses to change a delivery once it is confirmed', async () => {
    const ctx = await createQa1ScenarioContext(client, 'edit-locked');
    await postOpeningPosition(client, ctx, 'edit-locked-opening', '1000.000', '1000.0000');
    const supplierId = await createSupplier(ctx, 'lock', 'Supplier L');
    const delivery = await createDelivery(ctx, 'edit-locked', {
      quantityLitres: '500.000',
      deliveredAt: hoursAfterOpening(3),
      supplierId,
    });
    await confirmDelivery(ctx, delivery.deliveryId, 'edit-locked-confirm');
    const attempt = await update(ctx, 'edit-locked-update', delivery.deliveryId, {
      supplierId,
      deliveryNoteNumber: 'SNEAKY-EDIT',
      noteQuantityLitres: '500',
      actualQuantityLitres: '400',
    });
    expect(attempt.response.status, JSON.stringify(attempt.body)).toBe(409);
    expect(JSON.stringify(attempt.body)).toContain('already confirmed or cancelled');
  });

  it('lets an administrator cancel an unconfirmed delivery and frees its note number', async () => {
    const ctx = await createQa1ScenarioContext(client, 'edit-cancel');
    await postOpeningPosition(client, ctx, 'edit-cancel-opening', '1000.000', '1000.0000');
    const supplierId = await createSupplier(ctx, 'can', 'Supplier C');
    const enter = (key: string) =>
      createDelivery(ctx, key, {
        quantityLitres: '100.000',
        deliveredAt: hoursAfterOpening(2),
        supplierId,
      });
    const first = await enter('edit-cancel');

    const refused = await cancel(ctx, 'edit-cancel-sup', first.deliveryId, 'supervisor');
    expect(refused.response.status, JSON.stringify(refused.body)).toBe(403);

    const cancelled = await cancel(ctx, 'edit-cancel-run', first.deliveryId);
    expect(cancelled.response.status, JSON.stringify(cancelled.body)).toBe(200);
    const again = await cancel(ctx, 'edit-cancel-again', first.deliveryId);
    expect(again.response.status, JSON.stringify(again.body)).toBe(409);

    // The same delivery note can be entered again, and cancelled again.
    const second = await enter('edit-cancel-2');
    await client`
      update app.fuel_deliveries set delivery_note_number = 'QA1-DN-edit-cancel'
      where id = ${second.deliveryId}
    `;
    const twice = await cancel(ctx, 'edit-cancel-twice', second.deliveryId);
    expect(twice.response.status, JSON.stringify(twice.body)).toBe(200);
    const rows = await client<{ status: string; delivery_note_number: string }[]>`
      select status, delivery_note_number from app.fuel_deliveries
      where id in ${client([first.deliveryId, second.deliveryId])}
      order by delivery_note_number collate "C"
    `;
    expect(rows.map((row) => [row.status, row.delivery_note_number])).toEqual([
      ['CANCELLED', 'QA1-DN-edit-cancel (cancelled 2)'],
      ['CANCELLED', 'QA1-DN-edit-cancel (cancelled)'],
    ]);
  });

  it('refuses to cancel a confirmed delivery', async () => {
    const ctx = await createQa1ScenarioContext(client, 'edit-cancel-done');
    await postOpeningPosition(client, ctx, 'edit-cancel-done-opening', '1000.000', '1000.0000');
    const supplierId = await createSupplier(ctx, 'cd', 'Supplier K');
    const delivery = await createDelivery(ctx, 'edit-cancel-done', {
      quantityLitres: '100.000',
      deliveredAt: hoursAfterOpening(2),
      supplierId,
    });
    await confirmDelivery(ctx, delivery.deliveryId, 'edit-cancel-done-confirm');
    const attempt = await cancel(ctx, 'edit-cancel-done-run', delivery.deliveryId);
    expect(attempt.response.status, JSON.stringify(attempt.body)).toBe(409);
    expect(JSON.stringify(attempt.body)).toContain('its fuel is in the tank');
  });

  it('records a transport price before and after confirmation, and reports the charge', async () => {
    const ctx = await createQa1ScenarioContext(client, 'edit-price');
    await postOpeningPosition(client, ctx, 'edit-price-opening', '1000.000', '1000.0000');
    const supplierId = await createSupplier(ctx, 'price', 'Supplier P');
    const delivery = await createDelivery(ctx, 'edit-price', {
      quantityLitres: '400.000',
      deliveredAt: hoursAfterOpening(2),
      supplierId,
    });
    const price = (key: string, ratePerLitre: string | null, transporterName?: string) =>
      deliveryDetail(
        ctx,
        {
          commandType: 'SetDeliveryTransportPrice',
          tenantId: ctx.tenantId,
          stationId: ctx.stationId,
          deliveryId: delivery.deliveryId,
          ratePerLitre,
          ...(transporterName ? { transporterName } : {}),
        },
        key,
        'supervisor',
      );

    const zero = await price('edit-price-zero', '0');
    expect(zero.response.status, JSON.stringify(zero.body)).toBe(400);
    // This delivery records no transporter, so there is nobody to pay until one is named.
    const nobody = await price('edit-price-nobody', '0.05');
    expect(nobody.response.status, JSON.stringify(nobody.body)).toBe(400);
    expect(JSON.stringify(nobody.body)).toContain('who the transporter is');
    const first = await price('edit-price-1', '0.05', 'GGT');
    expect(first.response.status, JSON.stringify(first.body)).toBe(200);
    await confirmDelivery(ctx, delivery.deliveryId, 'edit-price-confirm');
    // The price is often agreed after the fuel is already in the tank.
    const changed = await price('edit-price-2', '0.033333');
    expect(changed.response.status, JSON.stringify(changed.body)).toBe(200);
    const rows = await client<
      { rate: string; shorts_amount: string | null; transporter_name: string }[]
    >`
      select rate_per_litre::text as rate, shorts_amount::text as shorts_amount, transporter_name
      from app.delivery_transport_prices
      where delivery_id = ${delivery.deliveryId}
    `;
    // A screen that read the price before this change cannot overwrite it.
    const stale = await deliveryDetail(
      ctx,
      {
        commandType: 'SetDeliveryTransportPrice',
        tenantId: ctx.tenantId,
        stationId: ctx.stationId,
        deliveryId: delivery.deliveryId,
        ratePerLitre: '0.07',
        expectedUpdatedAt: null,
      },
      'edit-price-stale',
      'supervisor',
    );
    expect(stale.response.status, JSON.stringify(stale.body)).toBe(409);
    // The name given with the first price is still there after the price changed.
    expect([...rows]).toEqual([{ rate: '0.033333', shorts_amount: null, transporter_name: 'GGT' }]);
  });

  it('refuses an edit that would leave shorts above the charge, or nobody to pay', async () => {
    const ctx = await createQa1ScenarioContext(client, 'edit-shorts');
    await postOpeningPosition(client, ctx, 'edit-shorts-opening', '1000.000', '1000.0000');
    const supplierId = await createSupplier(ctx, 'shorts', 'Supplier S');
    const delivery = await createDelivery(ctx, 'edit-shorts', {
      quantityLitres: '500.000',
      deliveredAt: hoursAfterOpening(2),
      supplierId,
    });
    const priced = await deliveryDetail(
      ctx,
      {
        commandType: 'SetDeliveryTransportPrice',
        tenantId: ctx.tenantId,
        stationId: ctx.stationId,
        deliveryId: delivery.deliveryId,
        ratePerLitre: '0.1',
        shortsAmount: '45',
        transporterName: 'GGT',
      },
      'edit-shorts-price',
      'supervisor',
    );
    expect(priced.response.status, JSON.stringify(priced.body)).toBe(200);
    const edit = (key: string, litres: string) =>
      update(ctx, key, delivery.deliveryId, {
        supplierId,
        deliveryNoteNumber: 'SHORTS-1',
        actualQuantityLitres: litres,
        transporter: 'GGT',
        varianceCause: 'OTHER',
        varianceNote: 'Checking the shorts guard',
      });
    // 400 litres × 0.1 = 40, less than the 45 already taken off.
    const refused = await edit('edit-shorts-low', '400');
    expect(refused.response.status, JSON.stringify(refused.body)).toBe(409);
    expect(JSON.stringify(refused.body)).toContain('Change the shorts first');
    const allowed = await edit('edit-shorts-ok', '480');
    expect(allowed.response.status, JSON.stringify(allowed.body)).toBe(200);
  });
});
