import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import postgres, { type Sql } from 'postgres';
import { POST as forecourtPost } from '../../src/app/api/forecourt/commands/route';
import { POST as setupPost } from '../../src/app/api/setup/commands/route';
import { GET as dailyGet } from '../../src/app/api/forecourt/operations/daily/route';
import { seedActiveStepUp, seedClerkSession, clerkHeaders } from './auth-session-fixtures';
import { addDays } from '../../src/modules/forecourt/past-day-rules';
import { getPastDaysFromRequest } from '../../src/modules/forecourt/past-days';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for the recording floor tests.');

// Every id is new on every run, so a re-run never meets rows an earlier run left behind.
const run = randomUUID().slice(0, 8);
const id = () => randomUUID();
const ids = {
  tenant: id(),
  legal: id(),
  station: id(),
  owner: id(),
  ownerMembership: id(),
  ownerSession: id(),
  morning: id(),
};
const token = `rfl-owner-${run}`;
const fuels = ['diesel', 'petrol', 'blend', 'paraffin'] as const;
type Fuel = (typeof fuels)[number];
const product = Object.fromEntries(fuels.map((f) => [f, id()])) as Record<Fuel, string>;
const nozzle = Object.fromEntries(fuels.map((f) => [f, id()])) as Record<Fuel, string>;

let client: Sql;
let today = '';
let step = 0;
const reconciliations = new Map<string, string>();

const headers = (input?: Record<string, unknown>) => ({
  ...clerkHeaders(token, input),
  'content-type': 'application/json',
  'idempotency-key': `rfl-${run}-${(step += 1)}`,
});

async function forecourt(input: Record<string, unknown>) {
  return forecourtPost(
    new Request('http://127.0.0.1:3000/api/forecourt/commands', {
      method: 'POST',
      headers: headers(input),
      body: JSON.stringify(input),
    }),
  );
}

async function setup(input: Record<string, unknown>) {
  return setupPost(
    new Request('http://127.0.0.1:3000/api/setup/commands', {
      method: 'POST',
      headers: headers(input),
      body: JSON.stringify(input),
    }),
  );
}

const base = () => ({ tenantId: ids.tenant, stationId: ids.station });

/** Drafts a price and takes it all the way to "in use", as the screen does for an owner. */
async function setPrice(fuel: Fuel, unitPrice: string, startsOn?: string) {
  const draft = await setup({
    commandType: 'DraftPriceChange',
    ...base(),
    productId: product[fuel],
    unitPrice,
    currency: 'USD',
    effectiveFrom: new Date().toISOString(),
    ...(startsOn ? { startsOn } : {}),
  });
  if (draft.status >= 300) return { status: draft.status, body: await draft.json() };
  const json = (await draft.json()) as Record<string, any>;
  const priceId = String(json.priceId ?? json.result?.priceId ?? json.data?.priceId ?? '');
  if (!priceId) return { status: 0, body: json };
  return { priceId };
}

async function advance(priceId: string) {
  const steps = [
    'RequestPriceChange',
    'ApprovePriceChange',
    'PreparePriceActivation',
    'ActivatePriceChange',
  ];
  let last: Response | undefined;
  for (const [index, commandType] of steps.entries()) {
    last = await forecourt({ commandType, ...base(), priceId, expectedVersion: index });
    if (last.status >= 300) {
      return last;
    }
  }
  return last!;
}

async function usePrice(fuel: Fuel, unitPrice: string, startsOn?: string) {
  const drafted = await setPrice(fuel, unitPrice, startsOn);
  if (!('priceId' in drafted) || !drafted.priceId) return { drafted, response: undefined };
  return { drafted, response: await advance(drafted.priceId) };
}

/** Opens a past day and its morning shift; returns what the recording screen reads. */
async function openDay(businessDate: string) {
  const dayId = id();
  const shiftId = id();
  const open = await forecourt({
    commandType: 'OpenPastBusinessDay',
    ...base(),
    businessDayId: dayId,
    businessDate,
  });
  expect(open.status, await open.clone().text()).toBe(200);
  const start = await forecourt({
    commandType: 'StartShift',
    ...base(),
    businessDayId: dayId,
    shiftId,
    expectedVersion: 0,
    shiftTemplateId: ids.morning,
  });
  expect(start.status, await start.clone().text()).toBe(200);
  return { dayId, shiftId };
}

async function screenPrices(day: { dayId: string; shiftId: string }) {
  const response = await dailyGet(
    new Request(
      `http://127.0.0.1:3000/api/forecourt/operations/daily?tenantId=${ids.tenant}&stationId=${ids.station}&businessDayId=${day.dayId}&shiftId=${day.shiftId}`,
      { headers: clerkHeaders(token) },
    ),
  );
  expect(response.status, await response.clone().text()).toBe(200);
  const body = (await response.json()) as {
    availableReadings: { productId: string; sellingPriceId: string | null; unitPrice: string }[];
  };
  const byFuel = (fuel: Fuel) =>
    body.availableReadings.find((reading) => reading.productId === product[fuel]);
  return { byFuel };
}

/** The same call the "Save opening readings" button makes. */
async function saveOpening(
  day: { dayId: string; shiftId: string },
  fuel: Fuel,
  sellingPriceId: string,
) {
  // The shift keeps one draft reconciliation; a second attempt on the same shift reuses it.
  let reconciliationId = reconciliations.get(day.shiftId);
  if (!reconciliationId) {
    reconciliationId = id();
    const created = await forecourt({
      commandType: 'CreateProductionReconciliation',
      ...base(),
      reconciliationId,
      businessDayId: day.dayId,
      shiftId: day.shiftId,
      expectedVersion: 0,
    });
    expect(created.status, await created.clone().text()).toBe(200);
    reconciliations.set(day.shiftId, reconciliationId);
  }
  return forecourt({
    commandType: 'SaveMeterReadings',
    ...base(),
    reconciliationId,
    expectedVersion: 0,
    readings: [
      {
        nozzleId: nozzle[fuel],
        productId: product[fuel],
        shiftId: day.shiftId,
        openingReading: '1000',
        closingReading: '1000',
        sellingPriceId,
      },
    ],
  });
}

async function priceRows(fuel: Fuel) {
  return client<
    { id: string; state: string; unit_price: string; from: string; to: string | null }[]
  >`
    select id, state, unit_price::text,
      to_char(effective_from at time zone 'Africa/Harare', 'YYYY-MM-DD') as "from",
      to_char(effective_to at time zone 'Africa/Harare', 'YYYY-MM-DD') as "to"
    from app.selling_prices
    where station_id = ${ids.station} and product_id = ${product[fuel]}
    order by effective_from`;
}

/** Opens a past day only (no shift); returns the response. */
async function openPast(businessDate: string) {
  return forecourt({
    commandType: 'OpenPastBusinessDay',
    ...base(),
    businessDayId: id(),
    businessDate,
  });
}

/** One price row straight into the table, in force over a range, for mid-period changes. */
async function insertActivePrice(fuel: Fuel, price: string, from: string, to: string | null) {
  const priceId = id();
  await client.unsafe(`
    insert into app.selling_prices (id, tenant_id, station_id, product_id, effective_from, effective_to, unit_price, state, requested_by)
    values ('${priceId}', '${ids.tenant}', '${ids.station}', '${product[fuel]}',
      ('${from}'::date)::timestamp at time zone 'Africa/Harare',
      ${to ? `('${to}'::date)::timestamp at time zone 'Africa/Harare'` : 'null'},
      ${price}, 'DRAFT', '${ids.ownerMembership}');
    update app.selling_prices set state = 'PENDING_APPROVAL' where id = '${priceId}';
    update app.selling_prices set state = 'APPROVED', approved_by = '${ids.ownerMembership}', approved_at = clock_timestamp() where id = '${priceId}';
    update app.selling_prices set state = 'PENDING_STATION_ACTIVATION' where id = '${priceId}';
    update app.selling_prices set state = 'BOUNDARIES_IN_PROGRESS' where id = '${priceId}';
    update app.selling_prices set state = 'ACTIVE' where id = '${priceId}';
  `);
}

async function priceOn(day: { dayId: string; shiftId: string }, fuel: Fuel) {
  const response = await dailyGet(
    new Request(
      `http://127.0.0.1:3000/api/forecourt/operations/daily?tenantId=${ids.tenant}&stationId=${ids.station}&businessDayId=${day.dayId}&shiftId=${day.shiftId}`,
      { headers: clerkHeaders(token) },
    ),
  );
  expect(response.status, await response.clone().text()).toBe(200);
  const body = (await response.json()) as {
    availableReadings: { productId: string; sellingPriceId: string | null; unitPrice: string }[];
  };
  return body.availableReadings.find((r) => r.productId === product[fuel]);
}

const mid = (month: number) => `2026-${String(month).padStart(2, '0')}-15`;

describe('past days and prices from 01 Jan 2026 (PostgreSQL)', { timeout: 240_000 }, () => {
  beforeAll(async () => {
    process.env.APP_ENV ??= 'test';
    process.env.APP_URL ??= 'http://127.0.0.1:3000';
    process.env.AUDIT_SIGNING_KEY_ID ??= 'integration-rfl-key';
    process.env.AUDIT_SIGNING_KEY ??= 'integration-rfl-secret';
    client = postgres(databaseUrl!, { max: 1, prepare: false });
    const rows = await client<
      { d: string }[]
    >`select to_char((now() at time zone 'Africa/Harare')::date, 'YYYY-MM-DD') as d`;
    today = rows[0]!.d;
    // The station start date is long before 2026, so 01 Jan 2026 is the floor.
    await client.unsafe(`
      insert into app.tenants (id, name, slug) values ('${ids.tenant}', 'RFL ${run}', 'rfl-${run}');
      insert into app.users (id, name, email) values ('${ids.owner}', 'RFL Owner', 'rfl-${run}@example.test');
      insert into app.memberships (id, tenant_id, identity_id, status) values ('${ids.ownerMembership}', '${ids.tenant}', '${ids.owner}', 'ACTIVE');
      insert into app.legal_entities (id, tenant_id, legal_name) values ('${ids.legal}', '${ids.tenant}', 'RFL Legal');
      insert into app.stations (id, tenant_id, legal_entity_id, code, name, status, timezone, go_live_date) values
        ('${ids.station}', '${ids.tenant}', '${ids.legal}', 'F${run}', 'RFL Station', 'ACTIVE', 'Africa/Harare', '2024-05-01');
      insert into app.membership_role_assignments (tenant_id, membership_id, role_code, scope_type, legal_entity_id, station_id) values
        ('${ids.tenant}', '${ids.ownerMembership}', 'OWNER', 'STATION', '${ids.legal}', '${ids.station}');
      insert into app.shift_templates (id, tenant_id, station_id, code, name, duration_minutes, start_time, created_by) values
        ('${ids.morning}', '${ids.tenant}', '${ids.station}', 'AM', 'Morning', 480, '06:00', '${ids.ownerMembership}');
    `);
    for (const [index, fuel] of fuels.entries()) {
      const pump = id();
      const meter = id();
      await client.unsafe(`
        insert into app.products (id, tenant_id, code, name) values ('${product[fuel]}', '${ids.tenant}', 'RFL-${fuel}', '${fuel}');
        insert into app.pumps (id, tenant_id, station_id, number) values ('${pump}', '${ids.tenant}', '${ids.station}', '${index + 1}');
        insert into app.nozzles (id, tenant_id, station_id, pump_id, number, product_id) values ('${nozzle[fuel]}', '${ids.tenant}', '${ids.station}', '${pump}', '1', '${product[fuel]}');
        insert into app.meters (id, tenant_id, serial_number) values ('${meter}', '${ids.tenant}', 'RFL-${run}-${index}');
        insert into app.meter_installations (id, tenant_id, station_id, nozzle_id, meter_id, effective_from, installed_by)
          values ('${id()}', '${ids.tenant}', '${ids.station}', '${nozzle[fuel]}', '${meter}', '2020-01-01T00:00:00Z', '${ids.ownerMembership}');
      `);
    }
    await seedClerkSession(client, ids.ownerSession, token, ids.owner, true);
    await seedActiveStepUp(client, ids.ownerSession, ids.tenant);
  });

  afterAll(async () => client?.end());

  it('refuses 31 Dec 2025 and accepts 01 Jan 2026, the first selectable day', async () => {
    const before = await openPast('2025-12-31');
    expect(before.status).toBe(400);
    expect(((await before.json()) as { message: string }).message).toMatch(/before 01 Jan 2026/);
    const none =
      await client`select 1 from app.station_business_days where station_id = ${ids.station} and business_date = '2025-12-31'`;
    expect(none).toHaveLength(0);

    const first = await openPast('2026-01-01');
    expect(first.status, await first.clone().text()).toBe(200);
    const again = await openPast('2026-01-01');
    expect(again.status).toBe(409);
  });

  it('lists every day from 01 Jan 2026 and marks the ones already added', async () => {
    const data = await getPastDaysFromRequest(
      new Request('http://127.0.0.1:3000/x', { headers: clerkHeaders(token) }),
      { tenantId: ids.tenant, stationId: ids.station },
    );
    expect(data.earliestDay).toBe('2026-01-01');
    expect(data.startBeforeFloor).toBe(true);
    expect(data.addedDates).toContain('2026-01-01');
    expect(data.missing).not.toContain('2026-01-01');
    expect(data.missing[0]).toBe('2026-01-02');
    expect(data.missing.at(-1)).toBe(addDays(today, -1));
    expect(data.missing.length).toBeGreaterThan(300);
  });

  it('records a day in every month back to January, in any order', async () => {
    const months = Array.from({ length: 12 }, (_, i) => i + 1)
      .filter((month) => mid(month).slice(0, 7) < today.slice(0, 7)) // fully before this month
      .reverse(); // newest first
    expect(months.length).toBeGreaterThan(5);
    for (const month of months) {
      const response = await openPast(mid(month));
      expect(response.status, `${mid(month)} ${await response.clone().text()}`).toBe(200);
    }
    const stored = await client<
      { n: number }[]
    >`select count(*)::int as n from app.station_business_days where station_id = ${ids.station} and entered_late`;
    expect(stored[0]!.n).toBe(months.length + 1);
  });

  it('refuses a future price day and a price day before 01 Jan 2026, even when the screen is skipped', async () => {
    for (const [startsOn, pattern] of [
      ['2025-12-31', /before 01 Jan 2026/],
      ['2020-06-01', /before 01 Jan 2026/],
      [addDays(today, 1), /not happened yet/],
    ] as const) {
      const response = await setup({
        commandType: 'DraftPriceChange',
        ...base(),
        productId: product.diesel,
        unitPrice: '1.65',
        currency: 'USD',
        effectiveFrom: new Date().toISOString(),
        startsOn,
      });
      expect(response.status, startsOn).toBe(400);
      expect(JSON.stringify(await response.json())).toMatch(pattern);
    }
    const drafts =
      await client`select 1 from app.selling_prices where station_id = ${ids.station} and product_id = ${product.diesel}`;
    expect(drafts).toHaveLength(0);
  });

  it('accepts a price starting on 01 Jan 2026 and covers every recorded day from then', async () => {
    const first = await usePrice('diesel', '1.65', '2026-01-01');
    expect(first.response?.status, JSON.stringify(first.drafted)).toBe(200);
    const rows = await priceRows('diesel');
    expect(rows[0]!.from).toBe('2026-01-01');
    const jan = await openDay('2026-01-02');
    expect(Number((await priceOn(jan, 'diesel'))?.unitPrice)).toBe(1.65);
  });

  it('starts the first price on the later of the station start date and 01 Jan 2026', async () => {
    // The station start date (2024-05-01) is before the floor, so 01 Jan 2026 applies.
    const drafted = await setPrice('petrol', '1.50');
    const priceId = (drafted as { priceId: string }).priceId;
    expect((await advance(priceId)).status).toBe(200);
    expect((await priceRows('petrol'))[0]!.from).toBe('2026-01-01');
  });

  it('uses the price in force on each day when prices change inside the period', async () => {
    await insertActivePrice('blend', '1.00', '2026-01-01', '2026-04-10');
    await insertActivePrice('blend', '1.20', '2026-04-10', '2026-08-20');
    await insertActivePrice('blend', '1.40', '2026-08-20', null);
    const expected: [string, number][] = [
      ['2026-01-20', 1.0],
      ['2026-04-09', 1.0],
      ['2026-04-10', 1.2],
      ['2026-06-05', 1.2],
      ['2026-08-19', 1.2],
      ['2026-08-20', 1.4],
      ['2026-09-30', 1.4],
    ];
    // Recorded in a scrambled order on purpose.
    for (const [date, price] of [...expected].sort(() => 0.5 - Math.random())) {
      if (date >= today) continue;
      const day = await openDay(date);
      expect(Number((await priceOn(day, 'blend'))?.unitPrice), date).toBe(price);
    }
  });

  it('accepts the same price on a different day and refuses it on the same day', async () => {
    const same = await setPrice('diesel', '1.65', '2026-01-01');
    expect('status' in same ? same.status : 0).toBe(409);
    const other = await setPrice('paraffin', '0.90', '2026-03-01');
    expect('priceId' in other).toBe(true);
    const again = await setPrice('paraffin', '0.90', '2026-02-01');
    expect('priceId' in again).toBe(true);
  });
});
