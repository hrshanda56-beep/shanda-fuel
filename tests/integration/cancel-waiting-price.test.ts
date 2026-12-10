import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import postgres, { type Sql } from 'postgres';
import { POST as forecourtPost } from '../../src/app/api/forecourt/commands/route';
import { POST as setupPost } from '../../src/app/api/setup/commands/route';
import { seedActiveStepUp, seedClerkSession, clerkHeaders } from './auth-session-fixtures';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for the cancel-price tests.');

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
  supervisor: id(),
  supervisorMembership: id(),
  supervisorSession: id(),
  product: id(),
};
const ownerToken = `cwp-owner-${run}`;
const supervisorToken = `cwp-sup-${run}`;

let client: Sql;
let step = 0;

const base = () => ({ tenantId: ids.tenant, stationId: ids.station });

async function send(
  post: typeof forecourtPost,
  url: string,
  token: string,
  input: Record<string, unknown>,
) {
  return post(
    new Request(url, {
      method: 'POST',
      headers: {
        ...clerkHeaders(token, input),
        'content-type': 'application/json',
        'idempotency-key': `cwp-${run}-${(step += 1)}`,
      },
      body: JSON.stringify(input),
    }),
  );
}
const forecourt = (input: Record<string, unknown>, token = ownerToken) =>
  send(forecourtPost, 'http://127.0.0.1:3000/api/forecourt/commands', token, input);
const setup = (input: Record<string, unknown>, token = ownerToken) =>
  send(setupPost, 'http://127.0.0.1:3000/api/setup/commands', token, input);

async function draft(unitPrice: string): Promise<string> {
  const response = await setup({
    commandType: 'DraftPriceChange',
    ...base(),
    productId: ids.product,
    unitPrice,
    currency: 'USD',
    effectiveFrom: new Date().toISOString(),
  });
  expect(response.status, await response.clone().text()).toBe(200);
  const json = (await response.json()) as Record<string, any>;
  return String(json.priceId ?? json.result?.priceId);
}

/** Takes a drafted price as far as `upTo` (versions 0, 1, 2 are the steps' expected versions). */
async function advanceTo(
  priceId: string,
  upTo: 'PENDING_APPROVAL' | 'APPROVED' | 'PENDING_STATION_ACTIVATION',
) {
  const steps = ['RequestPriceChange', 'ApprovePriceChange', 'PreparePriceActivation'];
  const count = { PENDING_APPROVAL: 1, APPROVED: 2, PENDING_STATION_ACTIVATION: 3 }[upTo];
  for (const [index, commandType] of steps.slice(0, count).entries()) {
    const response = await forecourt({ commandType, ...base(), priceId, expectedVersion: index });
    expect(response.status, await response.clone().text()).toBe(200);
  }
}

const stateOf = async (priceId: string) =>
  (
    await client<{ state: string; version: number }[]>`
    select state, version from app.selling_prices where id = ${priceId}`
  )[0]!;

const cancel = (priceId: string, token = ownerToken) =>
  setup({ commandType: 'CancelPriceChange', ...base(), priceId }, token);

describe('cancelling a price that is waiting (PostgreSQL)', { timeout: 120_000 }, () => {
  beforeAll(async () => {
    process.env.APP_ENV ??= 'test';
    process.env.APP_URL ??= 'http://127.0.0.1:3000';
    process.env.AUDIT_SIGNING_KEY_ID ??= 'integration-cwp-key';
    process.env.AUDIT_SIGNING_KEY ??= 'integration-cwp-secret';
    client = postgres(databaseUrl!, { max: 1, prepare: false });
    await client.unsafe(`
      insert into app.tenants (id, name, slug) values ('${ids.tenant}', 'CWP ${run}', 'cwp-${run}');
      insert into app.users (id, name, email) values
        ('${ids.owner}', 'CWP Owner', 'cwp-owner-${run}@example.test'),
        ('${ids.supervisor}', 'CWP Supervisor', 'cwp-sup-${run}@example.test');
      insert into app.memberships (id, tenant_id, identity_id, status) values
        ('${ids.ownerMembership}', '${ids.tenant}', '${ids.owner}', 'ACTIVE'),
        ('${ids.supervisorMembership}', '${ids.tenant}', '${ids.supervisor}', 'ACTIVE');
      insert into app.legal_entities (id, tenant_id, legal_name) values ('${ids.legal}', '${ids.tenant}', 'CWP Legal');
      insert into app.stations (id, tenant_id, legal_entity_id, code, name, status, timezone) values
        ('${ids.station}', '${ids.tenant}', '${ids.legal}', 'W${run}', 'CWP Station', 'ACTIVE', 'Africa/Harare');
      insert into app.membership_role_assignments (tenant_id, membership_id, role_code, scope_type, legal_entity_id, station_id) values
        ('${ids.tenant}', '${ids.ownerMembership}', 'OWNER', 'STATION', '${ids.legal}', '${ids.station}'),
        ('${ids.tenant}', '${ids.supervisorMembership}', 'SUPERVISOR', 'STATION', '${ids.legal}', '${ids.station}');
      insert into app.products (id, tenant_id, code, name) values ('${ids.product}', '${ids.tenant}', 'CWP-diesel', 'diesel');
    `);
    await seedClerkSession(client, ids.ownerSession, ownerToken, ids.owner, true);
    await seedActiveStepUp(client, ids.ownerSession, ids.tenant);
    await seedClerkSession(client, ids.supervisorSession, supervisorToken, ids.supervisor, true);
    await seedActiveStepUp(client, ids.supervisorSession, ids.tenant);
  });

  afterAll(async () => client?.end());

  it('cancels an approved price that is waiting to start, and records it', async () => {
    const priceId = await draft('1.50');
    await advanceTo(priceId, 'PENDING_STATION_ACTIVATION');
    expect((await stateOf(priceId)).state).toBe('PENDING_STATION_ACTIVATION');

    const response = await cancel(priceId);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(await stateOf(priceId)).toEqual({ state: 'CANCELLED', version: 4 });

    const events = await client<{ event_code: string; details: Record<string, any> }[]>`
      select event_code, details from platform.security_events
      where tenant_id = ${ids.tenant} and event_code = 'SETUP.PRICE_CANCELLED'`;
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0]!.details)).toContain(priceId);
    expect(JSON.stringify(events[0]!.details)).toContain('PENDING_STATION_ACTIVATION');

    // Another price can be set straight away, and the cancelled one never comes back.
    const replacement = await draft('1.65');
    expect(replacement).not.toBe(priceId);
    expect((await stateOf(priceId)).state).toBe('CANCELLED');
  });

  it('cancels a price waiting for approval and one that is approved', async () => {
    const waiting = await draft('1.70');
    await advanceTo(waiting, 'PENDING_APPROVAL');
    expect((await cancel(waiting)).status).toBe(200);
    expect((await stateOf(waiting)).state).toBe('CANCELLED');

    const approved = await draft('1.71');
    await advanceTo(approved, 'APPROVED');
    expect((await cancel(approved)).status).toBe(200);
    expect((await stateOf(approved)).state).toBe('CANCELLED');
  });

  it('refuses someone who cannot approve prices, and leaves the price as it was', async () => {
    const priceId = await draft('1.80');
    await advanceTo(priceId, 'PENDING_STATION_ACTIVATION');
    const response = await cancel(priceId, supervisorToken);
    expect(response.status).toBe(403);
    expect((await stateOf(priceId)).state).toBe('PENDING_STATION_ACTIVATION');
  });

  it('refuses a price that is already in use, and one that is only a draft', async () => {
    const live = await draft('1.90');
    const steps = [
      'RequestPriceChange',
      'ApprovePriceChange',
      'PreparePriceActivation',
      'ActivatePriceChange',
    ];
    for (const [index, commandType] of steps.entries()) {
      const response = await forecourt({
        commandType,
        ...base(),
        priceId: live,
        expectedVersion: index,
      });
      expect(response.status, await response.clone().text()).toBe(200);
    }
    expect((await stateOf(live)).state).toBe('ACTIVE');
    const refused = await cancel(live);
    expect(refused.status).toBe(409);
    expect((await stateOf(live)).state).toBe('ACTIVE');

    const onlyDraft = await draft('2.00');
    expect((await cancel(onlyDraft)).status).toBe(409);
    expect((await stateOf(onlyDraft)).state).toBe('DRAFT');
  });

  it('allows exactly one new move in the database: waiting to start -> cancelled', async () => {
    const route: Record<string, string[]> = {
      DRAFT: [],
      PENDING_APPROVAL: ['PENDING_APPROVAL'],
      APPROVED: ['PENDING_APPROVAL', 'APPROVED'],
      SCHEDULED: ['PENDING_APPROVAL', 'APPROVED', 'SCHEDULED'],
      PENDING_STATION_ACTIVATION: ['PENDING_APPROVAL', 'APPROVED', 'PENDING_STATION_ACTIVATION'],
      BOUNDARIES_IN_PROGRESS: [
        'PENDING_APPROVAL',
        'APPROVED',
        'PENDING_STATION_ACTIVATION',
        'BOUNDARIES_IN_PROGRESS',
      ],
    };
    const targets = [
      'DRAFT',
      'PENDING_APPROVAL',
      'APPROVED',
      'SCHEDULED',
      'PENDING_STATION_ACTIVATION',
      'BOUNDARIES_IN_PROGRESS',
      'FAILED_ACTIVATION',
      'ACTIVE',
      'SUPERSEDED',
      'CANCELLED',
    ];
    // The moves the database allowed before this change (0005); the one added is listed apart.
    const before = [
      'DRAFT>PENDING_APPROVAL',
      'PENDING_APPROVAL>APPROVED',
      'PENDING_APPROVAL>CANCELLED',
      'APPROVED>SCHEDULED',
      'APPROVED>PENDING_STATION_ACTIVATION',
      'APPROVED>CANCELLED',
      'SCHEDULED>PENDING_STATION_ACTIVATION',
      'SCHEDULED>CANCELLED',
      'PENDING_STATION_ACTIVATION>BOUNDARIES_IN_PROGRESS',
      'PENDING_STATION_ACTIVATION>FAILED_ACTIVATION',
      'BOUNDARIES_IN_PROGRESS>FAILED_ACTIVATION',
    ];
    const added = 'PENDING_STATION_ACTIVATION>CANCELLED';
    const allowed = new Set<string>();
    for (const from of Object.keys(route)) {
      for (const to of targets) {
        if (from === to) continue;
        const row = id();
        await client`
          insert into app.selling_prices
            (id, tenant_id, station_id, product_id, effective_from, unit_price, currency, state, requested_by, version)
          values (${row}, ${ids.tenant}, ${ids.station}, ${ids.product}, now() + interval '30 days',
                  3.33, 'USD', 'DRAFT', ${ids.ownerMembership}, 0)`;
        for (const hop of route[from]!) {
          await client`update app.selling_prices set state = ${hop} where id = ${row}`;
        }
        try {
          await client`update app.selling_prices set state = ${to} where id = ${row}`;
          allowed.add(`${from}>${to}`);
        } catch {
          // refused by the database
        }
      }
    }
    // Finishing a switch (boundaries in progress -> active) is checked by other rules and by the
    // activation tests; it is left out here so this test compares only the state-move table.
    allowed.delete('BOUNDARIES_IN_PROGRESS>ACTIVE');
    const expected = new Set([...before, added]);
    expect(allowed).toEqual(expected);
  });
});
