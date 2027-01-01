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
    // A login links to one signer per company, so a re-run frees the links an earlier run made.
    await client`update app.release_note_signatories set membership_id = null where tenant_id = ${ids.tenant}`;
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

  it('keeps drafts open without their S-ORD numbers, and will not issue one until they are filled in (DEC-066)', async () => {
    const blank = (over: Json = {}) => draft({ lines: [line({ sOrdNumber: '' })], ...over });
    const saved = await Promise.all(
      Array.from({ length: 12 }, () => command(tokens.finance, blank())),
    );
    expect(saved.every((r) => r.status === 201)).toBe(true);
    const first = saved[0]!.json;

    // The note shows what is missing, in plain words.
    const detail = await getReleaseNoteFromRequest(readRequest(tokens.finance), {
      ...entity,
      documentId: first.documentId,
    });
    expect(detail.missingSOrd).toEqual(['Unleaded Petrol']);
    const asRow = (await listReleaseNotesFromRequest(readRequest(tokens.finance), entity)).find(
      (row) => row.id === first.documentId,
    );
    expect(asRow?.missingSOrdCount).toBe(1);

    // Issuing is refused with a clear message, and nothing changes: no number is used.
    const refused = await command(tokens.finance, {
      ...entity,
      commandType: 'IssueReleaseNote',
      documentId: first.documentId,
      expectedVersion: first.version,
    });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.json)).toMatch(/S-ORD number is missing for Unleaded Petrol/);
    const after =
      await client`select status, doc_number from app.release_notes where id = ${first.documentId}`;
    expect(after[0]).toMatchObject({ status: 'DRAFT', doc_number: null });

    // The database refuses it too, even if the application code were bypassed.
    await expect(
      client`update app.release_notes set status = 'ISSUED' where id = ${first.documentId}`,
    ).rejects.toThrow(/no S-ORD number/);

    // Come back later, add the number, and it issues normally.
    const filled = await command(
      tokens.finance,
      draft({
        documentId: first.documentId,
        expectedVersion: first.version,
        lines: [line({ sOrdNumber: 'S-ORD 77001' })],
      }),
    );
    expect(filled.status).toBe(201);
    const done = await command(tokens.finance, {
      ...entity,
      commandType: 'IssueReleaseNote',
      documentId: first.documentId,
      expectedVersion: filled.json.version,
    });
    expect(done.status).toBe(200);
    expect(done.json.docNumber).toBeTruthy();

    // A whitespace-only number counts as blank.
    const spaces = await command(tokens.finance, blank({ lines: [line({ sOrdNumber: '   ' })] }));
    expect(spaces.status).toBe(201);
    const stillRefused = await command(tokens.finance, {
      ...entity,
      commandType: 'IssueReleaseNote',
      documentId: spaces.json.documentId,
      expectedVersion: spaces.json.version,
    });
    expect(stillRefused.status).toBe(422);

    // Every draft stays in the list however small the limit for finished notes is.
    const limited = await listReleaseNotesFromRequest(readRequest(tokens.finance), {
      ...entity,
      limit: 1,
    });
    const draftIds = new Set(limited.filter((row) => row.status === 'DRAFT').map((row) => row.id));
    for (const result of saved.slice(1)) expect(draftIds.has(result.json.documentId)).toBe(true);
  });

  it('lets a draft be removed, and only a draft (DEC-066)', async () => {
    const made = await command(tokens.finance, draft());
    const gone = await command(tokens.finance, {
      ...entity,
      commandType: 'DiscardReleaseNoteDraft',
      documentId: made.json.documentId,
      expectedVersion: made.json.version,
    });
    expect(gone.status).toBe(200);
    expect(gone.json.status).toBe('DISCARDED');

    // It leaves the list and can no longer be opened, issued, edited or removed again.
    const rows = await listReleaseNotesFromRequest(readRequest(tokens.finance), entity);
    expect(rows.some((row) => row.id === made.json.documentId)).toBe(false);
    await expect(
      getReleaseNoteFromRequest(readRequest(tokens.finance), {
        ...entity,
        documentId: made.json.documentId,
      }),
    ).rejects.toThrow(/not found/i);
    for (const attempt of [
      { commandType: 'IssueReleaseNote' },
      { commandType: 'DiscardReleaseNoteDraft' },
    ]) {
      const again = await command(tokens.finance, {
        ...entity,
        ...attempt,
        documentId: made.json.documentId,
        expectedVersion: gone.json.version,
      });
      expect(again.status).toBe(422);
    }
    const edit = await command(
      tokens.finance,
      draft({ documentId: made.json.documentId, expectedVersion: gone.json.version }),
    );
    expect(edit.status).toBe(422);
    const kept = await client`
      select status, doc_number, discarded_by is not null as who from app.release_notes
      where id = ${made.json.documentId}`;
    expect(kept[0]).toMatchObject({ status: 'DISCARDED', doc_number: null, who: true });

    // An issued note cannot be removed, in the application or in the database.
    const issued = await command(tokens.finance, draft());
    const done = await command(tokens.finance, {
      ...entity,
      commandType: 'IssueReleaseNote',
      documentId: issued.json.documentId,
      expectedVersion: issued.json.version,
    });
    expect(done.status).toBe(200);
    const refused = await command(tokens.finance, {
      ...entity,
      commandType: 'DiscardReleaseNoteDraft',
      documentId: issued.json.documentId,
      expectedVersion: done.json.version,
    });
    expect(refused.status).toBe(422);
    await expect(
      client`update app.release_notes set status = 'DISCARDED', discarded_at = now(),
        discarded_by = issued_by where id = ${issued.json.documentId}`,
    ).rejects.toThrow();
    // A removed draft cannot be brought back by writing to the database either.
    await expect(
      client`update app.release_notes set status = 'DRAFT', discarded_at = null, discarded_by = null
        where id = ${made.json.documentId}`,
    ).rejects.toThrow(/discarded release note cannot change/);
  });

  it('lets the person pick the date on the note when issuing it (DEC-066)', async () => {
    const make = async (over: Json = {}) => {
      const result = await command(tokens.finance, draft({ issueDate: '2026-03-10', ...over }));
      expect(result.status).toBe(201);
      return result.json;
    };
    const issue = (made: Json, extra: Json = {}) =>
      command(tokens.finance, {
        ...entity,
        commandType: 'IssueReleaseNote',
        documentId: made.documentId,
        expectedVersion: made.version,
        ...extra,
      });
    const read = async (id: string) =>
      (
        await client`select issue_date::text as d, doc_year, doc_number from app.release_notes where id = ${id}`
      )[0]!;

    // Left out, the date the draft was written with stays.
    const kept = await make();
    expect((await issue(kept)).status).toBe(200);
    expect(await read(kept.documentId)).toMatchObject({ d: '2026-03-10', doc_year: 2026 });

    // Another date is used on the note and decides the numbering year.
    const moved = await make();
    const chosen = await issue(moved, { issueDate: '2027-01-05' });
    expect(chosen.status).toBe(200);
    expect(await read(moved.documentId)).toMatchObject({ d: '2027-01-05', doc_year: 2027 });
    expect(chosen.json.docNumber).toMatch(/2027/);

    // A date that is not real, or lies after "valid until", is refused and nothing is used up.
    const bad = await make({ validUntil: '2026-03-20' });
    expect((await issue(bad, { issueDate: '2026-02-31' })).status).toBe(400);
    expect((await issue(bad, { issueDate: '2026-04-01' })).status).toBe(400);
    expect((await issue(bad, { issueDate: 'tomorrow' })).status).toBe(400);
    expect(await read(bad.documentId)).toMatchObject({ d: '2026-03-10', doc_number: null });
    expect((await issue(bad, { issueDate: '2026-03-15' })).status).toBe(200);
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
      (await command(tokens.finance, draft({ lines: [line({ sOrdNumber: 'x'.repeat(41) })] })))
        .status,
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

  it('uses the organisation’s name until company details are saved', async () => {
    const other = { tenantId: ids.tenantB, legalEntityId: ids.legalB };
    const saved = await command(tokens.financeB, draft({ ...other }));
    expect(saved.status).toBe(201);
    const issuedNow = await command(tokens.financeB, {
      ...other,
      commandType: 'IssueReleaseNote',
      documentId: saved.json.documentId,
      expectedVersion: saved.json.version,
    });
    expect(issuedNow.status).toBe(200);
    const [row] = await client<{ name: string; legal: string }[]>`
      select n.letterhead->>'displayName' as name, e.legal_name as legal
      from app.release_notes n
      join app.legal_entities e on e.tenant_id = n.tenant_id and e.id = n.legal_entity_id
      where n.id = ${saved.json.documentId}`;
    expect(row!.name).toBe(row!.legal);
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
      contactNumber: '0771 111 222',
      membershipId: ids.ownerMembership,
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
    // The signer has not approved yet: the administrator cannot apply someone else's signature.
    const waiting = await command(tokens.admin, issue);
    expect(waiting.status).toBe(422);
    expect(JSON.stringify(waiting.json)).toContain('must approve');
    // Only the signer's own login can approve it; an administrator cannot approve for them.
    const approveBody = {
      ...entity,
      commandType: 'ApproveReleaseNoteSignature',
      documentId: prepared.json.documentId,
    };
    expect((await command(tokens.finance, approveBody)).status).toBe(403);
    expect((await command(tokens.admin, approveBody)).status).toBe(403);
    expect((await command(tokens.owner, approveBody)).status).toBe(200);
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
      contactNumber: '0771 111 222',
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
    expect(detail.authority).toEqual({
      signMode: 'HAND',
      signatory: null,
      signatory2: null,
      signatory3: null,
      signatory4: null,
      stamp: null,
    });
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
    const prepared = await command(
      tokens.admin,
      draft({ signMode: 'STORED', signatoryId: signer.signatoryId, applyStamp: true }),
    );
    expect(prepared.status).toBe(201);
    expect(
      (
        await command(tokens.owner, {
          ...entity,
          commandType: 'ApproveReleaseNoteSignature',
          documentId: prepared.json.documentId,
        })
      ).status,
    ).toBe(200);
    const done = await command(tokens.admin, {
      ...entity,
      commandType: 'IssueReleaseNote',
      documentId: prepared.json.documentId,
      expectedVersion: prepared.json.version,
    });
    expect(done.status).toBe(200);
    const note = { documentId: prepared.json.documentId as string, ...done.json } as Json;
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

  it('keeps a depot register: one tap adds Msasa and Feruka, typed depots can be saved, stopped ones are refused', async () => {
    const seeded = await command(tokens.finance, {
      ...entity,
      commandType: 'SeedReleaseNoteDepots',
    });
    expect(seeded.status).toBe(200);
    const again = await command(tokens.finance, {
      ...entity,
      commandType: 'SeedReleaseNoteDepots',
    });
    expect(again.status).toBe(200);
    const names = await client`
      select lower(btrim(name)) as name, count(*)::int as n from app.release_note_depots
      where tenant_id = ${ids.tenant} and lower(btrim(name)) in ('msasa', 'feruka') group by 1`;
    expect(names.map((r) => [r.name, r.n]).sort()).toEqual([
      ['feruka', 1],
      ['msasa', 1],
    ]);
    const duplicate = await command(tokens.finance, {
      ...entity,
      commandType: 'SaveReleaseNoteDepot',
      name: ' MSASA ',
    });
    expect(duplicate.status).toBe(409);
    // A saved depot is printed as the register has it, whatever the screen sent.
    const [msasa] = await client`
      select id from app.release_note_depots where tenant_id = ${ids.tenant} and lower(name) = 'msasa'`;
    const picked = await command(
      tokens.finance,
      draft({ depotId: msasa!.id, depotName: 'Something else' }),
    );
    expect(picked.status).toBe(201);
    const detail = await getReleaseNoteFromRequest(readRequest(tokens.finance), {
      ...entity,
      documentId: picked.json.documentId,
    });
    expect(detail).toMatchObject({
      depotId: msasa!.id,
      depotName: expect.stringMatching(/msasa/i),
    });
    // A typed depot is saved only when asked, and recognised again by name.
    const typed = await command(
      tokens.finance,
      draft({ depotName: `Other Depot ${run}`, rememberDepot: true }),
    );
    expect(typed.status).toBe(201);
    const typedAgain = await command(
      tokens.finance,
      draft({ depotName: `other depot ${run.toLowerCase()}`, rememberDepot: true }),
    );
    expect(typedAgain.status).toBe(201);
    const [saved] = await client`
      select count(*)::int as n from app.release_note_depots
      where tenant_id = ${ids.tenant} and lower(name) = ${'other depot ' + run.toLowerCase()}`;
    expect(saved!.n).toBe(1);
    const unsaved = await command(tokens.finance, draft({ depotName: `Not Saved ${run}` }));
    expect(unsaved.status).toBe(201);
    const [none] = await client`
      select count(*)::int as n from app.release_note_depots
      where tenant_id = ${ids.tenant} and name = ${'Not Saved ' + run}`;
    expect(none!.n).toBe(0);
    // Stopping a depot refuses it on new notes, by pick or by typing its name.
    const [typedDepot] = await client`
      select id, version from app.release_note_depots
      where tenant_id = ${ids.tenant} and lower(name) = ${'other depot ' + run.toLowerCase()}`;
    const stopped = await command(tokens.finance, {
      ...entity,
      commandType: 'SaveReleaseNoteDepot',
      depotId: typedDepot!.id,
      expectedVersion: Number(typedDepot!.version),
      name: `Other Depot ${run}`,
      status: 'INACTIVE',
    });
    expect(stopped.status).toBe(200);
    expect((await command(tokens.finance, draft({ depotId: typedDepot!.id }))).status).toBe(422);
    expect((await command(tokens.finance, draft({ depotName: `OTHER DEPOT ${run}` }))).status).toBe(
      422,
    );
    // Another company's depot cannot be picked.
    expect((await command(tokens.finance, draft({ depotId: randomUUID() }))).status).toBe(404);
    // And the register is per company.
    const register = await getReleaseNoteRegisterFromRequest(readRequest(tokens.financeB), {
      tenantId: ids.tenantB,
      legalEntityId: ids.legalB,
    });
    expect(register.depots).toEqual([]);
  });

  it('keeps the attention line and board list when settings are saved without them, and prints them as a letterhead band', async () => {
    const board = [
      { name: 'A. Director', role: 'Director', email: 'a@example.test' },
      { name: 'B. Finance', role: 'Finance', email: '' },
    ];
    const saved = await command(tokens.owner, {
      ...entity,
      commandType: 'SaveReleaseNoteSettings',
      ...(await settingsVersion()),
      numberPrefix: 'RN',
      defaultAttention: 'NOIC Depot Manager',
      boardMembers: board,
    });
    expect(saved.status).toBe(200);
    // Saving only the prefix leaves both alone.
    expect(
      (
        await command(tokens.owner, {
          ...entity,
          commandType: 'SaveReleaseNoteSettings',
          ...(await settingsVersion()),
          numberPrefix: 'RN',
        })
      ).status,
    ).toBe(200);
    const register = await getReleaseNoteRegisterFromRequest(readRequest(tokens.finance), entity);
    expect(register.settings.defaultAttention).toBe('NOIC Depot Manager');
    expect(register.settings.boardMembers.map((m) => m.name)).toEqual([
      'A. Director',
      'B. Finance',
    ]);
    // More than nine people is refused.
    const tooMany = Array.from({ length: 10 }, (_, i) => ({ name: `P${i}` }));
    expect(
      (
        await command(tokens.owner, {
          ...entity,
          commandType: 'SaveReleaseNoteSettings',
          ...(await settingsVersion()),
          boardMembers: tooMany,
        })
      ).status,
    ).toBe(400);

    // The board list is copied onto an issued note, and only when the letterhead is on.
    const withHead = await issued(tokens.finance, { showLetterhead: true });
    const noHead = await issued(tokens.finance, { showLetterhead: false });
    const read = (documentId: string) =>
      getReleaseNoteFromRequest(readRequest(tokens.finance), { ...entity, documentId });
    expect((await read(withHead.documentId)).boardMembers).toHaveLength(2);
    expect((await read(noHead.documentId)).boardMembers).toEqual([]);
    // Later changes to the company list never alter an issued note.
    await command(tokens.owner, {
      ...entity,
      commandType: 'SaveReleaseNoteSettings',
      ...(await settingsVersion()),
      boardMembers: [{ name: 'Only One' }],
    });
    expect((await read(withHead.documentId)).boardMembers.map((m) => m.name)).toEqual([
      'A. Director',
      'B. Finance',
    ]);
    // The new printed columns are frozen once issued, even straight in the database.
    await expect(
      client`update app.release_notes set show_letterhead = false where id = ${withHead.documentId}`,
    ).rejects.toThrow(/cannot be edited/);
    await expect(
      client`update app.release_notes set board_members = '[]'::jsonb where id = ${withHead.documentId}`,
    ).rejects.toThrow(/cannot be edited/);
    // The downloaded PDF has the band when the letterhead is on, and not otherwise.
    const pdf = async (documentId: string) =>
      (
        await downloadReleaseNotePdfFromRequest(readRequest(tokens.finance), {
          ...entity,
          documentId,
        })
      ).pdf.toString('latin1');
    expect(await pdf(withHead.documentId)).toContain('A. Director');
    expect(await pdf(noHead.documentId)).not.toContain('A. Director');
    // Put the list back for later tests.
    await command(tokens.owner, {
      ...entity,
      commandType: 'SaveReleaseNoteSettings',
      ...(await settingsVersion()),
      boardMembers: [],
    });
  });

  it('carries up to four signatures, in order, each a different person', async () => {
    const make = async (name: string) =>
      (
        await command(tokens.owner, {
          ...entity,
          commandType: 'SaveReleaseNoteSignatory',
          fullName: `${name} ${run}`,
          signatureJpegBase64: jpeg(70, 30),
        })
      ).json.signatoryId as string;
    const [a, b, c, d] = [
      await make('Four A'),
      await make('Four B'),
      await make('Four C'),
      await make('Four D'),
    ];
    // A gap (a third signer with no second) or a repeated person is refused.
    for (const bad of [
      { signatoryId: a, signatory3Id: c },
      { signatoryId: a, signatory2Id: b, signatory4Id: d },
      { signatoryId: a, signatory2Id: b, signatory3Id: a },
    ]) {
      expect((await command(tokens.finance, draft({ signMode: 'STORED', ...bad }))).status).toBe(
        400,
      );
    }
    const saved = await command(
      tokens.finance,
      draft({
        signMode: 'STORED',
        signatoryId: a,
        signatory2Id: b,
        signatory3Id: c,
        signatory4Id: d,
      }),
    );
    expect(saved.status).toBe(201);
    const view = await getReleaseNoteFromRequest(readRequest(tokens.finance), {
      ...entity,
      documentId: saved.json.documentId,
    });
    expect([view.signatory2Name, view.signatory3Name, view.signatory4Name]).toEqual([
      `Four B ${run}`,
      `Four C ${run}`,
      `Four D ${run}`,
    ]);
    // The database enforces the same rules, whoever writes.
    await expect(
      client`update app.release_notes set signatory4_id = ${a} where id = ${saved.json.documentId}`,
    ).rejects.toThrow(/release_notes_signatory2_ck/);
    await expect(
      client`update app.release_notes set signatory2_id = null where id = ${saved.json.documentId}`,
    ).rejects.toThrow(/release_notes_signatory2_ck/);
    // The owner issues: none of these signers has a login linked, so the owner may apply them all.
    const issued = await command(tokens.owner, {
      ...entity,
      commandType: 'IssueReleaseNote',
      documentId: saved.json.documentId,
      expectedVersion: saved.json.version,
    });
    expect(issued.status).toBe(200);
    const note = await getReleaseNoteFromRequest(
      readRequest(tokens.finance),
      { ...entity, documentId: saved.json.documentId },
      undefined,
      { withPictures: true },
    );
    expect(note.authority?.signatory4).toMatchObject({ name: `Four D ${run}` });
    const { pdf } = await downloadReleaseNotePdfFromRequest(readRequest(tokens.finance), {
      ...entity,
      documentId: saved.json.documentId,
    });
    expect((pdf.toString('latin1').match(/\/Subtype \/Image/g) ?? []).length).toBe(4);
    await expect(
      client`update app.release_notes set signatory3_id = null where id = ${saved.json.documentId}`,
    ).rejects.toThrow(/cannot be edited|release_notes_signatory2_ck/);
  });

  it('approves signatures 3 and 4 from their own logins, and never for another person', async () => {
    // A login links to one signer only, so free the administrator's (and restore the order after).
    await client`update app.release_note_signatories set membership_id = null
      where membership_id = ${ids.adminMembership}`;
    const people = await getReleaseNoteRegisterFromRequest(readRequest(tokens.owner), entity);
    const ownerSigner = people.signatories.find((s) => s.fullName === `A. Owner ${run}`)!;
    const make = async (name: string, membershipId?: string) =>
      (
        await command(tokens.owner, {
          ...entity,
          commandType: 'SaveReleaseNoteSignatory',
          fullName: `${name} ${run}`,
          signatureJpegBase64: jpeg(70, 30),
          ...(membershipId ? { membershipId } : {}),
        })
      ).json.signatoryId as string;
    const loose1 = await make('Slot One');
    const loose2 = await make('Slot Two');
    const adminSigner = await make('Slot Three', ids.adminMembership);
    const saved = await command(
      tokens.finance,
      draft({
        signMode: 'STORED',
        signatoryId: loose1,
        signatory2Id: loose2,
        signatory3Id: adminSigner,
        signatory4Id: ownerSigner.signatoryId,
      }),
    );
    expect(saved.status).toBe(201);
    const documentId = saved.json.documentId;
    const approve = (approveValue = true) => ({
      ...entity,
      commandType: 'ApproveReleaseNoteSignature',
      documentId,
      approve: approveValue,
    });
    const issue = (version: number) => ({
      ...entity,
      commandType: 'IssueReleaseNote',
      documentId,
      expectedVersion: version,
    });
    const viewAs = (token: string) =>
      getReleaseNoteFromRequest(readRequest(token), { ...entity, documentId });
    // The finance user is not one of the signers, so cannot approve for anybody.
    expect((await command(tokens.finance, approve())).status).toBe(403);
    // Before the administrator approves slot 3, even the owner cannot apply it.
    const early = await command(tokens.owner, issue(saved.json.version));
    expect(early.status).toBe(422);
    expect(JSON.stringify(early.json)).toContain(`Slot Three ${run} must approve`);
    // The administrator approves their own slot (3) only.
    expect((await command(tokens.admin, approve())).status).toBe(200);
    const adminView = await viewAs(tokens.admin);
    expect(adminView.mySignerSlots).toEqual([3]);
    expect(adminView.signatureApprovals).toEqual({
      first: false,
      second: false,
      third: true,
      fourth: false,
    });
    // The owner's own slot (4) needs no approval, and slots 1 and 2 have no login to wait for.
    const ownerView = await viewAs(tokens.owner);
    expect(ownerView.mySignerSlots).toEqual([4]);
    expect(ownerView.issueBlockers).toEqual([]);
    // Nobody can write another login's approval into slot 3 or 4, whoever writes.
    await expect(
      client`update app.release_notes set sig3_approved_by = ${ids.ownerMembership}, sig3_approved_at = now()
        where id = ${documentId}`,
    ).rejects.toThrow(/signer's own login/);
    await expect(
      client`update app.release_notes set sig4_approved_by = ${ids.adminMembership}, sig4_approved_at = now()
        where id = ${documentId}`,
    ).rejects.toThrow(/signer's own login/);
    // The administrator cannot issue (not the owner, and the note has slots without a login), but
    // withdrawing and re-approving works, and the owner then issues.
    expect((await command(tokens.admin, issue(saved.json.version))).status).toBe(422);
    expect((await command(tokens.admin, approve(false))).status).toBe(200);
    expect((await command(tokens.owner, issue(saved.json.version))).status).toBe(422);
    expect((await command(tokens.admin, approve())).status).toBe(200);
    const done = await command(tokens.owner, issue(saved.json.version));
    expect(done.status).toBe(200);
    expect(done.json).toMatchObject({
      signatory3Id: adminSigner,
      signatory4Id: ownerSigner.signatoryId,
    });
    // Frozen: the approvals of slots 3 and 4 cannot change, and nobody can approve any more.
    expect((await command(tokens.admin, approve(false))).status).toBe(422);
    await expect(
      client`update app.release_notes set sig3_approved_by = null, sig3_approved_at = null
        where id = ${documentId}`,
    ).rejects.toThrow(/cannot be edited/);
    await client`update app.release_note_signatories set membership_id = null
      where membership_id = ${ids.adminMembership}`;
  });

  it('carries two signatures: each is approved in its own login, the owner needs no approval, and an edit clears approvals', async () => {
    const people = await getReleaseNoteRegisterFromRequest(readRequest(tokens.owner), entity);
    const first = people.signatories.find((s) => s.fullName === `A. Owner ${run}`)!;
    expect(first.contactNumber).toBe('0771 111 222');
    expect(first.membershipId).toBe(ids.ownerMembership);
    expect(people.logins.some((l) => l.membershipId === ids.adminMembership)).toBe(true);
    // A login can only be linked to one signer, and only a person who belongs to this company.
    const second = await command(tokens.owner, {
      ...entity,
      commandType: 'SaveReleaseNoteSignatory',
      fullName: `B. Admin ${run}`,
      jobTitle: 'Administrator',
      contactNumber: '0772 333 444',
      membershipId: ids.adminMembership,
      signatureJpegBase64: jpeg(90, 40),
    });
    expect(second.status).toBe(201);
    expect(
      (
        await command(tokens.owner, {
          ...entity,
          commandType: 'SaveReleaseNoteSignatory',
          fullName: `Dup Login ${run}`,
          membershipId: ids.adminMembership,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await command(tokens.owner, {
          ...entity,
          commandType: 'SaveReleaseNoteSignatory',
          fullName: `Foreign Login ${run}`,
          membershipId: ids.financeBMembership,
        })
      ).status,
    ).toBe(404);
    // The same person twice, or a second signer on a hand-signed note, is refused.
    expect(
      (
        await command(
          tokens.finance,
          draft({
            signMode: 'STORED',
            signatoryId: first.signatoryId,
            signatory2Id: first.signatoryId,
          }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await command(
          tokens.finance,
          draft({ signMode: 'HAND', signatory2Id: second.json.signatoryId }),
        )
      ).status,
    ).toBe(400);

    const prepared = await command(
      tokens.finance,
      draft({
        signMode: 'STORED',
        signatoryId: first.signatoryId,
        signatory2Id: second.json.signatoryId,
      }),
    );
    expect(prepared.status).toBe(201);
    const issue = (version: number) => ({
      ...entity,
      commandType: 'IssueReleaseNote',
      documentId: prepared.json.documentId,
      expectedVersion: version,
    });
    const approve = (approveValue = true) => ({
      ...entity,
      commandType: 'ApproveReleaseNoteSignature',
      documentId: prepared.json.documentId,
      approve: approveValue,
    });
    // Nobody has approved: the owner still cannot apply the administrator's signature for them.
    const early = await command(tokens.owner, issue(prepared.json.version));
    expect(early.status).toBe(422);
    expect(JSON.stringify(early.json)).toContain(`B. Admin ${run} must approve`);
    // The administrator approves their own slot only; the other stays open.
    expect((await command(tokens.admin, approve())).status).toBe(200);
    const view = await getReleaseNoteFromRequest(readRequest(tokens.admin), {
      ...entity,
      documentId: prepared.json.documentId,
    });
    expect(view.signatureApprovals).toEqual({
      first: false,
      second: true,
      third: false,
      fourth: false,
    });
    expect(view.mySignerSlots).toEqual([2]);
    // The banner's "what is stopping me" list matches the rule the issue step enforces, per viewer.
    expect(view.issueBlockers?.join(' ')).toMatch(/your own signature/);
    const ownerView = await getReleaseNoteFromRequest(readRequest(tokens.owner), {
      ...entity,
      documentId: prepared.json.documentId,
    });
    // The owner needs no approval for their own signature, and the administrator has approved theirs.
    expect(ownerView.issueBlockers).toEqual([]);
    // The administrator, issuing, cannot apply their own signature (they are not the owner).
    const own = await command(tokens.admin, issue(prepared.json.version));
    expect(own.status).toBe(422);
    expect(JSON.stringify(own.json)).toMatch(/your own signature/);
    // An approval cannot be forged straight in the database for somebody else's slot.
    await expect(
      client`update app.release_notes set sig1_approved_by = ${ids.adminMembership}, sig1_approved_at = now()
        where id = ${prepared.json.documentId}`,
    ).rejects.toThrow(/signer's own login/);
    // Editing the draft clears every approval, so signers approve what they will see.
    const edited = await command(
      tokens.finance,
      draft({
        documentId: prepared.json.documentId,
        expectedVersion: prepared.json.version,
        signMode: 'STORED',
        signatoryId: first.signatoryId,
        signatory2Id: second.json.signatoryId,
        notes: 'Changed after approval',
      }),
    );
    expect(edited.status).toBe(201);
    const [cleared] = await client`
      select sig1_approved_by, sig2_approved_by from app.release_notes where id = ${prepared.json.documentId}`;
    expect(cleared).toMatchObject({ sig1_approved_by: null, sig2_approved_by: null });
    // Approve again, then the owner issues: their own slot needs nothing, the other is approved.
    expect((await command(tokens.admin, approve())).status).toBe(200);
    expect((await command(tokens.admin, approve(false))).status).toBe(200);
    expect((await command(tokens.owner, issue(edited.json.version))).status).toBe(422);
    expect((await command(tokens.admin, approve())).status).toBe(200);
    const done = await command(tokens.owner, issue(edited.json.version));
    expect(done.status).toBe(200);
    expect(done.json).toMatchObject({
      signatoryId: first.signatoryId,
      signatory2Id: second.json.signatoryId,
    });
    // Both signers, with their contact numbers, are on the issued note and its PDF.
    const note = await getReleaseNoteFromRequest(
      readRequest(tokens.finance),
      { ...entity, documentId: prepared.json.documentId },
      undefined,
      { withPictures: true },
    );
    expect(note.authority?.signatory2).toMatchObject({
      name: `B. Admin ${run}`,
      contactNumber: '0772 333 444',
    });
    const { pdf } = await downloadReleaseNotePdfFromRequest(readRequest(tokens.finance), {
      ...entity,
      documentId: prepared.json.documentId,
    });
    const out = pdf.toString('latin1');
    expect(out).toContain(`B. Admin ${run}`);
    expect(out).toContain('Contact: 0772 333 444');
    expect((out.match(/\/Subtype \/Image/g) ?? []).length).toBe(2);
    // Once issued, approvals are part of the frozen note, and nobody can approve any more.
    expect((await command(tokens.admin, approve(false))).status).toBe(422);
    await expect(
      client`update app.release_notes set sig2_approved_by = null, sig2_approved_at = null
        where id = ${prepared.json.documentId}`,
    ).rejects.toThrow(/cannot be edited/);
    // A signer with no login linked can be applied by the owner, but never by anyone else.
    const loose = await command(tokens.owner, {
      ...entity,
      commandType: 'SaveReleaseNoteSignatory',
      fullName: `No Login ${run}`,
      signatureJpegBase64: jpeg(70, 30),
    });
    const looseDraft = await command(
      tokens.admin,
      draft({ signMode: 'STORED', signatoryId: loose.json.signatoryId }),
    );
    const looseIssue = {
      ...entity,
      commandType: 'IssueReleaseNote',
      documentId: looseDraft.json.documentId,
      expectedVersion: looseDraft.json.version,
    };
    const refused = await command(tokens.admin, looseIssue);
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.json)).toContain('only the owner');
    expect((await command(tokens.owner, looseIssue)).status).toBe(200);
  });

  it('refuses to approve without an allowed signature, and refuses to issue a signature picture the printer cannot read', async () => {
    // A login can be linked to one signer only, so free the administrator's login first.
    await client`update app.release_note_signatories set membership_id = null
      where membership_id = ${ids.adminMembership}`;
    const noPicture = await command(tokens.owner, {
      ...entity,
      commandType: 'SaveReleaseNoteSignatory',
      fullName: `C. Linked ${run}`,
      membershipId: ids.adminMembership,
    });
    expect(noPicture.status).toBe(201);
    const first = await command(
      tokens.owner,
      draft({ signMode: 'STORED', signatoryId: noPicture.json.signatoryId }),
    );
    expect(first.status).toBe(201);
    const approve = {
      ...entity,
      commandType: 'ApproveReleaseNoteSignature',
      documentId: first.json.documentId,
      approve: true,
    };
    // The signer is in their own login but has no stored signature at all: nothing to approve, and
    // the message says to add one (not that the owner has to allow it).
    const refused = await command(tokens.admin, approve);
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.json)).toContain('no stored signature yet');

    const readable = await command(tokens.owner, {
      ...entity,
      commandType: 'SaveReleaseNoteSignatory',
      fullName: `D. Unlinked ${run}`,
      signatureJpegBase64: SIGNATURE,
    });
    expect(readable.status).toBe(201);
    const prepared = await command(
      tokens.owner,
      draft({ signMode: 'STORED', signatoryId: readable.json.signatoryId }),
    );
    expect(prepared.status).toBe(201);
    // A picture that passes the database's shape check (it starts like a JPEG) but has no frame the
    // printer can draw, so the PDF would print no signature at all.
    await client`update app.release_note_signatories set signature_jpeg_base64 = ${'/9j/AAAAAAAAAAAAAAAA'}
      where id = ${readable.json.signatoryId}`;
    const issued = await command(tokens.owner, {
      ...entity,
      commandType: 'IssueReleaseNote',
      documentId: prepared.json.documentId,
      expectedVersion: prepared.json.version,
    });
    expect(issued.status).toBe(422);
    expect(JSON.stringify(issued.json)).toContain('cannot be read');
    const [row] =
      await client`select status from app.release_notes where id = ${prepared.json.documentId}`;
    expect(row!.status).toBe('DRAFT');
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
      'RELEASE_NOTE.DEPOT_SAVED',
      'RELEASE_NOTE.DEPOTS_SEEDED',
      'RELEASE_NOTE.SIGNATURE_APPROVED',
    ]) {
      expect(codes.has(code)).toBe(true);
    }
    for (const row of rows) {
      expect(row.row).not.toContain(SIGNATURE);
      expect(row.row).not.toContain(STAMP);
    }
  });
});
