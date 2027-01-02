import { seedClerkSession, seedActiveStepUp, clerkHeaders } from './auth-session-fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import postgres, { type Sql } from 'postgres';
import { POST as commandPost } from '../../src/app/api/release-notes/commands/route';
import { getCustomerLoadScreenFromRequest } from '../../src/modules/release-notes/load-queries';
import { runTableReport } from '../../src/modules/reporting/table-reports/run';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for the logistics tests.');

const ids = {
  tenant: '6b000000-0000-4000-8000-000000000001',
  legal: '6b000000-0000-4000-8000-000000000011',
  station: '6b000000-0000-4000-8000-000000000021',
  admin: '6b000000-0000-4000-8000-000000000030',
  adminMembership: '6b000000-0000-4000-8000-000000000040',
  adminSession: '6b000000-0000-4000-8000-000000000050',
  finance: '6b000000-0000-4000-8000-000000000031',
  financeMembership: '6b000000-0000-4000-8000-000000000041',
  financeSession: '6b000000-0000-4000-8000-000000000051',
  supervisor: '6b000000-0000-4000-8000-000000000032',
  supervisorMembership: '6b000000-0000-4000-8000-000000000042',
  supervisorSession: '6b000000-0000-4000-8000-000000000052',
};
const tokens = { admin: 'lg-admin', finance: 'lg-finance', supervisor: 'lg-supervisor' };
const entity = { tenantId: ids.tenant, legalEntityId: ids.legal };

type Json = Record<string, unknown>;
let client: Sql;

async function command(token: string, input: Json) {
  const headers = new Headers({
    'content-type': 'application/json',
    'idempotency-key': randomUUID(),
    'x-real-ip': `lg-${randomUUID()}`,
  });
  for (const [name, value] of Object.entries(clerkHeaders(token))) headers.set(name, value);
  const response = await commandPost(
    new Request('http://127.0.0.1:3000/api/release-notes/commands', {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    }),
  );
  return { status: response.status, json: (await response.json()) as Json };
}

describe('customer deliveries and logistics reports', () => {
  beforeAll(async () => {
    process.env.APP_ENV ??= 'test';
    process.env.APP_URL ??= 'http://127.0.0.1:3000';
    process.env.AUDIT_SIGNING_KEY_ID ??= 'integration-lg-key';
    process.env.AUDIT_SIGNING_KEY ??= 'integration-lg-secret';
    client = postgres(databaseUrl!, { max: 1, prepare: false });
    await client.unsafe(`
      insert into app.tenants (id, name, slug) values ('${ids.tenant}', 'LG Tenant', 'lg-tenant')
        on conflict (id) do nothing;
      insert into app.users (id, name, email) values
        ('${ids.admin}', 'LG Admin', 'lg-admin@example.test'),
        ('${ids.finance}', 'LG Finance', 'lg-finance@example.test'),
        ('${ids.supervisor}', 'LG Supervisor', 'lg-supervisor@example.test')
        on conflict (id) do nothing;
      insert into app.memberships (id, tenant_id, identity_id, status) values
        ('${ids.adminMembership}', '${ids.tenant}', '${ids.admin}', 'ACTIVE'),
        ('${ids.financeMembership}', '${ids.tenant}', '${ids.finance}', 'ACTIVE'),
        ('${ids.supervisorMembership}', '${ids.tenant}', '${ids.supervisor}', 'ACTIVE')
        on conflict (id) do nothing;
      insert into app.legal_entities (id, tenant_id, legal_name) values
        ('${ids.legal}', '${ids.tenant}', 'LG Legal') on conflict (id) do nothing;
      insert into app.stations (id, tenant_id, legal_entity_id, code, name, status, timezone) values
        ('${ids.station}', '${ids.tenant}', '${ids.legal}', 'LGST1', 'LG Station', 'ACTIVE', 'Africa/Harare')
        on conflict (id) do nothing;
      insert into app.membership_role_assignments
        (tenant_id, membership_id, role_code, scope_type, legal_entity_id, station_id)
      values
        ('${ids.tenant}', '${ids.adminMembership}', 'ADMINISTRATOR', 'TENANT', null, null),
        ('${ids.tenant}', '${ids.financeMembership}', 'FINANCE', 'TENANT', null, null),
        ('${ids.tenant}', '${ids.supervisorMembership}', 'SUPERVISOR', 'STATION', '${ids.legal}', '${ids.station}')
        on conflict do nothing;
    `);
    for (const [session, token, user] of [
      [ids.adminSession, tokens.admin, ids.admin],
      [ids.financeSession, tokens.finance, ids.finance],
      [ids.supervisorSession, tokens.supervisor, ids.supervisor],
    ] as const) {
      await seedClerkSession(client, session, token, user, true);
      await seedActiveStepUp(client, session, ids.tenant);
    }
  });

  afterAll(async () => client?.end());

  const product = '6b000000-0000-4000-8000-000000000060';
  const load = (over: Json = {}) => ({
    ...entity,
    commandType: 'RecordCustomerLoad',
    loadDate: '2026-12-15',
    deliveryNoteNumber: 'CL-1',
    customerName: 'Example Haulage',
    destination: 'Mutare',
    productId: product,
    litresLoaded: '40000',
    transporterName: 'GGT',
    ratePerLitre: '0.05',
    ...over,
  });
  const range = {
    tenantId: ids.tenant,
    stationIds: '',
    fromDate: '2026-12-01',
    toDate: '2026-12-31',
  };
  const read = (token: string) =>
    new Request('http://127.0.0.1:3000/release-notes', { headers: clerkHeaders(token) });
  const report = (slug: string) => runTableReport(read(tokens.finance), slug, range);

  it('records a load without touching stock, prices it later and reports what is owed', async () => {
    await client.unsafe(`
      insert into app.products (id, tenant_id, code, name, unit) values
        ('${product}', '${ids.tenant}', 'LGD', 'LG Diesel', 'LITRES') on conflict (id) do nothing;
    `);
    const stock = () =>
      client<{ count: string }[]>`
        select count(*)::text as count from app.inventory_movements where tenant_id = ${ids.tenant}
      `;
    const before = (await stock())[0]!.count;

    const refused = await command(tokens.supervisor, load());
    expect(refused.status).toBe(403);
    const made = await command(tokens.finance, load());
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    const again = await command(tokens.finance, load({ deliveryNoteNumber: 'cl-1' }));
    expect(again.status, JSON.stringify(again.json)).toBe(409);
    expect((await stock())[0]!.count).toBe(before);

    // Nothing has arrived yet, so there is no charge on litres received.
    const owed = await report('transport-charges');
    expect(owed.rows[0]).toMatchObject({ transporter: 'GGT', received: null, charge: null });

    const priced = await command(tokens.finance, {
      ...entity,
      commandType: 'SetCustomerLoadTransport',
      loadId: made.json.loadId,
      expectedVersion: 0,
      litresDelivered: '39900',
      ratePerLitre: '0.05',
      shortsAmount: '150',
    });
    expect(priced.status, JSON.stringify(priced.json)).toBe(200);
    const charged = await report('transport-charges');
    expect(charged.rows[0]).toMatchObject({
      destination: 'Example Haulage, Mutare',
      charge: '1995.0000',
      shorts: '150.0000',
      payable: '1845.0000',
    });
    expect(charged.rows.at(-1)).toMatchObject({
      date: 'Total',
      charge: '1995.0000',
      shorts: '150.0000',
      payable: '1845.0000',
    });
    const deliveries = await report('customer-deliveries');
    expect(deliveries.rows[0]).toMatchObject({ customer: 'Example Haulage', fuel: 'LG Diesel' });
    // The other two reports read cleanly with nothing in them.
    expect((await report('sord-balances')).rows).toEqual([]);
    expect((await report('release-note-register')).rows).toEqual([]);
  });

  it('refuses more delivered than loaded, and a price with no transporter', async () => {
    const plain = { deliveryNoteNumber: 'CL-2', transporterName: '', ratePerLitre: null };
    for (const bad of [
      { ...plain, litresDelivered: '40000.001' },
      { ...plain, ratePerLitre: '0.05' },
    ]) {
      const refused = await command(tokens.finance, load(bad));
      expect(refused.status, JSON.stringify(refused.json)).toBe(400);
    }
    const made = await command(tokens.finance, load(plain));
    expect(made.status, JSON.stringify(made.json)).toBe(201);
    const set = (expectedVersion: number, over: Json) =>
      command(tokens.finance, {
        ...entity,
        commandType: 'SetCustomerLoadTransport',
        loadId: made.json.loadId,
        expectedVersion,
        litresDelivered: '39000',
        ratePerLitre: '0.05',
        ...over,
      });
    expect((await set(0, {})).status).toBe(400);
    // Shorts cannot be more than the charge (39,000 × 0.05 = 1,950).
    const over = { transporterName: 'Bafang', shortsAmount: '1950.01' };
    expect((await set(0, over)).status).toBe(400);
    expect((await set(0, { litresDelivered: '50000', transporterName: 'Bafang' })).status).toBe(
      400,
    );
    // The transporter left blank can be filled in once; after that it is fixed.
    expect((await set(0, { transporterName: 'Bafang' })).status).toBe(200);
    expect((await set(1, { transporterName: 'Someone else' })).status).toBe(200);
    const [row] = await client<{ transporter_name: string }[]>`
      select transporter_name from app.customer_loads where id = ${String(made.json.loadId)}
    `;
    expect(row!.transporter_name).toBe('Bafang');
    await expect(
      client`update app.customer_loads set transporter_name = 'Other' where id = ${String(made.json.loadId)}`,
    ).rejects.toThrow('cannot be edited');
    const done = await command(tokens.admin, {
      ...entity,
      commandType: 'CancelCustomerLoad',
      loadId: made.json.loadId,
      expectedVersion: 2,
      reason: 'Only for this check',
    });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
  });

  it('keeps a cancelled load on record and leaves it out of the reports', async () => {
    const screen = await getCustomerLoadScreenFromRequest(read(tokens.finance), entity);
    const first = screen.loads.find((item) => item.status === 'RECORDED')!;
    const cancel = (token: string) =>
      command(token, {
        ...entity,
        commandType: 'CancelCustomerLoad',
        loadId: first.id,
        expectedVersion: first.version,
        reason: 'Entered by mistake',
      });
    expect((await cancel(tokens.finance)).status).toBe(403);
    const done = await cancel(tokens.admin);
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    expect((await report('transport-charges')).rows).toEqual([]);
    const after = await getCustomerLoadScreenFromRequest(read(tokens.finance), entity);
    expect(after.loads.find((item) => item.id === first.id)).toMatchObject({ status: 'CANCELLED' });
    // The number is free again once cancelled.
    expect((await command(tokens.finance, load())).status).toBe(201);
    await expect(
      client`update app.customer_loads set destination = 'Elsewhere' where tenant_id = ${ids.tenant}
        and status = 'RECORDED'`,
    ).rejects.toThrow('cannot be edited');
  });
});
