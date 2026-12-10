import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres, { type Sql } from 'postgres';
import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/postgres-js';
import { AppError } from '../../src/platform/errors';
import { withPlainStockError } from '../../src/modules/forecourt/production-reconciliation';

/**
 * Approving a day posts the sales out of the tank. When the tank has no opening stock the system
 * refusal is replaced by one plain sentence that says what to do. Synthetic data, new ids.
 */
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for approve stock message tests.');

const ids = {
  tenant: randomUUID(),
  legal: randomUUID(),
  station: randomUUID(),
  user: randomUUID(),
  membership: randomUUID(),
  product: randomUUID(),
  tank: randomUUID(),
};
let client: Sql;
let db: never;

const refuse =
  (message: string, code: 'INVARIANT_VIOLATION' | 'CONFLICT' = 'INVARIANT_VIOLATION') =>
  async () => {
    throw new AppError(code, message);
  };
const where = (businessDate: string) => ({
  tenantId: ids.tenant,
  stationId: ids.station,
  tankId: ids.tank,
  businessDate,
});

describe('approval stopped by missing stock (PostgreSQL)', () => {
  beforeAll(async () => {
    client = postgres(databaseUrl!, { max: 2, prepare: false });
    db = drizzle(client) as never;
    await client.unsafe(`
      insert into app.tenants (id, name, slug) values ('${ids.tenant}', 'Stock Message Tenant', 'stock-msg-${ids.tenant.slice(0, 8)}');
      insert into app.users (id, name, email) values ('${ids.user}', 'Stock Message User', 'stock-msg-${ids.user}@example.test');
      insert into app.memberships (id, tenant_id, identity_id, status) values ('${ids.membership}', '${ids.tenant}', '${ids.user}', 'ACTIVE');
      insert into app.legal_entities (id, tenant_id, legal_name) values ('${ids.legal}', '${ids.tenant}', 'Stock Message Legal');
      insert into app.stations (id, tenant_id, legal_entity_id, code, name, status, timezone) values ('${ids.station}', '${ids.tenant}', '${ids.legal}', 'STKMSG', 'Stock Message Station', 'ACTIVE', 'Africa/Harare');
      insert into app.products (id, tenant_id, code, name) values ('${ids.product}', '${ids.tenant}', 'STKMSG-DSL', 'Stock Message Diesel');
      insert into app.tanks (id, tenant_id, station_id, code, product_id, capacity_litres, acceptable_variance_litres, created_by, updated_by)
        values ('${ids.tank}', '${ids.tenant}', '${ids.station}', 'T1', '${ids.product}', 20000, 25, '${ids.membership}', '${ids.membership}');
    `);
  });

  afterAll(async () => client?.end());

  it('says there is no opening stock when the tank has none', async () => {
    await expect(
      withPlainStockError(
        db,
        where('2026-01-15'),
        refuse('That would create negative stock: the tank would hold less than zero litres'),
      ),
    ).rejects.toMatchObject({
      code: 'INVARIANT_VIOLATION',
      message:
        'This tank has no opening stock before this date. Record opening stock dated on or before 15 Jan 2026, then approve again.',
    });
  });

  it('gives the same plain sentence when the cost record has no opening balance', async () => {
    for (const message of ['The requested tank has no opening balance']) {
      await expect(
        withPlainStockError(db, where('2026-01-15'), refuse(message, 'CONFLICT')),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message: expect.stringMatching(/no opening stock/),
      });
    }
  });

  it('still says there is no opening stock when the only opening is dated after the day', async () => {
    await client.unsafe(`
      insert into app.inventory_movements
        (id, tenant_id, station_id, tank_id, product_id, movement_type, quantity_litres, effective_at, business_date, source_type, source_id, actor_membership_id)
      values ('${randomUUID()}', '${ids.tenant}', '${ids.station}', '${ids.tank}', '${ids.product}', 'OPENING_BALANCE', 1000, '2026-02-01T05:00:00Z', '2026-02-01', 'CUTOVER', '${randomUUID()}', '${ids.membership}')
    `);
    await expect(
      withPlainStockError(db, where('2026-01-15'), refuse('would create negative stock')),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/no opening stock before this date/),
    });
  });

  it('says the stock is not enough when an opening stock exists on or before the day', async () => {
    await expect(
      withPlainStockError(db, where('2026-02-10'), refuse('would create negative stock')),
    ).rejects.toMatchObject({
      code: 'INVARIANT_VIOLATION',
      message: expect.stringMatching(/does not hold enough stock for the fuel sold on 10 Feb 2026/),
    });
  });

  it('leaves an unvalued stream (stock but no cost) to its own message', async () => {
    const unvalued = new AppError(
      'CONFLICT',
      'A sale cannot be costed while the inventory stream is UNVALUED',
    );
    await expect(
      withPlainStockError(db, where('2026-02-10'), async () => {
        throw unvalued;
      }),
    ).rejects.toBe(unvalued);
  });

  it('leaves every other error, and a successful step, exactly as they were', async () => {
    const other = new AppError('CONFLICT', 'Only a submitted reconciliation can be approved');
    await expect(
      withPlainStockError(db, where('2026-02-10'), async () => {
        throw other;
      }),
    ).rejects.toBe(other);
    await expect(withPlainStockError(db, where('2026-02-10'), async () => 'posted')).resolves.toBe(
      'posted',
    );
  });
});
