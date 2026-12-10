import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import postgres, { type Sql } from 'postgres';
import { POST as forecourtPost } from '../../src/app/api/forecourt/commands/route';
import { POST as setupPost } from '../../src/app/api/setup/commands/route';
import { GET as dailyGet } from '../../src/app/api/forecourt/operations/daily/route';
import { seedActiveStepUp, seedClerkSession, clerkHeaders } from './auth-session-fixtures';
import { addDays } from '../../src/modules/forecourt/past-day-rules';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for the past-day price tests.');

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
const token = `ppx-owner-${run}`;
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
  'idempotency-key': `ppx-${run}-${(step += 1)}`,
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

describe(
  'recording a past day uses the price of that day (PostgreSQL)',
  { timeout: 180_000 },
  () => {
    beforeAll(async () => {
      process.env.APP_ENV ??= 'test';
      process.env.APP_URL ??= 'http://127.0.0.1:3000';
      process.env.AUDIT_SIGNING_KEY_ID ??= 'integration-ppx-key';
      process.env.AUDIT_SIGNING_KEY ??= 'integration-ppx-secret';
      client = postgres(databaseUrl!, { max: 1, prepare: false });
      const rows = await client<{ d: string }[]>`
      select to_char((now() at time zone 'Africa/Harare')::date, 'YYYY-MM-DD') as d`;
      today = rows[0]!.d;
      await client.unsafe(`
      insert into app.tenants (id, name, slug) values ('${ids.tenant}', 'PPX ${run}', 'ppx-${run}');
      insert into app.users (id, name, email) values ('${ids.owner}', 'PPX Owner', 'ppx-${run}@example.test');
      insert into app.memberships (id, tenant_id, identity_id, status) values ('${ids.ownerMembership}', '${ids.tenant}', '${ids.owner}', 'ACTIVE');
      insert into app.legal_entities (id, tenant_id, legal_name) values ('${ids.legal}', '${ids.tenant}', 'PPX Legal');
      insert into app.stations (id, tenant_id, legal_entity_id, code, name, status, timezone) values
        ('${ids.station}', '${ids.tenant}', '${ids.legal}', 'P${run}', 'PPX Station', 'ACTIVE', 'Africa/Harare');
      insert into app.membership_role_assignments (tenant_id, membership_id, role_code, scope_type, legal_entity_id, station_id) values
        ('${ids.tenant}', '${ids.ownerMembership}', 'OWNER', 'STATION', '${ids.legal}', '${ids.station}');
      insert into app.shift_templates (id, tenant_id, station_id, code, name, duration_minutes, start_time, created_by) values
        ('${ids.morning}', '${ids.tenant}', '${ids.station}', 'AM', 'Morning', 480, '06:00', '${ids.ownerMembership}');
    `);
      for (const [index, fuel] of fuels.entries()) {
        const pump = id();
        const meter = id();
        await client.unsafe(`
        insert into app.products (id, tenant_id, code, name) values ('${product[fuel]}', '${ids.tenant}', 'PPX-${fuel}', '${fuel}');
        insert into app.pumps (id, tenant_id, station_id, number) values ('${pump}', '${ids.tenant}', '${ids.station}', '${index + 1}');
        insert into app.nozzles (id, tenant_id, station_id, pump_id, number, product_id) values ('${nozzle[fuel]}', '${ids.tenant}', '${ids.station}', '${pump}', '1', '${product[fuel]}');
        insert into app.meters (id, tenant_id, serial_number) values ('${meter}', '${ids.tenant}', 'PPX-${run}-${index}');
        insert into app.meter_installations (id, tenant_id, station_id, nozzle_id, meter_id, effective_from, installed_by)
          values ('${id()}', '${ids.tenant}', '${ids.station}', '${nozzle[fuel]}', '${meter}', '2020-01-01T00:00:00Z', '${ids.ownerMembership}');
      `);
      }
      await seedClerkSession(client, ids.ownerSession, token, ids.owner, true);
      await seedActiveStepUp(client, ids.ownerSession, ids.tenant);
    });

    afterAll(async () => client?.end());

    it('asks for a price on a day before the first price, then works once one is set for that day', async () => {
      // Diesel's first price starts today, so earlier days have none.
      const first = await usePrice('diesel', '1.65');
      expect(first.response?.status).toBe(200);
      const day = await openDay(addDays(today, -3));
      expect((await screenPrices(day)).byFuel('diesel')?.sellingPriceId).toBeNull();

      // The server refuses to save opening readings with a price that did not exist that day.
      const todays = (await priceRows('diesel'))[0]!;
      const refused = await saveOpening(day, 'diesel', todays.id);
      expect(refused.status).toBe(409);
      expect(((await refused.json()) as { message: string }).message).toMatch(
        /diesel had no price on .* Set a price that starts on or before that day/i,
      );

      // The same price is accepted for an earlier day, and fills the days before the first price.
      const earlier = await usePrice('diesel', '1.65', addDays(today, -3));
      expect(earlier.response?.status, JSON.stringify(earlier.drafted)).toBe(200);
      const rows = await priceRows('diesel');
      expect(rows.map((r) => [r.from, r.to, r.state])).toEqual([
        [addDays(today, -3), today, 'ACTIVE'],
        [today, null, 'ACTIVE'],
      ]);
      const priced = (await screenPrices(day)).byFuel('diesel');
      expect(priced?.sellingPriceId).toBe(rows[0]!.id);
      const saved = await saveOpening(day, 'diesel', priced!.sellingPriceId!);
      expect(saved.status, await saved.clone().text()).toBe(200);
    });

    it('needs no prompt on a day after the first price', async () => {
      const first = await usePrice('petrol', '1.50', addDays(today, -6));
      expect(first.response?.status, JSON.stringify(first.drafted)).toBe(200);
      const day = await openDay(addDays(today, -4));
      const priced = (await screenPrices(day)).byFuel('petrol');
      expect(priced?.sellingPriceId).toBeTruthy();
      expect(Number(priced?.unitPrice)).toBe(1.5);
      const saved = await saveOpening(day, 'petrol', priced!.sellingPriceId!);
      expect(saved.status, await saved.clone().text()).toBe(200);
    });

    it('uses the price in force on that day, not the latest', async () => {
      // 1.00 from 20 days ago until 10 days ago, then 2.00 from then on.
      const ranges: [string, string, string | null][] = [
        ['1.00', addDays(today, -20), addDays(today, -10)],
        ['2.00', addDays(today, -10), null],
      ];
      for (const [price, from, to] of ranges) {
        const priceId = id();
        await client.unsafe(`
        insert into app.selling_prices (id, tenant_id, station_id, product_id, effective_from, effective_to, unit_price, state, requested_by)
        values ('${priceId}', '${ids.tenant}', '${ids.station}', '${product.blend}',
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
      const old = await openDay(addDays(today, -15));
      expect(Number((await screenPrices(old)).byFuel('blend')?.unitPrice)).toBe(1);
      const recent = await openDay(addDays(today, -8));
      expect(Number((await screenPrices(recent)).byFuel('blend')?.unitPrice)).toBe(2);
    });

    it('prompts only for the fuel that has no price for that day', async () => {
      const day = await openDay(addDays(today, -9));
      const screen = await screenPrices(day);
      // Blend has a price that covers the day; petrol (from 6 days ago) and diesel do not.
      expect(screen.byFuel('blend')?.sellingPriceId).toBeTruthy();
      expect(screen.byFuel('petrol')?.sellingPriceId).toBeNull();
      expect(screen.byFuel('diesel')?.sellingPriceId).toBeNull();
    });

    it("leaves today's day as it was", async () => {
      // A shift that starts at midnight can be opened at any time of day, so this test does not
      // depend on when it runs.
      const midnight = id();
      await client.unsafe(`
        insert into app.shift_templates (id, tenant_id, station_id, code, name, duration_minutes, start_time, created_by)
        values ('${midnight}', '${ids.tenant}', '${ids.station}', 'MID', 'Midnight', 480, '00:00', '${ids.ownerMembership}')`);
      const dayId = id();
      const shiftId = id();
      const open = await forecourt({
        commandType: 'OpenBusinessDay',
        ...base(),
        businessDayId: dayId,
        expectedVersion: 0,
      });
      expect(open.status, await open.clone().text()).toBeLessThan(300);
      const start = await forecourt({
        commandType: 'StartShift',
        ...base(),
        businessDayId: dayId,
        shiftId,
        expectedVersion: 0,
        shiftTemplateId: midnight,
      });
      expect(start.status, await start.clone().text()).toBe(200);
      const priced = (await screenPrices({ dayId, shiftId })).byFuel('diesel');
      expect(priced?.sellingPriceId).toBeTruthy();
    });

    it('accepts the same price on another day and refuses it twice on the same day', async () => {
      // Petrol already has 1.50 starting 6 days ago.
      const sameDay = await setPrice('petrol', '1.50', addDays(today, -6));
      expect('status' in sameDay ? sameDay.status : 0).toBe(409);
      expect(JSON.stringify('body' in sameDay ? sameDay.body : '')).toMatch(
        /already has the same price starting on/,
      );
      // The same 1.50 on a day before it is a different price: it fills the earlier days.
      const otherDay = await usePrice('petrol', '1.50', addDays(today, -12));
      expect(otherDay.response?.status, JSON.stringify(otherDay.drafted)).toBe(200);
      const rows = await priceRows('petrol');
      expect(rows.map((r) => [r.from, r.to])).toEqual([
        [addDays(today, -12), addDays(today, -6)],
        [addDays(today, -6), null],
      ]);
    });

    it('refuses a start day that a price already used covers', async () => {
      // Blend's first price (1.00) ran from 20 days ago to 10 days ago.
      const covered = await setPrice('blend', '1.20', addDays(today, -15));
      expect('status' in covered ? covered.status : 0).toBe(409);
      expect(JSON.stringify('body' in covered ? covered.body : '')).toMatch(/already used covers/);
    });

    it('does not let draft or unfinished days stop a price from starting', async () => {
      // The days opened above are still drafts with no closing readings.
      const open = await client<{ n: number }[]>`
      select count(*)::int as n from app.station_business_days
      where station_id = ${ids.station} and state = 'OPEN'`;
      expect(open[0]!.n).toBeGreaterThan(3);
      const price = await usePrice('paraffin', '0.90', addDays(today, -5));
      expect(price.response?.status, JSON.stringify(price.drafted)).toBe(200);
    });

    it('says which pumps to read when a changed price cannot start yet', async () => {
      const drafted = await setPrice('diesel', '1.80');
      expect('priceId' in drafted).toBe(true);
      const priceId = (drafted as { priceId: string }).priceId;
      const response = await advance(priceId);
      expect(response.status).toBe(409);
      const { message } = (await response.json()) as { message: string };
      expect(message).toMatch(/Read the meter of pump 1 \(nozzle 1\) first/);
      expect(message).not.toMatch(/persisted meter boundaries/);
      // The price in use is untouched.
      const rows = await priceRows('diesel');
      expect(rows.filter((r) => r.state === 'ACTIVE')).toHaveLength(2);
    });

    it('starts the first price on the station start date when one is set', async () => {
      const start = addDays(today, -5);
      await client`update app.stations set go_live_date = ${start} where id = ${ids.station}`;
      try {
        // A fresh fuel is needed: paraffin already has its price. Use a new product and nozzle.
        const fuelId = id();
        const pump = id();
        const nozzleId = id();
        const meter = id();
        await client.unsafe(`
        insert into app.products (id, tenant_id, code, name) values ('${fuelId}', '${ids.tenant}', 'PPX-kero', 'kero');
        insert into app.pumps (id, tenant_id, station_id, number) values ('${pump}', '${ids.tenant}', '${ids.station}', '9');
        insert into app.nozzles (id, tenant_id, station_id, pump_id, number, product_id) values ('${nozzleId}', '${ids.tenant}', '${ids.station}', '${pump}', '1', '${fuelId}');
        insert into app.meters (id, tenant_id, serial_number) values ('${meter}', '${ids.tenant}', 'PPX-${run}-kero');
        insert into app.meter_installations (id, tenant_id, station_id, nozzle_id, meter_id, effective_from, installed_by)
          values ('${id()}', '${ids.tenant}', '${ids.station}', '${nozzleId}', '${meter}', '2020-01-01T00:00:00Z', '${ids.ownerMembership}');
      `);
        const draft = await setup({
          commandType: 'DraftPriceChange',
          ...base(),
          productId: fuelId,
          unitPrice: '1.10',
          currency: 'USD',
          effectiveFrom: new Date().toISOString(),
        });
        expect(draft.status).toBeLessThan(300);
        const json = (await draft.json()) as Record<string, any>;
        const priceId = String(json.priceId ?? json.result?.priceId);
        expect((await advance(priceId)).status).toBe(200);
        const rows = await client<{ from: string }[]>`
        select to_char(effective_from at time zone 'Africa/Harare', 'YYYY-MM-DD') as "from"
        from app.selling_prices where id = ${priceId}`;
        expect(rows[0]!.from).toBe(start);
      } finally {
        await client`update app.stations set go_live_date = null where id = ${ids.station}`;
      }
    });
  },
);
