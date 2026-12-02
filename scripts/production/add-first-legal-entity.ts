/**
 * EXECUTABLE one-off repair after the owner reset (DEC-061).
 *
 * Why: the app only shows an organisation to its owners once it has at least one
 * active legal entity (src/modules/context/queries.ts skips rows without one).
 * The reset emptied the legal entities, so owners saw "You don't have a
 * workplace yet" and could not reach guided setup. This adds the ONE legal
 * entity (the company) back. No stations are created; owners still do that
 * through guided setup.
 *
 * It does exactly one INSERT into app.legal_entities, in one transaction, only
 * if the organisation currently has zero legal entities and zero stations.
 *
 * Credentials: hidden terminal prompt only, never argv, environment or a file.
 * Direct (non-pooled) connection, as migration_owner.
 *
 * Usage (interactive terminal, repository root):
 *   node --import tsx scripts/production/add-first-legal-entity.ts
 */
import postgres from 'postgres';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createTerminalPrompter } from './reset-to-three-owners-dry-run';

type Row = Record<string, unknown>;
type Prompter = {
  hidden(question: string): Promise<string>;
  visible(question: string): Promise<string>;
};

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
  const legalName = (await prompter.visible('Company legal name (as it should appear): ')).trim();
  if (legalName.length < 1 || legalName.length > 240)
    throw new Error('The company name must be 1 to 240 characters.');
  const registration =
    (await prompter.visible('Registration reference (optional, Enter to skip): ')).trim() || null;

  const sql = postgres(uri, { max: 1, onnotice: () => undefined, connect_timeout: 20 });
  try {
    let database = '';
    let tenantId = '';
    let tenantName = '';
    await sql.begin('read only', async (tx) => {
      const [who] = await tx<Row[]>`select current_user as role, current_database() as database`;
      if (who!.role !== 'migration_owner')
        throw new Error(`Connected as "${String(who!.role)}". This must run as migration_owner.`);
      database = String(who!.database);
      const tenants = await tx<Row[]>`select id, name from app.tenants`;
      if (tenants.length !== 1)
        throw new Error(
          `Expected exactly 1 organisation, found ${tenants.length}. Nothing changed.`,
        );
      tenantId = String(tenants[0]!.id);
      tenantName = String(tenants[0]!.name);
      const [n] = await tx<Row[]>`
        select (select count(*) from app.legal_entities)::int as legal_entities,
               (select count(*) from app.stations)::int as stations`;
      if (n!.legal_entities !== 0 || n!.stations !== 0)
        throw new Error(
          `Organisation already has ${String(n!.legal_entities)} legal entities and ${String(n!.stations)} stations. Nothing changed.`,
        );
    });

    write('\n== Plan (nothing has been changed yet) ==');
    write(`  database: ${database}   host: ${parsed.hostname}`);
    write(`  organisation: ${tenantName}`);
    write(
      `  will add ONE legal entity: "${legalName}"${registration ? ` (reg ${registration})` : ''}`,
    );
    write('  no stations, users or other rows are touched.');
    const typed = (
      await prompter.visible(`\nType  ADD ${database}  to proceed, anything else cancels: `)
    ).trim();
    if (typed !== `ADD ${database}`) {
      write('Cancelled. Nothing was changed.');
      return 0;
    }

    await sql.begin(async (tx) => {
      await tx`
        insert into app.legal_entities (id, tenant_id, legal_name, registration_reference)
        values (gen_random_uuid(), ${tenantId}::uuid, ${legalName}, ${registration})`;
      const [after] = await tx<Row[]>`
        select count(*)::int as n from app.legal_entities
        where tenant_id = ${tenantId}::uuid and status = 'ACTIVE'`;
      if (after!.n !== 1) throw new Error('Post-check failed; rolled back.');
    });
    write(
      'COMMITTED. 1 legal entity added. Owners: sign out, sign in again, then run guided setup.',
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
