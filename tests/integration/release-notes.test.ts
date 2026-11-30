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
import { downloadReleaseNotePdfFromRequest } from '../../src/modules/release-notes/download';
import {
  getReleaseNoteCapabilitiesFromRequest,
  getReleaseNoteFromRequest,
  getReleaseNoteRegisterFromRequest,
  listReleaseNotesFromRequest,
} from '../../src/modules/release-notes/queries';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL is required for the release notes integration tests.');
}

const ids = {
  tenant: '5e000000-0000-4000-8000-000000000001',
  legal: '5e000000-0000-4000-8000-000000000011',
  owner: '5e000000-0000-4000-8000-000000000030',
  ownerMembership: '5e000000-0000-4000-8000-000000000040',
  ownerSession: '5e000000-0000-4000-8000-000000000050',
  finance: '5e000000-0000-4000-8000-000000000031',
  financeMembership: '5e000000-0000-4000-8000-000000000041',
  financeSession: '5e000000-0000-4000-8000-000000000051',
  admin: '5e000000-0000-4000-8000-000000000032',
  adminMembership: '5e000000-0000-4000-8000-000000000042',
  adminSession: '5e000000-0000-4000-8000-000000000052',
  supervisor: '5e000000-0000-4000-8000-000000000033',
  supervisorMembership: '5e000000-0000-4000-8000-000000000043',
  supervisorSession: '5e000000-0000-4000-8000-000000000053',
  station: '5e000000-0000-4000-8000-000000000021',
  tenantB: '5e100000-0000-4000-8000-000000000001',
  legalB: '5e100000-0000-4000-8000-000000000011',
  financeB: '5e100000-0000-4000-8000-000000000031',
  financeBMembership: '5e100000-0000-4000-8000-000000000041',
  financeBSession: '5e100000-0000-4000-8000-000000000051',
};
const tokens = {
  owner: 'rn-owner-token',
  finance: 'rn-finance-token',
  admin: 'rn-admin-token',
  supervisor: 'rn-supervisor-token',
  financeB: 'rn-finance-b-token',
};

type Json = Record<string, any>;
let client: Sql;
/** Makes the names below unique, so the file can be run again on the same database. */
const run = randomUUID().slice(0, 6).toUpperCase();

async function settingsVersion(): Promise<{ expectedVersion?: number }> {
  const rows =
    await client`select version from app.release_note_settings where tenant_id = ${ids.tenant}`;
  return rows[0] ? { expectedVersion: Number(rows[0].version) } : {};
}

async function command(token: string | null, input: Json, key: string = randomUUID()) {
  const headers = new Headers({
    'content-type': 'application/json',
    'idempotency-key': key,
    'x-real-ip': `rn-${randomUUID()}`,
  });
  if (token)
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

const entity = { tenantId: ids.tenant, legalEntityId: ids.legal };
const readRequest = (token: string) =>
  new Request('http://127.0.0.1:3000/release-notes', { headers: clerkHeaders(token) });

/** A header-only JPEG: enough for the PDF writer, which embeds it as-is. */
const jpeg = (w: number, h: number): string =>
  Buffer.from([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    h >> 8,
    h & 255,
    w >> 8,
    w & 255,
    0x03,
    1,
    0x22,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1,
    0xff,
    0xd9,
  ]).toString('base64');
const SIGNATURE = jpeg(120, 40);
const STAMP = jpeg(80, 80);

const line = (over: Json = {}) => ({
  description: 'Unleaded Petrol',
  sOrdNumber: 'S-ORD 10453',
  quantity: '30000',
  unitLabel: 'Litres',
  ...over,
});

function draft(over: Json = {}) {
  return {
    ...entity,
    commandType: 'SaveReleaseNoteDraft',
    releaseOrderRef: 'T-00545',
    buyerName: 'Triumph Energy (Pvt) Ltd',
    depotName: 'Feruka Depot',
    depotAttention: 'The Depot Manager',
    issueDate: '2026-11-30',
    truckReg: 'AEJ 1234',
    trailerReg: 'AEJ 1235',
    transporterName: 'Moyo Haulage',
    driverName: 'Tendai Moyo',
    driverIdNumber: '63-123456 A 42',
    lines: [line()],
    ...over,
  };
}

async function issued(token = tokens.finance, over: Json = {}) {
  const saved = await command(token, draft(over));
  expect(saved.status).toBe(201);
  const done = await command(token, {
    ...entity,
    commandType: 'IssueReleaseNote',
    documentId: saved.json.documentId,
    expectedVersion: saved.json.version,
  });
  expect(done.status).toBe(200);
  return { documentId: saved.json.documentId as string, ...done.json } as Json;
}

describe('release notes PostgreSQL persistence (DEC-059)', () => {
  beforeAll(async () => {
    process.env.APP_ENV ??= 'test';
    process.env.APP_URL ??= 'http://127.0.0.1:3000';
    process.env.AUDIT_SIGNING_KEY_ID ??= 'integration-rn-key';
    process.env.AUDIT_SIGNING_KEY ??= 'integration-rn-secret';
    client = postgres(databaseUrl!, { max: 1, prepare: false });
    await client.unsafe(`
      insert into app.tenants (id, name, slug) values
        ('${ids.tenant}', 'RN Tenant', 'rn-tenant'),
        ('${ids.tenantB}', 'RN Tenant B', 'rn-tenant-b')
        on conflict (id) do nothing;
      insert into app.users (id, name, email) values
        ('${ids.owner}', 'RN Owner', 'rn-owner@example.test'),
        ('${ids.finance}', 'RN Finance', 'rn-finance@example.test'),
        ('${ids.admin}', 'RN Admin', 'rn-admin@example.test'),
        ('${ids.supervisor}', 'RN Supervisor', 'rn-supervisor@example.test'),
        ('${ids.financeB}', 'RN Finance B', 'rn-finance-b@example.test')
        on conflict (id) do nothing;
      insert into app.memberships (id, tenant_id, identity_id, status) values
        ('${ids.ownerMembership}', '${ids.tenant}', '${ids.owner}', 'ACTIVE'),
        ('${ids.financeMembership}', '${ids.tenant}', '${ids.finance}', 'ACTIVE'),
        ('${ids.adminMembership}', '${ids.tenant}', '${ids.admin}', 'ACTIVE'),
        ('${ids.supervisorMembership}', '${ids.tenant}', '${ids.supervisor}', 'ACTIVE'),
        ('${ids.financeBMembership}', '${ids.tenantB}', '${ids.financeB}', 'ACTIVE')
        on conflict (id) do nothing;
      insert into app.legal_entities (id, tenant_id, legal_name) values
        ('${ids.legal}', '${ids.tenant}', 'RN Legal'),
        ('${ids.legalB}', '${ids.tenantB}', 'RN Legal B')
        on conflict (id) do nothing;
      insert into app.stations (id, tenant_id, legal_entity_id, code, name, status, timezone) values
        ('${ids.station}', '${ids.tenant}', '${ids.legal}', 'RNST1', 'RN Station', 'ACTIVE', 'Africa/Harare')
        on conflict (id) do nothing;
      insert into app.membership_role_assignments
        (tenant_id, membership_id, role_code, scope_type, legal_entity_id, station_id)
      values
        ('${ids.tenant}', '${ids.ownerMembership}', 'OWNER', 'TENANT', null, null),
        ('${ids.tenant}', '${ids.financeMembership}', 'FINANCE', 'LEGAL_ENTITY', '${ids.legal}', null),
        ('${ids.tenant}', '${ids.adminMembership}', 'ADMINISTRATOR', 'TENANT', null, null),
        ('${ids.tenant}', '${ids.supervisorMembership}', 'SUPERVISOR', 'STATION', '${ids.legal}', '${ids.station}'),
        ('${ids.tenantB}', '${ids.financeBMembership}', 'FINANCE', 'LEGAL_ENTITY', '${ids.legalB}', null)
        on conflict do nothing;
      insert into app.sales_doc_profiles (tenant_id, legal_entity_id, display_name, address, updated_by)
        values ('${ids.tenant}', '${ids.legal}', 'Shanda Fuel (Pvt) Ltd', '1 Main Road, Harare', '${ids.adminMembership}')
        on conflict (tenant_id, legal_entity_id) do nothing;
    `);
    for (const [session, token, user, tenant] of [
      [ids.ownerSession, tokens.owner, ids.owner, ids.tenant],
      [ids.financeSession, tokens.finance, ids.finance, ids.tenant],
      [ids.adminSession, tokens.admin, ids.admin, ids.tenant],
      [ids.supervisorSession, tokens.supervisor, ids.supervisor, ids.tenant],
      [ids.financeBSession, tokens.financeB, ids.financeB, ids.tenantB],
    ] as const) {
      await seedClerkSession(client, session, token, user, true);
      await seedActiveStepUp(client, session, tenant);
    }
  });

  afterAll(async () => client?.end());

  it('denies anonymous callers and roles that may not use release notes', async () => {
    expect((await command('', draft())).status).toBe(401);
    expect((await command(tokens.supervisor, draft())).status).toBe(403);
    await expect(
      listReleaseNotesFromRequest(readRequest(tokens.supervisor), entity),
    ).rejects.toThrow();
  });

  it('keeps the stamp, signatures and numbering to the owner, with a fresh identity check', async () => {
    const stamp = { ...entity, commandType: 'SetReleaseNoteStamp', stampJpegBase64: STAMP };
    expect((await command(tokens.finance, stamp)).status).toBe(403);
    // An administrator can apply a stored stamp but may not load or change it.
    expect((await command(tokens.admin, stamp)).status).toBe(403);
    expect(
      (
        await command(tokens.admin, {
          ...entity,
          commandType: 'SaveReleaseNoteSignatory',
          fullName: 'Nope',
          signatureJpegBase64: SIGNATURE,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await command(tokens.admin, {
          ...entity,
          commandType: 'SaveReleaseNoteSettings',
          numberPrefix: 'XX',
        })
      ).status,
    ).toBe(403);
    // Not a JPEG: refused before anything is stored.
    expect(
      (await command(tokens.owner, { ...stamp, stampJpegBase64: 'iVBORw0KGgoAAAA=' })).status,
    ).toBe(400);
    // The owner without a fresh identity check is turned away.
    setFixtureStrongAuthentication(ids.ownerSession, false);
    const stale = await command(tokens.owner, stamp);
    expect([401, 403]).toContain(stale.status);
    setFixtureStrongAuthentication(ids.ownerSession, true);
    const loaded = await command(tokens.owner, { ...stamp, ...(await settingsVersion()) });
    expect(loaded.status).toBe(200);
    const [row] = await client`
      select stamp_authorised_by, stamp_authorised_at is not null as has_time, version
      from app.release_note_settings where tenant_id = ${ids.tenant}`;
    expect(row!.stamp_authorised_by).toBe(ids.ownerMembership);
    expect(row!.has_time).toBe(true);
    const stale2 = await command(tokens.owner, { ...stamp, expectedVersion: 99 });
    expect(stale2.status).toBe(409);
  });

  it('shows the stamp and signature pictures to the owner only', async () => {
    const owner = await getReleaseNoteRegisterFromRequest(readRequest(tokens.owner), entity);
    expect(owner.settings.hasStamp).toBe(true);
    expect(owner.settings.stampJpegBase64).toBe(STAMP);
    const finance = await getReleaseNoteRegisterFromRequest(readRequest(tokens.finance), entity);
    expect(finance.settings.hasStamp).toBe(true);
    expect(finance.settings.stampJpegBase64).toBeNull();
    const caps = (token: string) =>
      getReleaseNoteCapabilitiesFromRequest(readRequest(token), entity);
    expect(await caps(tokens.owner)).toEqual({
      create: true,
      issue: true,
      void: true,
      manageTrucks: true,
      sign: true,
      manageAuthority: true,
    });
    expect(await caps(tokens.admin)).toMatchObject({
      sign: true,
      manageAuthority: false,
      void: true,
    });
    expect(await caps(tokens.finance)).toMatchObject({
      create: true,
      issue: true,
      void: false,
      sign: false,
      manageAuthority: false,
    });
  });

  it('saves a typed truck and driver automatically, and recognises them again', async () => {
    const first = await command(
      tokens.finance,
      draft({ truckReg: `ZXY ${run}`, driverName: `Auto Driver ${run}` }),
    );
    expect(first.status).toBe(201);
    const again = await command(
      tokens.finance,
      draft({
        truckReg: `zxy${run.toLowerCase()}`,
        driverName: `auto driver ${run.toLowerCase()}`,
        trailerReg: 'different',
      }),
    );
    expect(again.status).toBe(201);
    const trucks = await client`
      select count(*)::int as n from app.release_note_trucks
      where tenant_id = ${ids.tenant} and upper(replace(truck_reg, ' ', '')) = ${'ZXY' + run}`;
    expect(trucks[0]!.n).toBe(1);
    const drivers = await client`
      select count(*)::int as n from app.release_note_drivers
      where tenant_id = ${ids.tenant} and lower(full_name) = ${'auto driver ' + run.toLowerCase()}`;
    expect(drivers[0]!.n).toBe(1);
    // Both notes point at the one saved truck, and keep what was typed on each.
    const rows = await client`
      select truck_id, trailer_reg from app.release_notes
      where id in (${first.json.documentId}, ${again.json.documentId}) order by created_at`;
    expect(rows[0]!.truck_id).toBe(rows[1]!.truck_id);
    expect(rows[1]!.trailer_reg).toBe('different');
    // Left unticked, a truck is not saved.
    const unsaved = await command(
      tokens.finance,
      draft({
        truckReg: `NOSAVE ${run}`,
        driverName: `No Save ${run}`,
        rememberTruck: false,
        rememberDriver: false,
      }),
    );
    expect(unsaved.status).toBe(201);
    const none = await client`
      select (select count(*) from app.release_note_trucks where tenant_id = ${ids.tenant} and truck_reg = ${'NOSAVE ' + run})::int as t,
             (select count(*) from app.release_note_drivers where tenant_id = ${ids.tenant} and full_name = ${'No Save ' + run})::int as d`;
    expect(none[0]).toMatchObject({ t: 0, d: 0 });
  });

  it('copies a saved truck from the register, and refuses one that is no longer in use', async () => {
    const created = await command(tokens.finance, {
      ...entity,
      commandType: 'SaveReleaseNoteTruck',
      truckReg: `REG ${run}`,
      trailerReg: `TRL ${run}`,
      transporterName: 'Register Haulage',
    });
    expect(created.status).toBe(201);
    const duplicate = await command(tokens.finance, {
      ...entity,
      commandType: 'SaveReleaseNoteTruck',
      truckReg: `reg${run.toLowerCase()}`,
    });
    expect(duplicate.status).toBe(409);
    // Whatever the screen sent, a saved truck is printed as the register has it.
    const picked = await command(
      tokens.finance,
      draft({ truckId: created.json.truckId, truckReg: 'SOMETHING ELSE', trailerReg: 'X' }),
    );
    expect(picked.status).toBe(201);
    const detail = await getReleaseNoteFromRequest(readRequest(tokens.finance), {
      ...entity,
      documentId: picked.json.documentId,
    });
    expect(detail).toMatchObject({
      truckReg: `REG ${run}`,
      trailerReg: `TRL ${run}`,
      transporterName: 'Register Haulage',
    });
    const stopped = await command(tokens.finance, {
      ...entity,
      commandType: 'SaveReleaseNoteTruck',
      truckId: created.json.truckId,
      expectedVersion: created.json.version,
      truckReg: `REG ${run}`,
      status: 'INACTIVE',
    });
    expect(stopped.status).toBe(200);
    expect((await command(tokens.finance, draft({ truckId: created.json.truckId }))).status).toBe(
      422,
    );
    expect(
      (await command(tokens.finance, draft({ truckReg: `reg ${run.toLowerCase()}` }))).status,
    ).toBe(422);
  });

  it('stores each draft edit as a new revision and refuses a stale copy', async () => {
    const saved = await command(tokens.finance, draft());
    expect(saved.status).toBe(201);
    expect(saved.json.totalQuantity).toBe('30000.000');
    const edited = await command(
      tokens.finance,
      draft({
        documentId: saved.json.documentId,
        expectedVersion: saved.json.version,
        lines: [
          line({ quantity: '12000.5' }),
          line({ description: 'Diesel', sOrdNumber: 'S-ORD 2', quantity: '0.25' }),
        ],
      }),
    );
    expect(edited.status).toBe(201);
    expect(edited.json.totalQuantity).toBe('12000.750');
    const rows = await client`
      select revision, count(*)::int as n from app.release_note_lines
      where document_id = ${saved.json.documentId} group by revision order by revision`;
    expect(rows.map((r) => [r.revision, r.n])).toEqual([
      [1, 1],
      [2, 2],
    ]);
    const detail = await getReleaseNoteFromRequest(readRequest(tokens.finance), {
      ...entity,
      documentId: saved.json.documentId,
    });
    expect(detail.lines.map((l) => l.sOrdNumber)).toEqual(['S-ORD 10453', 'S-ORD 2']);
    const stale = await command(
      tokens.finance,
      draft({ documentId: saved.json.documentId, expectedVersion: saved.json.version }),
    );
    expect(stale.status).toBe(409);
  });

  it('rejects bad input without writing anything', async () => {
    const count = async () =>
      (
        await client`select count(*)::int as n from app.release_notes where tenant_id = ${ids.tenant}`
      )[0]!.n;
    const before = await count();
    expect((await command(tokens.finance, draft({ lines: [] }))).status).toBe(400);
    expect(
      (await command(tokens.finance, draft({ lines: [line({ quantity: 30000 })] }))).status,
    ).toBe(400);
    expect(
      (await command(tokens.finance, draft({ lines: [line({ quantity: '0' })] }))).status,
    ).toBe(400);
    expect(
      (await command(tokens.finance, draft({ lines: [line({ sOrdNumber: ' ' })] }))).status,
    ).toBe(400);
    expect((await command(tokens.finance, draft({ validUntil: '2026-01-01' }))).status).toBe(400);
    expect((await command(tokens.finance, draft({ signMode: 'STORED' }))).status).toBe(400);
    expect(
      (await command(tokens.finance, draft({ signMode: 'HAND', signatoryId: randomUUID() })))
        .status,
    ).toBe(400);
    expect((await command(tokens.finance, draft({ customerId: randomUUID() }))).status).toBe(404);
    expect(
      (await command(tokens.finance, draft({ lines: [line({ productId: randomUUID() })] }))).status,
    ).toBe(404);
    expect(await count()).toBe(before);
  });

  it('gives gap-free numbers per company and year, even when issued at the same time', async () => {
    const drafts = await Promise.all(
      Array.from({ length: 5 }, () => command(tokens.finance, draft())),
    );
    for (const d of drafts) expect(d.status).toBe(201);
    const results = await Promise.all(
      drafts.map((d) =>
        command(tokens.finance, {
          ...entity,
          commandType: 'IssueReleaseNote',
          documentId: d.json.documentId,
          expectedVersion: d.json.version,
        }),
      ),
    );
    for (const r of results) expect(r.status).toBe(200);
    const seqs = (
      await client`select doc_seq from app.release_notes
        where tenant_id = ${ids.tenant} and legal_entity_id = ${ids.legal} and doc_year = 2026
          and doc_number is not null order by doc_seq`
    ).map((r) => r.doc_seq as number);
    expect(seqs).toEqual(Array.from({ length: seqs.length }, (_, i) => i + 1));
    expect(results[0]!.json.docNumber).toMatch(/^RN-2026-\d{4}$/);
  });

  it('refuses to issue until the company has a letterhead', async () => {
    const other = { tenantId: ids.tenantB, legalEntityId: ids.legalB };
    const saved = await command(tokens.financeB, draft({ ...other }));
    expect(saved.status).toBe(201);
    const refused = await command(tokens.financeB, {
      ...other,
      commandType: 'IssueReleaseNote',
      documentId: saved.json.documentId,
      expectedVersion: saved.json.version,
    });
    expect(refused.status).toBe(422);
  });

  it('makes an issued note unchangeable, even straight in the database', async () => {
    const note = await issued();
    const edit = await command(
      tokens.finance,
      draft({ documentId: note.documentId, expectedVersion: note.version }),
    );
    expect(edit.status).toBe(422);
    for (const statement of [
      client`update app.release_notes set total_quantity = 1 where id = ${note.documentId}`,
      client`update app.release_notes set truck_reg = 'OTHER' where id = ${note.documentId}`,
      client`update app.release_notes set authority = '{}'::jsonb where id = ${note.documentId}`,
      client`update app.release_notes set status = 'DRAFT' where id = ${note.documentId}`,
    ]) {
      await expect(statement).rejects.toThrow(/cannot be edited|cannot go back/);
    }
    await expect(
      client`update app.release_note_lines set quantity = 1 where document_id = ${note.documentId}`,
    ).rejects.toThrow(/immutable/);
    const again = await command(tokens.finance, {
      ...entity,
      commandType: 'IssueReleaseNote',
      documentId: note.documentId,
      expectedVersion: note.version,
    });
    expect(again.status).toBe(422);
  });

  it('replays an issue with the same idempotency key without taking a second number', async () => {
    const saved = await command(tokens.finance, draft());
    const body = {
      ...entity,
      commandType: 'IssueReleaseNote',
      documentId: saved.json.documentId,
      expectedVersion: saved.json.version,
    };
    const key = randomUUID();
    const first = await command(tokens.finance, body, key);
    const second = await command(tokens.finance, body, key);
    expect(second.status).toBe(first.status);
    expect(second.json.docNumber).toBe(first.json.docNumber);
    expect((await command(tokens.finance, { ...body, expectedVersion: 7 }, key)).status).toBe(409);
  });

  it('puts a stored signature and the stamp on a note only when the owner allowed them', async () => {
    const signer = await command(tokens.owner, {
      ...entity,
      commandType: 'SaveReleaseNoteSignatory',
      fullName: `A. Owner ${run}`,
      jobTitle: 'Director',
      signatureJpegBase64: SIGNATURE,
    });
    expect(signer.status).toBe(201);
    const unsigned = await command(tokens.owner, {
      ...entity,
      commandType: 'SaveReleaseNoteSignatory',
      fullName: `No Picture ${run}`,
    });
    expect(unsigned.status).toBe(201);

    // A person with no stored signature cannot be used for a stored one.
    const noPicture = await command(
      tokens.admin,
      draft({ signMode: 'STORED', signatoryId: unsigned.json.signatoryId }),
    );
    expect(noPicture.status).toBe(201);
    const refusedNoPicture = await command(tokens.admin, {
      ...entity,
      commandType: 'IssueReleaseNote',
      documentId: noPicture.json.documentId,
      expectedVersion: noPicture.json.version,
    });
    expect(refusedNoPicture.status).toBe(422);

    const prepared = await command(
      tokens.finance,
      draft({ signMode: 'STORED', signatoryId: signer.json.signatoryId, applyStamp: true }),
    );
    expect(prepared.status).toBe(201);
    const issue = {
      ...entity,
      commandType: 'IssueReleaseNote',
      documentId: prepared.json.documentId,
      expectedVersion: prepared.json.version,
    };
    // Finance may prepare it but may not apply the owner's signature or stamp.
    expect((await command(tokens.finance, issue)).status).toBe(403);
    const [before] =
      await client`select status from app.release_notes where id = ${prepared.json.documentId}`;
    expect(before!.status).toBe('DRAFT');
    // An administrator without a fresh identity check is turned away too.
    setFixtureStrongAuthentication(ids.adminSession, false);
    expect([401, 403]).toContain((await command(tokens.admin, issue)).status);
    setFixtureStrongAuthentication(ids.adminSession, true);
    const done = await command(tokens.admin, issue);
    expect(done.status).toBe(200);
    expect(done.json).toMatchObject({ stampApplied: true, signMode: 'STORED' });
    // The audit result names what was applied but carries no picture.
    expect(JSON.stringify(done.json)).not.toContain('/9j/');

    const note = await getReleaseNoteFromRequest(
      readRequest(tokens.finance),
      { ...entity, documentId: prepared.json.documentId },
      undefined,
      { withPictures: true },
    );
    expect(note.authority?.signatory).toMatchObject({
      name: `A. Owner ${run}`,
      title: 'Director',
      signatureJpegBase64: SIGNATURE,
    });
    expect(note.authority?.stamp?.stampJpegBase64).toBe(STAMP);
    // The screen copy never carries the pictures.
    const screen = await getReleaseNoteFromRequest(readRequest(tokens.finance), {
      ...entity,
      documentId: prepared.json.documentId,
    });
    expect(JSON.stringify(screen)).not.toContain('/9j/');

    // The owner changes the stored signature and removes the stamp; the issued note is unchanged.
    const stampRow =
      await client`select version from app.release_note_settings where tenant_id = ${ids.tenant}`;
    expect(
      (
        await command(tokens.owner, {
          ...entity,
          commandType: 'SetReleaseNoteStamp',
          ...(await settingsVersion()),
          stampJpegBase64: null,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await command(tokens.owner, {
          ...entity,
          commandType: 'SaveReleaseNoteSignatory',
          signatoryId: signer.json.signatoryId,
          expectedVersion: signer.json.version,
          fullName: `A. Owner ${run}`,
          signatureJpegBase64: jpeg(60, 20),
        })
      ).status,
    ).toBe(200);
    const after = await getReleaseNoteFromRequest(
      readRequest(tokens.finance),
      { ...entity, documentId: prepared.json.documentId },
      undefined,
      { withPictures: true },
    );
    expect(after.authority?.signatory?.signatureJpegBase64).toBe(SIGNATURE);
    expect(after.authority?.stamp?.stampJpegBase64).toBe(STAMP);

    // With the stamp gone, a note asking for it cannot be issued.
    const wantsStamp = await command(tokens.admin, draft({ applyStamp: true }));
    const refused = await command(tokens.admin, {
      ...entity,
      commandType: 'IssueReleaseNote',
      documentId: wantsStamp.json.documentId,
      expectedVersion: wantsStamp.json.version,
    });
    expect(refused.status).toBe(422);
    // Re-load the stamp for the PDF test below.
    const latest =
      await client`select version from app.release_note_settings where tenant_id = ${ids.tenant}`;
    await command(tokens.owner, {
      ...entity,
      commandType: 'SetReleaseNoteStamp',
      ...(await settingsVersion()),
      stampJpegBase64: STAMP,
    });
  });

  it('lets a note be signed by hand without any stored picture or extra permission', async () => {
    const note = await issued(tokens.finance, { signMode: 'HAND', applyStamp: false });
    const detail = await getReleaseNoteFromRequest(
      readRequest(tokens.finance),
      { ...entity, documentId: note.documentId },
      undefined,
      { withPictures: true },
    );
    expect(detail.authority).toEqual({ signMode: 'HAND', signatory: null, stamp: null });
  });

  it('voids only an issued note, with a reason, keeping its number', async () => {
    const note = await issued();
    const void_ = {
      ...entity,
      commandType: 'VoidReleaseNote',
      documentId: note.documentId,
      expectedVersion: note.version,
      reason: 'Wrong truck',
    };
    expect((await command(tokens.finance, void_)).status).toBe(403);
    expect((await command(tokens.admin, { ...void_, reason: ' ' })).status).toBe(400);
    const done = await command(tokens.admin, void_);
    expect(done.status).toBe(200);
    const detail = await getReleaseNoteFromRequest(readRequest(tokens.finance), {
      ...entity,
      documentId: note.documentId,
    });
    expect(detail).toMatchObject({
      status: 'VOIDED',
      docNumber: note.docNumber,
      voidReason: 'Wrong truck',
    });
    expect(
      (await command(tokens.admin, { ...void_, expectedVersion: done.json.version })).status,
    ).toBe(422);
    await expect(
      client`update app.release_notes set void_reason = 'changed' where id = ${note.documentId}`,
    ).rejects.toThrow(/voided release note cannot change/);
    const draftNote = await command(tokens.finance, draft());
    expect(
      (
        await command(tokens.admin, {
          ...void_,
          documentId: draftNote.json.documentId,
          expectedVersion: draftNote.json.version,
        })
      ).status,
    ).toBe(422);
  });

  it('keeps one company away from another and from other tenants', async () => {
    const note = await issued();
    const asOther = {
      tenantId: ids.tenantB,
      legalEntityId: ids.legalB,
      documentId: note.documentId,
    };
    await expect(
      getReleaseNoteFromRequest(readRequest(tokens.financeB), asOther),
    ).rejects.toThrow();
    await expect(
      getReleaseNoteFromRequest(readRequest(tokens.financeB), {
        ...entity,
        documentId: note.documentId,
      }),
    ).rejects.toThrow();
    expect(
      (
        await command(tokens.financeB, {
          ...entity,
          commandType: 'IssueReleaseNote',
          documentId: note.documentId,
          expectedVersion: 0,
        })
      ).status,
    ).toBe(403);
    const listB = await listReleaseNotesFromRequest(readRequest(tokens.financeB), {
      tenantId: ids.tenantB,
      legalEntityId: ids.legalB,
    });
    expect(listB.some((row) => row.id === note.documentId)).toBe(false);
  });

  it('downloads the PDF with the stored pictures and records the download', async () => {
    const signer = (
      await getReleaseNoteRegisterFromRequest(readRequest(tokens.owner), entity)
    ).signatories.find((s) => s.fullName === `A. Owner ${run}`)!;
    const note = await issued(tokens.admin, {
      signMode: 'STORED',
      signatoryId: signer.signatoryId,
      applyStamp: true,
    });
    const { filename, pdf } = await downloadReleaseNotePdfFromRequest(readRequest(tokens.finance), {
      ...entity,
      documentId: note.documentId,
    });
    expect(pdf.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
    expect(filename).toBe(`${note.docNumber}.pdf`);
    const out = pdf.toString('latin1');
    expect(out).toContain('RELEASE NOTE');
    expect(out).toContain('S-ORD 10453');
    expect(out).toContain(`A. Owner ${run}`);
    expect((out.match(/\/Subtype \/Image/g) ?? []).length).toBe(2);
    const [event] = await client`
      select count(*)::int as n from platform.security_events
      where tenant_id = ${ids.tenant} and event_code = 'RELEASE_NOTE.PDF_DOWNLOADED'`;
    expect(event!.n).toBeGreaterThan(0);
    await expect(
      downloadReleaseNotePdfFromRequest(readRequest(tokens.financeB), {
        tenantId: ids.tenantB,
        legalEntityId: ids.legalB,
        documentId: note.documentId,
      }),
    ).rejects.toThrow();
    await expect(
      downloadReleaseNotePdfFromRequest(readRequest(tokens.supervisor), {
        ...entity,
        documentId: note.documentId,
      }),
    ).rejects.toThrow();
  });

  it('never writes a stamp or signature picture into the signed audit trail', async () => {
    const rows = await client`
      select event_code, e::text as row from platform.security_events e
      where tenant_id = ${ids.tenant} and event_code like 'RELEASE_NOTE.%'`;
    const codes = new Set(rows.map((r) => r.event_code));
    for (const code of [
      'RELEASE_NOTE.DRAFT_SAVED',
      'RELEASE_NOTE.ISSUED',
      'RELEASE_NOTE.VOIDED',
      'RELEASE_NOTE.STAMP_CHANGED',
      'RELEASE_NOTE.SIGNATORY_SAVED',
      'RELEASE_NOTE.TRUCK_SAVED',
    ]) {
      expect(codes.has(code)).toBe(true);
    }
    for (const row of rows) {
      expect(row.row).not.toContain(SIGNATURE);
      expect(row.row).not.toContain(STAMP);
    }
  });

  it('lists notes newest first and filters by status', async () => {
    const all = await listReleaseNotesFromRequest(readRequest(tokens.finance), entity);
    expect(all.length).toBeGreaterThan(5);
    const voided = await listReleaseNotesFromRequest(readRequest(tokens.finance), {
      ...entity,
      status: 'VOIDED',
    });
    expect(voided.every((row) => row.status === 'VOIDED')).toBe(true);
  });
});
