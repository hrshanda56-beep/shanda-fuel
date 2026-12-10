import { seedClerkSession, seedActiveStepUp, clerkHeaders } from './auth-session-fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres, { type Sql } from 'postgres';
import { randomUUID } from 'node:crypto';
import { GET as openingGet, POST as openingPost } from '../../src/app/api/opening-balances/route';
import {
  BLANK_OPENING,
  buildOpeningCsv,
  type OpeningOptions,
} from '../../src/modules/opening-balances/wizard';

/**
 * The server refuses an opening figure dated before the recording floor (01 Jan 2026) or in the
 * future, whatever the screen allowed. Synthetic data, new ids every run.
 */
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for opening balance date tests.');

const ids = {
  tenant: randomUUID(),
  legal: randomUUID(),
  station: randomUUID(),
  admin: randomUUID(),
  membership: randomUUID(),
  session: randomUUID(),
  product: randomUUID(),
};
const token = `opening-dates-token-${ids.admin}`;
let client: Sql;

const url = (query: string) => `http://127.0.0.1:3000/api/opening-balances${query}`;
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

async function options(): Promise<OpeningOptions> {
  const response = await openingGet(
    new Request(url(`?tenantId=${ids.tenant}&optionsFor=${ids.station}`), {
      headers: { ...clerkHeaders(token) },
    }),
  );
  return ((await response.json()) as { options: OpeningOptions }).options;
}

function csvFor(opts: OpeningOptions, asOf: string, litres = '1000') {
  return buildOpeningCsv(opts, { ...BLANK_OPENING, asOf, tanks: { T1: { litres, value: '' } } })
    .csv;
}

async function create(csv: string, asOfDate: string, key: string) {
  const payload = {
    commandType: 'CreateOpeningBalanceBatch',
    tenantId: ids.tenant,
    asOfDate,
    csv,
  };
  return openingPost(
    new Request(url(''), {
      method: 'POST',
      headers: {
        ...clerkHeaders(token, payload),
        'content-type': 'application/json',
        'idempotency-key': key,
      },
      body: JSON.stringify(payload),
    }),
  );
}

describe('opening balance dates (PostgreSQL)', () => {
  beforeAll(async () => {
    process.env.APP_ENV ??= 'test';
    process.env.APP_URL ??= 'http://127.0.0.1:3000';
    process.env.AUDIT_SIGNING_KEY_ID ??= 'integration-opening-key';
    process.env.AUDIT_SIGNING_KEY ??= 'integration-opening-secret-integration-opening-secret';
    client = postgres(databaseUrl!, { max: 4, prepare: false });
    await client.unsafe(`
      insert into app.tenants (id, name, slug) values ('${ids.tenant}', 'Opening Dates Tenant', 'opening-dates-${ids.tenant.slice(0, 8)}');
      insert into app.users (id, name, email) values ('${ids.admin}', 'Opening Dates Admin', 'opening-dates-${ids.admin}@example.test');
      insert into app.memberships (id, tenant_id, identity_id, status) values ('${ids.membership}', '${ids.tenant}', '${ids.admin}', 'ACTIVE');
      insert into app.legal_entities (id, tenant_id, legal_name) values ('${ids.legal}', '${ids.tenant}', 'Opening Dates Legal');
      insert into app.stations (id, tenant_id, legal_entity_id, code, name, status) values ('${ids.station}', '${ids.tenant}', '${ids.legal}', 'OPDATE', 'Opening Dates Station', 'ONBOARDING');
      insert into app.membership_role_assignments (tenant_id, membership_id, role_code, scope_type, legal_entity_id, station_id) values ('${ids.tenant}', '${ids.membership}', 'ADMINISTRATOR', 'TENANT', null, null);
      insert into app.products (id, tenant_id, code, name) values ('${ids.product}', '${ids.tenant}', 'OPDATE-DSL', 'Opening Dates Diesel');
      insert into app.tanks (tenant_id, station_id, code, product_id, capacity_litres, acceptable_variance_litres, created_by, updated_by)
      values ('${ids.tenant}', '${ids.station}', 'T1', '${ids.product}', 20000, 25, '${ids.membership}', '${ids.membership}');
    `);
    await seedClerkSession(client, ids.session, token, ids.admin, true);
    await seedActiveStepUp(client, ids.session, ids.tenant);
  });

  afterAll(async () => client?.end());

  it('tells the screen what today is at the station', async () => {
    const opts = await options();
    expect(opts.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('refuses a batch dated before 01 Jan 2026', async () => {
    const opts = await options();
    const response = await create(csvFor(opts, '2025-06-01'), '2025-06-01', `early-${ids.tenant}`);
    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toMatch(/before 01 Jan 2026/);
  });

  it('refuses a batch dated in the future', async () => {
    const opts = await options();
    const day = inDays(5);
    const response = await create(csvFor(opts, day), day, `future-${ids.tenant}`);
    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toMatch(/in the future/);
  });

  it('refuses a line dated before the floor even when the batch day is fine', async () => {
    const opts = await options();
    const response = await create(csvFor(opts, '2025-06-01'), '2026-11-20', `line-${ids.tenant}`);
    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toMatch(/before 01 Jan 2026/);
  });

  it('shows the same problem when previewing a past-floor or future line', async () => {
    const opts = await options();
    for (const day of ['2025-06-01', inDays(5)]) {
      const preview = await openingPost(
        new Request(url(`?tenantId=${ids.tenant}`), {
          method: 'POST',
          headers: { ...clerkHeaders(token), 'content-type': 'text/csv' },
          body: csvFor(opts, day),
        }),
      );
      const body = (await preview.json()) as { valid: boolean; resolutionIssues: unknown[] };
      expect(body.valid).toBe(false);
      expect(body.resolutionIssues.length).toBeGreaterThan(0);
    }
  });

  it('accepts the floor day itself', async () => {
    const opts = await options();
    const response = await create(csvFor(opts, '2026-01-01'), '2026-01-01', `floor-${ids.tenant}`);
    expect(response.status).toBe(201);
  });
});
