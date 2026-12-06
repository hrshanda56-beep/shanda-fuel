/**
 * Read-only state check for migration 0132 (owner self-service plan switching, DEC-065).
 * Run by apply-plan-switch-migration.sh; it never writes. DATABASE_DIRECT_URL comes from the
 * environment (hidden prompt), never from argv.
 *
 *   tsx scripts/production/plan-switch-migration-check.ts pre    expects 116 rows, none of the new objects
 *   tsx scripts/production/plan-switch-migration-check.ts post   expects 117 rows, all new objects, rights as designed
 */
import postgres from 'postgres';

const mode = process.argv[2];
if (mode !== 'pre' && mode !== 'post') throw new Error('Usage: check <pre|post>');
const url = process.env.DATABASE_DIRECT_URL;
if (!url) throw new Error('DATABASE_DIRECT_URL is required');

const sql = postgres(url, { max: 1 });
const failures: string[] = [];
const check = (ok: boolean, label: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

async function main(): Promise<void> {
  try {
    const [{ n }] = await sql<
      { n: number }[]
    >`select count(*)::int as n from drizzle.__drizzle_migrations`;
    const [{ who }] = await sql<{ who: string }[]>`select current_user as who`;
    check(who === 'migration_owner', `connected as migration_owner (is ${who})`);

    const [{ fn }] = await sql<{ fn: boolean }[]>`
      select to_regprocedure('app.change_own_organisation_plan(text)') is not null as fn`;
    const [{ cols }] = await sql<{ cols: number }[]>`
      select count(*)::int as cols from information_schema.columns
      where table_schema = 'platform' and table_name = 'organisation_admin_log'
        and column_name in ('invoiced_at', 'invoiced_by')`;

    if (mode === 'pre') {
      check(n === 116, `116 migrations recorded (found ${n}); 0131 is the last applied`);
      check(!fn, 'app.change_own_organisation_plan does not exist yet');
      check(cols === 0, 'invoiced_at / invoiced_by do not exist yet');
    } else {
      check(n === 117, `117 migrations recorded (found ${n})`);
      check(fn, 'app.change_own_organisation_plan exists');
      check(cols === 2, 'invoiced_at and invoiced_by exist');
      const [{ owner, definer }] = await sql<{ owner: string; definer: boolean }[]>`
        select pg_get_userbyid(proowner) as owner, prosecdef as definer
        from pg_proc where oid = 'app.change_own_organisation_plan(text)'::regprocedure`;
      check(owner === 'migration_owner', `function is owned by migration_owner (is ${owner})`);
      check(definer, 'function is SECURITY DEFINER');
      const [{ rt, pub }] = await sql<{ rt: boolean; pub: boolean }[]>`
        select has_function_privilege('app_runtime', 'app.change_own_organisation_plan(text)', 'EXECUTE') as rt,
               exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                       where p.oid = 'app.change_own_organisation_plan(text)'::regprocedure
                         and a.grantee = 0 and a.privilege_type = 'EXECUTE') as pub`;
      check(rt, 'app_runtime can execute it');
      check(!pub, 'PUBLIC cannot execute it');
      const [{ ck }] = await sql<{ ck: boolean }[]>`
        select pg_get_constraintdef(oid) like '%PLAN_CHANGED_BY_OWNER%' as ck
        from pg_constraint where conname = 'organisation_admin_log_action_ck'`;
      check(ck, 'operator log accepts PLAN_CHANGED_BY_OWNER');
      const [{ guard }] = await sql<{ guard: boolean }[]>`
        select exists (select 1 from pg_trigger where tgrelid = 'app.tenants'::regclass
          and not tgisinternal and tgfoid = 'app.guard_tenant_plan_key'::regproc) as guard`;
      check(guard, 'plan-change guard trigger is still on app.tenants');
      const plans = await sql<{ plan_key: string; n: number }[]>`
        select plan_key, count(*)::int as n from app.tenants group by 1 order by 1`;
      console.log(
        'Existing organisations by plan (unchanged by this migration):',
        JSON.stringify(plans),
      );
    }
  } finally {
    await sql.end();
  }
}

main()
  .then(() => {
    if (failures.length > 0) {
      console.error(`\n${failures.length} check(s) failed. Do not continue.`);
      process.exit(1);
    }
    console.log('\nAll checks passed.');
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
