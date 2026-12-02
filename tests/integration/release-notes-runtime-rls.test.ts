import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres, { type Sql } from 'postgres';

/**
 * Release-note isolation under the real runtime role.
 *
 * The other release-note integration tests connect as the database owner, which bypasses row-level
 * security. These tests switch to `app_runtime` (and `diagnostics_readonly`), the roles the deployed
 * app actually uses, so the policies, grants and frozen-note guard are proven where they matter.
 */
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL is required for the release notes runtime-role tests.');
}

const ids = {
  tenantA: '5f000000-0000-4000-8000-000000000001',
  tenantB: '5f100000-0000-4000-8000-000000000001',
  legalA1: '5f000000-0000-4000-8000-000000000011',
  legalA2: '5f000000-0000-4000-8000-000000000012',
  legalB: '5f100000-0000-4000-8000-000000000011',
  userA: '5f000000-0000-4000-8000-000000000030',
  userB: '5f100000-0000-4000-8000-000000000030',
  memberA: '5f000000-0000-4000-8000-000000000040',
  memberB: '5f100000-0000-4000-8000-000000000040',
  depotA: '5f000000-0000-4000-8000-000000000060',
  signerA: '5f000000-0000-4000-8000-000000000061',
  signerA2: '5f000000-0000-4000-8000-000000000062',
  settingsA: '5f000000-0000-4000-8000-000000000063',
  draftA: '5f000000-0000-4000-8000-000000000064',
  issuedA: '5f000000-0000-4000-8000-000000000065',
  forged: '5f000000-0000-4000-8000-0000000000ff',
};

const tables = [
  'release_notes',
  'release_note_lines',
  'release_note_settings',
  'release_note_signatories',
  'release_note_depots',
  'release_note_trucks',
  'release_note_drivers',
  'release_note_counters',
] as const;

let owner: Sql;
let runtime: Sql;

async function as<T>(
  tenant: string,
  actor: string,
  membership: string,
  work: (sql: Sql) => Promise<T>,
): Promise<T> {
  // One connection, one transaction: the context is set for it and rolled back afterwards.
  let result!: T;
  try {
    await runtime.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${tenant}, true)`;
      await tx`select set_config('app.actor_id', ${actor}, true)`;
      await tx`select set_config('app.membership_id', ${membership}, true)`;
      result = await work(tx as unknown as Sql);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  return result;
}

class Rollback extends Error {}

describe('release notes under the runtime role (RLS, grants, frozen notes)', () => {
  beforeAll(async () => {
    owner = postgres(databaseUrl!, { max: 1, prepare: false });
    runtime = postgres(databaseUrl!, { max: 1, prepare: false });
    await runtime.unsafe('set role app_runtime');
    await owner.unsafe(`
      insert into app.tenants (id, name, slug) values
        ('${ids.tenantA}', 'RLS A', 'rn-rls-a'), ('${ids.tenantB}', 'RLS B', 'rn-rls-b')
        on conflict (id) do nothing;
      insert into app.users (id, name, email) values
        ('${ids.userA}', 'RLS User A', 'rn-rls-a@example.test'),
        ('${ids.userB}', 'RLS User B', 'rn-rls-b@example.test')
        on conflict (id) do nothing;
      insert into app.memberships (id, tenant_id, identity_id, status) values
        ('${ids.memberA}', '${ids.tenantA}', '${ids.userA}', 'ACTIVE'),
        ('${ids.memberB}', '${ids.tenantB}', '${ids.userB}', 'ACTIVE')
        on conflict (id) do nothing;
      insert into app.legal_entities (id, tenant_id, legal_name) values
        ('${ids.legalA1}', '${ids.tenantA}', 'RLS A1'),
        ('${ids.legalA2}', '${ids.tenantA}', 'RLS A2'),
        ('${ids.legalB}', '${ids.tenantB}', 'RLS B')
        on conflict (id) do nothing;
      insert into app.release_note_depots (id, tenant_id, legal_entity_id, name, created_by, updated_by)
        values ('${ids.depotA}', '${ids.tenantA}', '${ids.legalA1}', 'RLS Depot', '${ids.memberA}', '${ids.memberA}')
        on conflict (id) do nothing;
      insert into app.release_note_signatories (id, tenant_id, legal_entity_id, full_name, created_by, updated_by)
        values
        ('${ids.signerA}', '${ids.tenantA}', '${ids.legalA1}', 'RLS Signer', '${ids.memberA}', '${ids.memberA}'),
        ('${ids.signerA2}', '${ids.tenantA}', '${ids.legalA2}', 'RLS Other Company Signer', '${ids.memberA}', '${ids.memberA}')
        on conflict (id) do nothing;
      insert into app.release_note_settings (id, tenant_id, legal_entity_id, updated_by)
        values ('${ids.settingsA}', '${ids.tenantA}', '${ids.legalA1}', '${ids.memberA}')
        on conflict (id) do nothing;
      insert into app.release_notes
        (id, tenant_id, legal_entity_id, status, depot_name, issue_date, truck_reg, driver_name, created_by, updated_by)
        values ('${ids.draftA}', '${ids.tenantA}', '${ids.legalA1}', 'DRAFT', 'RLS Depot', '2026-12-01', 'RLS 1', 'Driver', '${ids.memberA}', '${ids.memberA}')
        on conflict (id) do nothing;
    `);
    // An issued note, written the way the app does it: a number, the letterhead and authority snapshots.
    await owner.unsafe(`
      insert into app.release_notes
        (id, tenant_id, legal_entity_id, status, doc_year, doc_seq, doc_number, depot_name, issue_date,
         truck_reg, driver_name, sign_mode, letterhead, authority, issued_at, issued_by, created_by, updated_by)
        values ('${ids.issuedA}', '${ids.tenantA}', '${ids.legalA1}', 'ISSUED', 2026, 9001, 'RN-RLS-9001',
          'RLS Depot', '2026-12-01', 'RLS 2', 'Driver', 'HAND', '{}'::jsonb, '{}'::jsonb, now(), '${ids.memberA}',
          '${ids.memberA}', '${ids.memberA}')
        on conflict (id) do nothing;
    `);
  });

  afterAll(async () => {
    await runtime?.end();
    await owner?.end();
  });

  it('shows a company its own rows through the runtime role', async () => {
    const counts = await as(ids.tenantA, ids.userA, ids.memberA, async (sql) => {
      const out: Record<string, number> = {};
      for (const t of [
        'release_notes',
        'release_note_depots',
        'release_note_signatories',
        'release_note_settings',
      ]) {
        const rows = await sql.unsafe(
          `select count(*)::int as n from app.${t} where tenant_id = '${ids.tenantA}'`,
        );
        out[t] = Number(rows[0]!.n);
      }
      return out;
    });
    expect(counts.release_notes).toBeGreaterThanOrEqual(2);
    expect(counts.release_note_depots).toBeGreaterThanOrEqual(1);
    expect(counts.release_note_signatories).toBeGreaterThanOrEqual(2);
    expect(counts.release_note_settings).toBeGreaterThanOrEqual(1);
  });

  it('hides every release-note table from another tenant, by tenant and by id', async () => {
    await as(ids.tenantB, ids.userB, ids.memberB, async (sql) => {
      for (const t of tables) {
        const byTenant = await sql.unsafe(
          `select count(*)::int as n from app.${t} where tenant_id = '${ids.tenantA}'`,
        );
        expect(Number(byTenant[0]!.n), `${t} leaked rows of another tenant`).toBe(0);
      }
      for (const [t, id] of [
        ['release_notes', ids.draftA],
        ['release_notes', ids.issuedA],
        ['release_note_depots', ids.depotA],
        ['release_note_signatories', ids.signerA],
        ['release_note_settings', ids.settingsA],
      ] as const) {
        const byId = await sql.unsafe(`select id from app.${t} where id = '${id}'`);
        expect(byId, `${t} ${id} was readable by another tenant`).toHaveLength(0);
      }
    });
  });

  it('refuses another tenant any write to a company it does not belong to', async () => {
    await as(ids.tenantB, ids.userB, ids.memberB, async (sql) => {
      // Updates and deletes simply match nothing.
      for (const statement of [
        `update app.release_note_depots set name = 'Hijacked' where id = '${ids.depotA}' returning id`,
        `update app.release_note_signatories set full_name = 'Hijacked' where id = '${ids.signerA}' returning id`,
        `update app.release_note_settings set default_attention = 'Hijacked' where id = '${ids.settingsA}' returning id`,
        `update app.release_notes set notes = 'Hijacked' where id = '${ids.draftA}' returning id`,
      ]) {
        const rows = await sql.unsafe(statement);
        expect(rows, statement).toHaveLength(0);
      }
    });
    // Inserting a row into another tenant is refused by the policy.
    for (const statement of [
      `insert into app.release_note_depots (tenant_id, legal_entity_id, name, created_by, updated_by)
         values ('${ids.tenantA}', '${ids.legalA1}', 'Planted', '${ids.memberB}', '${ids.memberB}')`,
      `insert into app.release_note_signatories (tenant_id, legal_entity_id, full_name, created_by, updated_by)
         values ('${ids.tenantA}', '${ids.legalA1}', 'Planted', '${ids.memberB}', '${ids.memberB}')`,
    ]) {
      await expect(
        as(ids.tenantB, ids.userB, ids.memberB, async (sql) => sql.unsafe(statement)),
      ).rejects.toThrow(/row-level security|violates/);
    }
    const planted =
      await owner`select count(*)::int as n from app.release_note_depots where name = 'Planted'`;
    expect(Number(planted[0]!.n)).toBe(0);
  });

  it('sees nothing without a real, active membership in the context', async () => {
    await as(ids.tenantA, ids.userA, ids.forged, async (sql) => {
      for (const t of [
        'release_notes',
        'release_note_depots',
        'release_note_signatories',
        'release_note_settings',
      ]) {
        const rows = await sql.unsafe(`select count(*)::int as n from app.${t}`);
        expect(Number(rows[0]!.n), `${t} was readable with a forged membership`).toBe(0);
      }
    });
    // And with no context at all.
    const bare = await runtime.begin(
      async (tx) => tx`select count(*)::int as n from app.release_notes`,
    );
    expect(Number(bare[0]!.n)).toBe(0);
  });

  it('cannot delete a depot, and cannot reach the table by other routes', async () => {
    await expect(
      as(ids.tenantA, ids.userA, ids.memberA, async (sql) =>
        sql.unsafe(`delete from app.release_note_depots where id = '${ids.depotA}'`),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as(ids.tenantA, ids.userA, ids.memberA, async (sql) =>
        sql.unsafe('truncate app.release_note_depots'),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it('freezes an issued note against the runtime role, including the new columns', async () => {
    for (const change of [
      `depot_attention = 'Changed'`,
      `show_letterhead = false`,
      `board_members = '[{"name":"X","role":"Director","email":"x@example.test"}]'::jsonb`,
      `signatory2_id = '${ids.signerA}'`,
      `sig1_approved_by = '${ids.memberA}'`,
      `depot_name = 'Changed'`,
    ]) {
      await expect(
        as(ids.tenantA, ids.userA, ids.memberA, async (sql) =>
          sql.unsafe(`update app.release_notes set ${change} where id = '${ids.issuedA}'`),
        ),
        change,
      ).rejects.toThrow();
    }
    const still =
      await owner`select depot_name, show_letterhead from app.release_notes where id = ${ids.issuedA}`;
    expect(still[0]).toMatchObject({ depot_name: 'RLS Depot', show_letterhead: true });
  });

  it('will not link a signer from one company to a note of another', async () => {
    await expect(
      as(ids.tenantA, ids.userA, ids.memberA, async (sql) =>
        sql.unsafe(
          `update app.release_notes set signatory_id = '${ids.signerA2}' where id = '${ids.draftA}'`,
        ),
      ),
    ).rejects.toThrow(/foreign key|violates/);
    await expect(
      as(ids.tenantA, ids.userA, ids.memberA, async (sql) =>
        sql.unsafe(
          `update app.release_notes set depot_id = '${ids.depotA}', signatory2_id = '${ids.signerA2}' where id = '${ids.draftA}'`,
        ),
      ),
    ).rejects.toThrow(/foreign key|violates/);
  });

  it('keeps login links and board members out of the read-only diagnostics role', async () => {
    const diagnostics = postgres(databaseUrl!, { max: 1, prepare: false });
    try {
      await diagnostics.unsafe('set role diagnostics_readonly');
      await expect(
        diagnostics.unsafe('select membership_id from app.release_note_signatories limit 1'),
      ).rejects.toThrow(/permission denied/);
      await expect(
        diagnostics.unsafe('select board_members from app.release_note_settings limit 1'),
      ).rejects.toThrow(/permission denied/);
    } finally {
      await diagnostics.end();
    }
  });
});
