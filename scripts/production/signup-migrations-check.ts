/**
 * Read-only state check for migrations 0128-0131 (self-service signup, plans, sales enquiries).
 * Run by apply-signup-migrations.sh; it never writes. DATABASE_DIRECT_URL comes from the
 * environment (hidden prompt), never from argv.
 *
 *   tsx scripts/production/signup-migrations-check.ts pre    expects 112 rows, none of the new objects
 *   tsx scripts/production/signup-migrations-check.ts post   expects 116 rows, all new objects, rights as designed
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

    const fn = async (schema: string, name: string) =>
      (
        await sql<{ c: number }[]>`
        select count(*)::int as c from pg_proc p join pg_namespace s on s.oid = p.pronamespace
        where s.nspname = ${schema} and p.proname = ${name}`
      )[0]!.c > 0;
    const table = async (schema: string, name: string) =>
      (
        await sql<{ c: number }[]>`
        select count(*)::int as c from pg_class c join pg_namespace s on s.oid = c.relnamespace
        where s.nspname = ${schema} and c.relname = ${name} and c.relkind = 'r'`
      )[0]!.c > 0;

    const names: [string, string][] = [
      ['app', 'create_self_service_organisation'],
      ['app', 'read_organisation_signup_state'],
      ['platform', 'decide_organisation_signup'],
      ['platform', 'set_organisation_plan'],
      ['platform', 'suspend_organisation'],
      ['platform', 'restore_organisation'],
      ['app', 'submit_sales_enquiry'],
      ['platform', 'handle_sales_enquiry'],
      ['app', 'guard_tenant_plan_key'],
    ];

    if (mode === 'pre') {
      check(n === 112, `112 migrations recorded (found ${n}); 0127 is the last applied`);
      for (const [s, f] of names) check(!(await fn(s, f)), `${s}.${f} does not exist yet`);
    } else {
      check(n === 116, `116 migrations recorded (found ${n})`);
      for (const [s, f] of names) check(await fn(s, f), `${s}.${f} exists`);
      check(await table('platform', 'sales_enquiries'), 'platform.sales_enquiries exists');
      const [{ ok }] = await sql<{ ok: boolean }[]>`
      select exists (select 1 from pg_trigger where tgrelid = 'app.tenants'::regclass
        and not tgisinternal and tgfoid = 'app.guard_tenant_plan_key'::regproc) as ok`;
      check(ok, 'plan-change guard trigger is on app.tenants');
      const [{ ok: noRead }] = await sql<{ ok: boolean }[]>`
      select not has_table_privilege('app_runtime', 'platform.sales_enquiries', 'SELECT') as ok`;
      check(noRead, 'app_runtime cannot read platform.sales_enquiries');
      const [{ c }] = await sql<{ c: number }[]>`
      select count(*)::int as c from app.tenants where plan_key is null`;
      check(c === 0, 'every existing organisation has a plan');
      const plans = await sql<{ plan_key: string; n: number }[]>`
      select plan_key, count(*)::int as n from app.tenants group by 1 order by 1`;
      console.log('Existing organisations by plan:', JSON.stringify(plans));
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
