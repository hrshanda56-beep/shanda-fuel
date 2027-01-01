import {
  seedClerkSession,
  seedActiveStepUp,
  setFixtureStrongAuthentication,
  clerkHeaders,
} from './auth-session-fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import postgres, { type Sql } from 'postgres';
import { POST as commandPost } from '../../src/app/api/release-notes/commands/route';
import { GET as exportGet } from '../../src/app/api/reports/export/route';
import { downloadNoicMemoPdfFromRequest } from '../../src/modules/release-notes/memo-download';
import { getNoicMemoScreenFromRequest } from '../../src/modules/release-notes/memo-queries';
import {
  getNoicDepotFuelFromRequest,
  getNoicSordScreenFromRequest,
} from '../../src/modules/release-notes/sord-queries';
import { runTableReport } from '../../src/modules/reporting/table-reports/run';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for the NOIC memo tests.');

const ids = {
  tenant: '6a000000-0000-4000-8000-000000000001',
  legal: '6a000000-0000-4000-8000-000000000011',
  station: '6a000000-0000-4000-8000-000000000021',
  admin: '6a000000-0000-4000-8000-000000000030',
  adminMembership: '6a000000-0000-4000-8000-000000000040',
  adminSession: '6a000000-0000-4000-8000-000000000050',
  finance: '6a000000-0000-4000-8000-000000000031',
  financeMembership: '6a000000-0000-4000-8000-000000000041',
  financeSession: '6a000000-0000-4000-8000-000000000051',
  supervisor: '6a000000-0000-4000-8000-000000000032',
  supervisorMembership: '6a000000-0000-4000-8000-000000000042',
  supervisorSession: '6a000000-0000-4000-8000-000000000052',
};
const tokens = { admin: 'nm-admin', finance: 'nm-finance', supervisor: 'nm-supervisor' };
const entity = { tenantId: ids.tenant, legalEntityId: ids.legal };

type Json = Record<string, unknown>;
let client: Sql;

async function command(token: string, input: Json) {
  const headers = new Headers({
    'content-type': 'application/json',
    'idempotency-key': randomUUID(),
    'x-real-ip': `nm-${randomUUID()}`,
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

const readRequest = (token: string) =>
  new Request('http://127.0.0.1:3000/release-notes', { headers: clerkHeaders(token) });

const line = (over: Json = {}) => ({
  lineDate: '2026-12-31',
  supplierName: 'Example Fuels Pvt Ltd',
  releaseRef: '1000008#1',
  fuelType: 'Diesel',
  currentBalanceM3: '380',
  quantityM3: '100.125',
  location: 'Feruka',
  ...over,
});
const memo = (lines: Json[] = [line()]) => ({
  ...entity,
  commandType: 'SaveNoicMemo',
  memoDate: '2026-12-31',
  lines,
});

const report = (token: string) =>
  runTableReport(readRequest(token), 'noic-memos', {
    tenantId: ids.tenant,
    stationIds: '',
    fromDate: '2026-12-01',
    toDate: '2026-12-31',
  });

describe('NOIC memos', () => {
  beforeAll(async () => {
    process.env.APP_ENV ??= 'test';
    process.env.APP_URL ??= 'http://127.0.0.1:3000';
    process.env.AUDIT_SIGNING_KEY_ID ??= 'integration-nm-key';
    process.env.AUDIT_SIGNING_KEY ??= 'integration-nm-secret';
    client = postgres(databaseUrl!, { max: 1, prepare: false });
    await client.unsafe(`
      insert into app.tenants (id, name, slug) values ('${ids.tenant}', 'NM Tenant', 'nm-tenant')
        on conflict (id) do nothing;
      insert into app.users (id, name, email) values
        ('${ids.admin}', 'NM Admin', 'nm-admin@example.test'),
        ('${ids.finance}', 'NM Finance', 'nm-finance@example.test'),
        ('${ids.supervisor}', 'NM Supervisor', 'nm-supervisor@example.test')
        on conflict (id) do nothing;
      insert into app.memberships (id, tenant_id, identity_id, status) values
        ('${ids.adminMembership}', '${ids.tenant}', '${ids.admin}', 'ACTIVE'),
        ('${ids.financeMembership}', '${ids.tenant}', '${ids.finance}', 'ACTIVE'),
        ('${ids.supervisorMembership}', '${ids.tenant}', '${ids.supervisor}', 'ACTIVE')
        on conflict (id) do nothing;
      insert into app.legal_entities (id, tenant_id, legal_name) values
        ('${ids.legal}', '${ids.tenant}', 'NM Legal') on conflict (id) do nothing;
      insert into app.stations (id, tenant_id, legal_entity_id, code, name, status, timezone) values
        ('${ids.station}', '${ids.tenant}', '${ids.legal}', 'NMST1', 'NM Station', 'ACTIVE', 'Africa/Harare')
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

  it('uses the organisation’s name without saved details, and refuses people who may not', async () => {
    // Dated outside the report range the next test adds up.
    const early = {
      ...memo([line({ lineDate: '2026-11-30' })]),
      memoDate: '2026-11-30',
    };
    const first = await command(tokens.finance, early);
    expect(first.status).toBeLessThan(300);
    const [row] = await client<{ name: string }[]>`
      select letterhead->>'displayName' as name from app.noic_memos
      where tenant_id = ${ids.tenant} order by created_at limit 1`;
    expect(row!.name).toBe('NM Legal');
    await client`
      insert into app.sales_doc_profiles (tenant_id, legal_entity_id, display_name, address, updated_by)
      values (${ids.tenant}, ${ids.legal}, 'NM Fuel', '1 Main Road', ${ids.adminMembership})
      on conflict (tenant_id, legal_entity_id) do nothing`;
    expect((await command(tokens.supervisor, memo())).status).toBe(403);
  });

  it('saves, numbers, reports, prints and cancels a memo, and never edits it', async () => {
    expect((await command(tokens.finance, memo([line({ quantityM3: '0' })]))).status).toBe(400);
    const huge = memo([line({ currentBalanceM3: '1000000000000000000' })]);
    expect((await command(tokens.finance, huge)).status).toBe(400);
    const saved = await command(
      tokens.finance,
      memo([line(), line({ releaseRef: '1000001#1', quantityM3: '0.075' })]),
    );
    expect(saved.status).toBe(201);
    expect(saved.json.docNumber).toMatch(/^NM-2026-\d{4}$/);
    const memoId = String(saved.json.memoId);

    const screen = await getNoicMemoScreenFromRequest(readRequest(tokens.finance), entity);
    expect(screen.memos[0]).toMatchObject({ id: memoId, status: 'SAVED', version: 0 });
    expect(screen.memos[0]!.lines.map((item) => item.quantityM3)).toEqual(['100.125', '0.075']);

    const before = await report(tokens.finance);
    expect(before.rows.at(-1)).toMatchObject({ date: 'Total', quantity: '100.200' });

    for (const format of ['csv', 'xlsx', 'pdf']) {
      const query = new URLSearchParams({
        report: 'noic-memos',
        format,
        tenantId: ids.tenant,
        stationIds: '',
        fromDate: '2026-12-01',
        toDate: '2026-12-31',
      });
      const response = await exportGet(
        new Request(`http://127.0.0.1:3000/api/reports/export?${query.toString()}`, {
          headers: { ...clerkHeaders(tokens.finance), 'x-real-ip': `nm-${randomUUID()}` },
        }),
      );
      const body = Buffer.from(await response.arrayBuffer());
      expect([format, response.status]).toEqual([format, 200]);
      expect(response.headers.get('content-disposition')).toContain(`.${format}`);
      expect(body.length).toBeGreaterThan(100);
      if (format === 'csv') {
        expect(body.toString('utf8')).toContain('1000001#1');
        expect(body.toString('utf8')).toContain('100.200');
      }
    }

    const pdf = await downloadNoicMemoPdfFromRequest(readRequest(tokens.finance), {
      ...entity,
      memoId,
    });
    expect(pdf.pdf.toString('latin1')).toContain('1000001#1');
    const [audit] = await client`
      select count(*)::int as n from platform.security_events
      where tenant_id = ${ids.tenant} and event_code = 'RELEASE_NOTE.MEMO_PDF_DOWNLOADED'`;
    expect(audit!.n).toBeGreaterThan(0);

    await expect(
      client`update app.noic_memos set attention = 'Other' where id = ${memoId}`,
    ).rejects.toThrow(/cannot be edited/);
    await expect(
      client`update app.noic_memo_lines set quantity_m3 = 1 where memo_id = ${memoId}`,
    ).rejects.toThrow(/immutable/);

    const cancel = {
      ...entity,
      commandType: 'CancelNoicMemo',
      memoId,
      expectedVersion: 0,
      reason: 'Wrong quantity',
    };
    expect((await command(tokens.finance, cancel)).status).toBe(403);
    setFixtureStrongAuthentication(ids.adminSession, false);
    expect([401, 403]).toContain((await command(tokens.admin, cancel)).status);
    setFixtureStrongAuthentication(ids.adminSession, true);
    expect((await command(tokens.admin, cancel)).status).toBe(200);
    expect((await command(tokens.admin, { ...cancel, expectedVersion: 1 })).status).toBe(409);
    expect((await report(tokens.finance)).rows).toEqual([]);
  });

  it('records NOIC’s reply and never lets release notes take more than it holds', async () => {
    const saved = await command(tokens.finance, memo([line({ quantityM3: '40' })]));
    const memoId = String(saved.json.memoId);
    const before = await getNoicSordScreenFromRequest(readRequest(tokens.finance), entity);
    const waiting = before.waiting.find((item) => item.memoNumber === saved.json.docNumber)!;
    expect(waiting.waitingLitres).toBe('40000.000');

    const reply = {
      ...entity,
      commandType: 'RecordNoicSord',
      memoLineId: waiting.memoLineId,
      sordNumber: 'S-ORD22-900001',
      sordDate: '2026-12-31',
      depotName: 'Feruka',
      fuelType: 'Diesel',
      litres: '40000',
    };
    expect((await command(tokens.supervisor, reply)).status).toBe(403);
    const recorded = await command(tokens.finance, reply);
    expect(recorded.status).toBe(201);
    const sordId = String(recorded.json.sordId);
    // The same number typed another way is the same number.
    expect(
      (await command(tokens.finance, { ...reply, sordNumber: 's-ord22-900001 ' })).status,
    ).toBe(409);

    const cancelMemo = {
      ...entity,
      commandType: 'CancelNoicMemo',
      memoId,
      expectedVersion: 0,
      reason: 'Wrong',
    };
    expect((await command(tokens.admin, cancelMemo)).status).toBeGreaterThanOrEqual(400);

    const draft = async (quantity: string) => {
      const response = await command(tokens.admin, {
        ...entity,
        commandType: 'SaveReleaseNoteDraft',
        depotName: 'Feruka',
        issueDate: '2026-12-31',
        truckReg: 'NMT 0001',
        driverName: 'Example Driver',
        lines: [{ description: 'Diesel', sOrdNumber: 'S-ORD22-900001', quantity }],
      });
      expect(response.status).toBeLessThan(300);
      return String(response.json.documentId);
    };
    const issue = (documentId: string) =>
      command(tokens.admin, {
        ...entity,
        commandType: 'IssueReleaseNote',
        documentId,
        expectedVersion: 0,
      });

    // Two notes of 30,000 against 40,000, issued together: only one may succeed.
    const [first, second] = [await draft('30000'), await draft('30000')];
    const results = await Promise.all([issue(first), issue(second)]);
    expect(results.map((result) => result.status).filter((status) => status < 300)).toHaveLength(1);
    const refused = results.find((result) => result.status >= 300)!;
    expect(JSON.stringify(refused.json)).toContain('Only 10,000 litres are left');
    const issued = results[0]!.status < 300 ? first : second;

    const screen = await getNoicSordScreenFromRequest(readRequest(tokens.finance), entity);
    const sord = screen.sords.find((item) => item.id === sordId)!;
    expect(sord.leftLitres).toBe('10000.000');
    expect(sord.notes.map((note) => note.litres)).toEqual(['30000.000']);
    expect(await getNoicDepotFuelFromRequest(readRequest(tokens.finance), entity)).toEqual([
      { depotName: 'Feruka', fuelType: 'Diesel', leftLitres: '10000.000', sords: 1 },
    ]);
    expect(await getNoicDepotFuelFromRequest(readRequest(tokens.supervisor), entity)).toBeNull();

    const cancelSord = {
      ...entity,
      commandType: 'CancelNoicSord',
      sordId,
      expectedVersion: 0,
      reason: 'Typed wrongly',
    };
    expect((await command(tokens.admin, cancelSord)).status).toBeGreaterThanOrEqual(400);
    await expect(client`update app.noic_sords set litres = 1 where id = ${sordId}`).rejects.toThrow(
      /cannot be edited/,
    );

    // Cancelling the note gives the fuel back, and then the S-ORD and memo can be cancelled.
    const voided = await command(tokens.admin, {
      ...entity,
      commandType: 'VoidReleaseNote',
      documentId: issued,
      expectedVersion: 1,
      reason: 'Truck did not load',
    });
    expect(voided.status).toBe(200);
    const after = await getNoicSordScreenFromRequest(readRequest(tokens.finance), entity);
    expect(after.sords.find((item) => item.id === sordId)!.leftLitres).toBe('40000.000');
    expect((await command(tokens.admin, cancelSord)).status).toBe(200);
    expect((await command(tokens.admin, cancelMemo)).status).toBe(200);
  });

  it('hides another organisation’s memos from the runtime role', async () => {
    await client.begin(async (tx) => {
      await tx.unsafe('set local role app_runtime');
      await tx`select set_config('app.tenant_id', ${randomUUID()}, true)`;
      expect(await tx`select 1 from app.noic_memos`).toHaveLength(0);
      expect(await tx`select 1 from app.noic_memo_lines`).toHaveLength(0);
      expect(await tx`select 1 from app.noic_sords`).toHaveLength(0);
    });
  });
});
