/**
 * EXECUTABLE reset: empty the whole database except the two owner accounts.
 *
 * THIS SCRIPT DELETES DATA. It is deliberately separate from
 * reset-to-three-owners-dry-run.ts (read only) and may only be run by the human
 * operator, after the dry-run report was reviewed and a Neon backup branch
 * exists. See docs/runbooks/production-reset-to-owners.md and DEC-061.
 *
 * What it does, in ONE transaction (all or nothing):
 *   1. copies the kept rows (2 users, their identities, memberships, role
 *      assignments, staff numbers, and the one organisation row) into temp tables;
 *   2. TRUNCATEs every table in the app and platform schemas except the four
 *      reference tables (migrations, permissions, roles, role permissions);
 *   3. puts the kept rows back;
 *   4. runs post-checks and rolls everything back if any check fails.
 * TRUNCATE is used on purpose: the append-only guards block DELETE but do not
 * fire on TRUNCATE, which is the one-time owner-approved exception (DEC-061).
 *
 * Credentials: the connection URI comes from a hidden terminal prompt only. It
 * is never accepted via argv, the environment or a file, and is never printed.
 *
 * Usage (interactive terminal, repository root):
 *   node --import tsx scripts/production/reset-to-two-owners-apply.ts
 */
import postgres from 'postgres';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import {
  KEEP_FILTERED,
  KEEP_UNTOUCHED,
  createTerminalPrompter,
} from './reset-to-three-owners-dry-run';

type Row = Record<string, unknown>;
type Prompter = {
  hidden(question: string): Promise<string>;
  visible(question: string): Promise<string>;
};

/** Facts about the kept data. Phase 1 (read only) records them; phase 2 must see exactly the same. */
type Plan = {
  keepIds: string[];
  tenantId: string;
  users: number;
  identities: number;
  memberships: number;
  assignments: number;
  registry: number;
  reference: Record<string, number>;
};

const FILTERED = KEEP_FILTERED as readonly string[];
const UNTOUCHED = KEEP_UNTOUCHED as readonly string[];

async function gather(tx: postgres.Sql, staffNumber: string, adminEmail: string): Promise<Plan> {
  const [who] = await tx<Row[]>`select current_user as role`;
  if (who!.role !== 'migration_owner') {
    throw new Error(`Connected as "${String(who!.role)}". The reset must run as migration_owner.`);
  }
  const keepIds = (
    await tx<Row[]>`
      select u.id from app.users u
      where lower(u.email) = ${adminEmail}
         or u.id in (select internal_user_id from app.staff_number_registry
                     where normalized_staff_number = ${staffNumber} and internal_user_id is not null)
      order by u.id`
  ).map((r) => String(r.id));
  if (keepIds.length !== 2)
    throw new Error(
      `Expected exactly 2 accounts to keep, found ${keepIds.length}. Nothing was changed.`,
    );

  const tenants = (
    await tx<Row[]>`
      select distinct m.tenant_id from app.memberships m
      where m.identity_id = any(${keepIds}::uuid[])`
  ).map((r) => String(r.tenant_id));
  if (tenants.length !== 1)
    throw new Error(
      `The two accounts belong to ${tenants.length} organisations; exactly 1 is required.`,
    );
  const tenantId = tenants[0]!;

  const [counts] = await tx<Row[]>`
    select
      (select count(*) from app.memberships where identity_id = any(${keepIds}::uuid[]) and tenant_id = ${tenantId}::uuid and status = 'ACTIVE')::int as memberships,
      (select count(*) from app.memberships where identity_id = any(${keepIds}::uuid[]) and tenant_id = ${tenantId}::uuid)::int as memberships_any,
      (select count(*) from app.membership_role_assignments a join app.memberships m on m.id = a.membership_id
         where m.identity_id = any(${keepIds}::uuid[]) and m.tenant_id = ${tenantId}::uuid)::int as assignments,
      (select count(*) from app.membership_role_assignments a join app.memberships m on m.id = a.membership_id
         where m.identity_id = any(${keepIds}::uuid[]) and m.tenant_id = ${tenantId}::uuid
           and (a.legal_entity_id is not null or a.station_id is not null))::int as scoped,
      (select count(*) from app.membership_role_assignments a join app.memberships m on m.id = a.membership_id
         where m.identity_id = any(${keepIds}::uuid[]) and m.tenant_id = ${tenantId}::uuid
           and a.role_code = 'OWNER' and a.scope_type = 'TENANT')::int as owners,
      (select count(*) from app.auth_identities where internal_user_id = any(${keepIds}::uuid[]))::int as identities,
      (select count(*) from app.staff_number_registry where internal_user_id = any(${keepIds}::uuid[]))::int as registry`;
  if (counts!.memberships !== 2 || counts!.memberships_any !== 2) {
    throw new Error(
      'Both kept accounts must have exactly one ACTIVE membership in the kept organisation.',
    );
  }
  if (counts!.scoped !== 0)
    throw new Error(
      'A kept role assignment points at a station or legal entity, which will be deleted.',
    );
  if (counts!.owners !== 2)
    throw new Error('Both kept accounts must hold the organisation-wide OWNER role.');

  const reference: Record<string, number> = {};
  for (const name of UNTOUCHED) {
    const [schema, table] = name.split('.');
    const [row] = await tx<Row[]>`select count(*)::int as n from ${tx(schema!)}.${tx(table!)}`;
    reference[name] = Number(row!.n);
  }
  return {
    keepIds,
    tenantId,
    users: 2,
    identities: Number(counts!.identities),
    memberships: 2,
    assignments: Number(counts!.assignments),
    registry: Number(counts!.registry),
    reference,
  };
}

async function truncateTargets(tx: postgres.Sql): Promise<string[]> {
  const rows = await tx<Row[]>`
    select n.nspname as schema, c.relname as name,
           has_table_privilege(current_user, c.oid, 'TRUNCATE') as can_truncate
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p') and n.nspname in ('app', 'platform', 'auth', 'drizzle')
    order by 1, 2`;
  const targets: string[] = [];
  const blocked: string[] = [];
  for (const r of rows) {
    const full = `${String(r.schema)}.${String(r.name)}`;
    if (UNTOUCHED.includes(full)) continue;
    if (r.schema === 'auth' || r.schema === 'drizzle') {
      throw new Error(
        `Unexpected table ${full} outside the reviewed list. Re-run the dry run and review it.`,
      );
    }
    targets.push(full);
    if (!r.can_truncate) blocked.push(full);
  }
  if (blocked.length > 0) {
    throw new Error(
      `migration_owner may not TRUNCATE: ${blocked.join(', ')}. Nothing was changed; review table ownership first.`,
    );
  }
  return targets;
}

export async function run(prompter: Prompter, write: (line: string) => void): Promise<number> {
  const uri = (await prompter.hidden('Database connection URI (hidden, not echoed): ')).trim();
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error('That is not a valid connection URI.');
  }
  if (parsed.hostname.includes('-pooler')) {
    throw new Error('Use the DIRECT connection (host without "-pooler"), not the pooled one.');
  }
  const staffNumber = (await prompter.visible('First owner staff number: ')).trim().toUpperCase();
  const adminEmail = (await prompter.visible('Second owner email: ')).trim().toLowerCase();
  if (!staffNumber || !adminEmail)
    throw new Error('Both the staff number and the email are required.');

  const sql = postgres(uri, { max: 1, onnotice: () => undefined, connect_timeout: 20 });
  try {
    // Phase 1: read only. Show the plan and the facts the real run must see again.
    let plan!: Plan;
    let database = '';
    let targetCount = 0;
    await sql.begin('read only', async (tx) => {
      const [db] = await tx<Row[]>`select current_database() as database`;
      database = String(db!.database);
      plan = await gather(tx, staffNumber, adminEmail);
      targetCount = (await truncateTargets(tx)).length;
    });
    write('\n== Plan (nothing has been changed yet) ==');
    write(`  host: ${parsed.hostname}`);
    write(`  database: ${database}`);
    write(
      `  keep: 2 accounts, 1 organisation, ${plan.memberships} memberships, ${plan.assignments} role assignments, ${plan.identities} sign-in links, ${plan.registry} staff numbers`,
    );
    write(
      `  empty: ${targetCount} tables (everything else, including the audit log and all invitations)`,
    );
    write(
      `  untouched reference tables: ${Object.entries(plan.reference)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ')}`,
    );
    write('\n  THIS CANNOT BE UNDONE except by restoring the Neon backup branch.');
    const phrase = `WIPE ${database}`;
    const typed = (
      await prompter.visible(`Type exactly "${phrase}" to continue (anything else cancels): `)
    ).trim();
    if (typed !== phrase) {
      write('Cancelled. Nothing was changed.');
      return 2;
    }

    // Phase 2: the real thing, one transaction. Any thrown error rolls everything back.
    await sql.begin(async (tx) => {
      await tx`set local lock_timeout = '15s'`;
      await tx`set local statement_timeout = '120s'`;
      const again = await gather(tx, staffNumber, adminEmail);
      if (JSON.stringify(again) !== JSON.stringify(plan)) {
        throw new Error(
          'The data changed between the plan and the run. Nothing was changed; start again.',
        );
      }
      const ids = plan.keepIds;
      await tx`create temp table k_tenants on commit drop as select * from app.tenants where id = ${plan.tenantId}::uuid`;
      await tx`create temp table k_users on commit drop as select * from app.users where id = any(${ids}::uuid[])`;
      await tx`create temp table k_identities on commit drop as select * from app.auth_identities where internal_user_id = any(${ids}::uuid[])`;
      await tx`create temp table k_memberships on commit drop as select * from app.memberships where identity_id = any(${ids}::uuid[]) and tenant_id = ${plan.tenantId}::uuid`;
      await tx`create temp table k_assignments on commit drop as select a.* from app.membership_role_assignments a where a.membership_id in (select id from k_memberships)`;
      await tx`create temp table k_registry on commit drop as select * from app.staff_number_registry where internal_user_id = any(${ids}::uuid[])`;
      // A kept staff number must not point at an invitation that is being deleted.
      await tx`update k_registry set reserved_invitation_id = null`;
      const [copied] = await tx<Row[]>`
        select (select count(*) from k_tenants)::int t, (select count(*) from k_users)::int u,
               (select count(*) from k_identities)::int i, (select count(*) from k_memberships)::int m,
               (select count(*) from k_assignments)::int a, (select count(*) from k_registry)::int r`;
      if (
        copied!.t !== 1 ||
        copied!.u !== 2 ||
        copied!.i !== plan.identities ||
        copied!.m !== 2 ||
        copied!.a !== plan.assignments ||
        copied!.r !== plan.registry
      ) {
        throw new Error('The copy of the kept rows does not match the plan. Rolled back.');
      }

      const targets = await truncateTargets(tx);
      if (targets.length !== targetCount)
        throw new Error('The table list changed during the run. Rolled back.');
      await tx.unsafe(
        `truncate table ${targets
          .map((t) =>
            t
              .split('.')
              .map((p) => `"${p}"`)
              .join('.'),
          )
          .join(', ')} restart identity`,
      );

      await tx`insert into app.tenants select * from k_tenants`;
      await tx`insert into app.users select * from k_users`;
      await tx`insert into app.auth_identities select * from k_identities`;
      await tx`insert into app.memberships select * from k_memberships`;
      await tx`insert into app.membership_role_assignments select * from k_assignments`;
      await tx`insert into app.staff_number_registry select * from k_registry`;

      // Post-checks (still inside the transaction; a failure rolls everything back).
      const after = await gather(tx, staffNumber, adminEmail);
      if (
        JSON.stringify({ ...after, reference: {} }) !== JSON.stringify({ ...plan, reference: {} })
      ) {
        throw new Error('Post-check failed: the kept rows are not what was planned. Rolled back.');
      }
      if (JSON.stringify(after.reference) !== JSON.stringify(plan.reference)) {
        throw new Error('Post-check failed: a reference table changed. Rolled back.');
      }
      const leftovers = await tx<Row[]>`
        select n.nspname || '.' || c.relname as table_name
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'p') and n.nspname in ('app', 'platform')
          and (n.nspname || '.' || c.relname) <> all(${[...FILTERED, ...UNTOUCHED]}::text[])
          and pg_relation_size(c.oid, 'main') > 0`;
      if (leftovers.length > 0) {
        throw new Error(
          `Post-check failed: these tables are not empty: ${leftovers.map((r) => String(r.table_name)).join(', ')}. Rolled back.`,
        );
      }
      const [counts] = await tx<Row[]>`
        select (select count(*) from app.users)::int u, (select count(*) from app.tenants)::int t,
               (select count(*) from app.memberships)::int m`;
      if (counts!.u !== 2 || counts!.t !== 1 || counts!.m !== 2)
        throw new Error('Post-check failed: unexpected row counts. Rolled back.');
    });
    write(
      '\nCOMMITTED. The database now holds only the two owner accounts and the organisation shell.',
    );

    // Independent verification after the commit, on a fresh read-only transaction.
    await sql.begin('read only', async (tx) => {
      const final = await gather(tx, staffNumber, adminEmail);
      write(
        `  verified: ${final.users} accounts, ${final.memberships} memberships, ${final.assignments} role assignments, reference tables unchanged: ${JSON.stringify(final.reference) === JSON.stringify(plan.reference)}`,
      );
    });
    write(
      'Next: both owners sign in, run guided setup, and an owner re-invites the pending staff member.',
    );
    return 0;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  run(createTerminalPrompter(), (line) => process.stdout.write(`${line}\n`)).then(
    (status) => {
      process.exitCode = status;
    },
    (error: unknown) => {
      console.error(`FAIL: ${error instanceof Error ? error.message : 'unexpected error'}`);
      process.exitCode = 1;
    },
  );
}
