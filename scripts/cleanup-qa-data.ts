/**
 * Removes the junk draft release note left behind by QA testing (signatories "vbvg" and "jhigjf",
 * truck "ytury", driver "mcndj"). LOCAL DEVELOPMENT DATABASE ONLY.
 *
 *   pnpm exec tsx scripts/cleanup-qa-data.ts --confirm
 *
 * Without --confirm it only says what it would remove and stops. It refuses to run unless the
 * database host is localhost, 127.0.0.1 or ::1, and it never touches anything but this one note
 * (and only while it is still a draft). Saved signatory, truck and driver records are left alone.
 *
 * Needs DATABASE_DIRECT_URL (a local owner connection) in the environment.
 */
import 'dotenv/config';

import postgres from 'postgres';

const NOTE_ID = '768a2178-a16b-41a8-90f9-45be0c81c9f7';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function localUrl(): string {
  const url = process.env.DATABASE_DIRECT_URL;
  if (!url) throw new Error('DATABASE_DIRECT_URL is required (a local connection).');
  const host = new URL(url).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `Refusing to run: the database host is "${host}", not localhost. This script is for local development data only.`,
    );
  }
  return url;
}

async function main(): Promise<void> {
  const confirmed = process.argv.includes('--confirm');
  const sql = postgres(localUrl(), { max: 1 });
  try {
    const notes = await sql<
      {
        id: string;
        status: string;
        truck_reg: string;
        driver_name: string;
        signatories: string[];
        lines: number;
      }[]
    >`
      select n.id, n.status, n.truck_reg, n.driver_name,
             coalesce(
               (select array_agg(s.full_name order by s.full_name) from app.release_note_signatories s
                 where s.tenant_id = n.tenant_id
                   and s.id in (n.signatory_id, n.signatory2_id, n.signatory3_id, n.signatory4_id)),
               '{}'
             ) as signatories,
             (select count(*)::int from app.release_note_lines l
               where l.tenant_id = n.tenant_id and l.document_id = n.id) as lines
        from app.release_notes n
       where n.id = ${NOTE_ID}`;
    const note = notes[0];
    if (!note) {
      process.stdout.write(`Nothing to do: release note ${NOTE_ID} does not exist.\n`);
      return;
    }
    if (note.status !== 'DRAFT') {
      throw new Error(`Refusing: the note is ${note.status}, and only a draft may be removed.`);
    }
    process.stdout.write(
      `Release note ${note.id} (DRAFT): truck "${note.truck_reg}", driver "${note.driver_name}", ` +
        `signatories ${note.signatories.map((name) => `"${name}"`).join(', ') || 'none'}, ` +
        `${note.lines} line(s).\n`,
    );
    if (!confirmed) {
      process.stdout.write(
        'Dry run. Nothing was deleted. Run again with --confirm to delete it.\n',
      );
      return;
    }
    await sql.begin(async (tx) => {
      const lines = await tx`
        delete from app.release_note_lines where document_id = ${NOTE_ID} returning id`;
      const removed = await tx`
        delete from app.release_notes where id = ${NOTE_ID} and status = 'DRAFT' returning id`;
      if (removed.length !== 1) throw new Error('The note could not be deleted; nothing changed.');
      process.stdout.write(`Deleted release note ${NOTE_ID} and ${lines.length} line(s).\n`);
    });
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
