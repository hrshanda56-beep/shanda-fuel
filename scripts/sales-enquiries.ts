/**
 * Operator tool (DEC-064): read "Talk to sales" enquiries and mark them handled.
 *
 *   pnpm ops:sales                              new enquiries
 *   pnpm ops:sales all                          every enquiry
 *   pnpm ops:sales done <id> CONTACTED|CLOSED "<your name>" "<note>"
 *
 * Needs DATABASE_DIRECT_URL as the migration owner (typed into the shell by you, never into chat).
 */
import 'dotenv/config';

import postgres from 'postgres';

async function main(): Promise<void> {
  const [command, id, status, doneBy, note] = process.argv.slice(2);
  const url = process.env.DATABASE_DIRECT_URL;
  if (!url) throw new Error('DATABASE_DIRECT_URL is required (migration owner)');

  const sql = postgres(url, { max: 1 });
  try {
    if (command === 'done') {
      if (!id || (status !== 'CONTACTED' && status !== 'CLOSED') || !doneBy) {
        throw new Error('Usage: ops:sales done <id> CONTACTED|CLOSED "<your name>" "<note>"');
      }
      await sql`select platform.handle_sales_enquiry(${id}::uuid, ${status}, ${doneBy}, ${note ?? ''})`;
      process.stdout.write(`Marked ${status}.\n`);
      return;
    }
    if (command !== undefined && command !== 'all') {
      throw new Error(
        'Usage: ops:sales [all] | ops:sales done <id> CONTACTED|CLOSED "<name>" "<note>"',
      );
    }
    const rows = await sql<
      {
        id: string;
        created_at: Date;
        contact_name: string;
        company_name: string;
        email: string;
        phone: string | null;
        station_count: string;
        message: string | null;
        status: string;
      }[]
    >`
      select id, created_at, contact_name, company_name, email, phone, station_count, message, status
        from platform.sales_enquiries
       where ${command === 'all' ? sql`true` : sql`status = 'NEW'`}
       order by created_at`;
    if (rows.length === 0) process.stdout.write('No enquiries.\n');
    for (const row of rows) {
      process.stdout.write(
        `${row.id}  ${row.created_at.toISOString()}  ${row.status}\n` +
          `    ${row.contact_name}, ${row.company_name} | ${row.email}${row.phone ? ` | ${row.phone}` : ''} | stations: ${row.station_count}\n` +
          (row.message ? `    "${row.message.replace(/\s+/g, ' ')}"\n` : ''),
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
