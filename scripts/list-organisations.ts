/**
 * Operator tool (DEC-060, DEC-064): every organisation with its sign-up state, plan and size, and a
 * count of new sales enquiries. Read-only.
 *
 *   pnpm ops:organisations            all organisations
 *   pnpm ops:organisations pending    only sign-ups waiting for a decision
 *
 * Needs DATABASE_DIRECT_URL as the migration owner (typed into the shell by you, never into chat).
 */
import 'dotenv/config';

import postgres from 'postgres';

async function main(): Promise<void> {
  const filter = process.argv[2];
  if (filter !== undefined && filter !== 'pending')
    throw new Error('Usage: ops:organisations [pending]');
  const url = process.env.DATABASE_DIRECT_URL;
  if (!url) throw new Error('DATABASE_DIRECT_URL is required (migration owner)');

  const sql = postgres(url, { max: 1 });
  try {
    const rows = await sql<
      {
        id: string;
        name: string;
        status: string;
        plan: string;
        signup: string | null;
        owner_email: string | null;
        requested: Date | null;
        stations: number;
        staff: number;
      }[]
    >`
      select t.id, t.name, t.status, t.plan_key as plan, sg.status as signup,
             u.email as owner_email, sg.requested_at as requested,
             (select count(*)::int from app.stations s
               where s.tenant_id = t.id and s.status <> 'ARCHIVED') as stations,
             (select count(*)::int from app.memberships m
               where m.tenant_id = t.id and m.status = 'ACTIVE') as staff
        from app.tenants t
        left join platform.organisation_signups sg on sg.tenant_id = t.id
        left join app.users u on u.id = sg.owner_user_id
       where ${filter === 'pending' ? sql`sg.status = 'PENDING'` : sql`true`}
       order by t.created_at`;
    if (rows.length === 0) process.stdout.write('No organisations found.\n');
    for (const row of rows) {
      const signup = row.signup ? `signup ${row.signup}` : 'created by operator';
      process.stdout.write(
        `${row.id}  ${row.name}\n    ${row.status} | plan ${row.plan} | ${row.stations} stations | ${row.staff} active staff | ${signup}` +
          (row.owner_email ? ` | owner ${row.owner_email}` : '') +
          '\n',
      );
    }
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from platform.sales_enquiries where status = 'NEW'`;
    process.stdout.write(`\nNew sales enquiries waiting: ${n}${n ? '  (pnpm ops:sales)' : ''}\n`);
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Failed'}\n`);
  process.exitCode = 1;
});
