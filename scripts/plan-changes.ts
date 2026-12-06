/**
 * Operator tool (DEC-065): plan changes owners made themselves, so you can invoice them by hand.
 *
 *   pnpm ops:plans                              changes not yet invoiced
 *   pnpm ops:plans all                          every owner plan change
 *   pnpm ops:plans done <id> "<your name>"      mark one as invoiced
 *
 * Needs DATABASE_DIRECT_URL as the migration owner (typed into the shell by you, never into chat).
 */
import 'dotenv/config';

import postgres from 'postgres';

async function main(): Promise<void> {
  const [command, id, doneBy] = process.argv.slice(2);
  const url = process.env.DATABASE_DIRECT_URL;
  if (!url) throw new Error('DATABASE_DIRECT_URL is required (migration owner)');

  const sql = postgres(url, { max: 1 });
  try {
    if (command === 'done') {
      if (!id || !doneBy || doneBy.trim().length < 2) {
        throw new Error('Usage: ops:plans done <id> "<your name>"');
      }
      const updated = await sql`
        update platform.organisation_admin_log
           set invoiced_at = now(), invoiced_by = ${doneBy.trim()}
         where id = ${id}::uuid and action = 'PLAN_CHANGED_BY_OWNER' and invoiced_at is null
        returning id`;
      if (updated.length === 0) throw new Error('No un-invoiced plan change has that id.');
      process.stdout.write('Marked invoiced.\n');
      return;
    }
    if (command !== undefined && command !== 'all') {
      throw new Error('Usage: ops:plans [all] | ops:plans done <id> "<your name>"');
    }
    const rows = await sql<
      {
        id: string;
        done_at: Date;
        detail: string;
        name: string;
        slug: string;
        invoiced_at: Date | null;
        invoiced_by: string | null;
      }[]
    >`
      select l.id, l.done_at, l.detail, t.name, t.slug, l.invoiced_at, l.invoiced_by
        from platform.organisation_admin_log l
        join app.tenants t on t.id = l.tenant_id
       where l.action = 'PLAN_CHANGED_BY_OWNER'
         and ${command === 'all' ? sql`true` : sql`l.invoiced_at is null`}
       order by l.done_at`;
    if (rows.length === 0) process.stdout.write('Nothing to invoice.\n');
    for (const row of rows) {
      process.stdout.write(
        `${row.id}  ${row.done_at.toISOString()}  ${row.name} (${row.slug})  ${row.detail}` +
          (row.invoiced_at
            ? `  invoiced ${row.invoiced_at.toISOString()} by ${row.invoiced_by}\n`
            : '\n'),
      );
    }
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Failed'}\n`);
  process.exitCode = 1;
});
