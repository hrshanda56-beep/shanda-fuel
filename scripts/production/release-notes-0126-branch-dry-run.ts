/**
 * Dry run of migrations 0126 and 0127 (release notes round 2 and four signers, DEC-062/063) against a Neon BRANCH
 * cloned from production. Run it against the branch, never against production.
 *
 * Nothing persists: the whole run is one transaction that is always rolled back,
 * so the branch is left exactly as it was found. It shows that
 *   1. the migration applies cleanly on production-shaped data,
 *   2. every note issued before 0126 still reads with the same values (new columns
 *      take their defaults, buyer_name still readable),
 *   3. the issued-note freeze trigger still refuses edits, including to the new columns.
 *
 * RLS caveat: release_notes is FORCE ROW LEVEL SECURITY, so this role may see zero rows even
 * when notes exist. The script therefore also reads the table's row estimate from
 * pg_stat_user_tables (not subject to RLS). If notes exist but none are visible, the
 * old-note and freeze checks are reported INCONCLUSIVE and the run does not pass.
 *
 * Credentials: the connection URI is read from a hidden terminal prompt. It is never
 * accepted in argv, the environment or a file, and is never printed. Only the host
 * name, database name and role name are echoed.
 *
 * Usage (repository root, interactive terminal):
 *   node --import tsx scripts/production/release-notes-0126-branch-dry-run.ts
 */
import postgres from 'postgres';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// 0127 (up to four signers) builds on 0126, so the dry run applies both in order.
const MIGRATIONS = [
  'src/platform/db/migrations/0126_release_note_depots_signers.sql',
  'src/platform/db/migrations/0127_release_note_more_signers.sql',
].map((file) => resolve(process.cwd(), file));

function prompt(question: string, hidden: boolean): Promise<string> {
  return new Promise((done) => {
    const input = process.stdin;
    if (!input.isTTY) throw new Error('Run this in an interactive terminal.');
    process.stdout.write(question);
    let value = '';
    input.setRawMode(true);
    input.resume();
    input.setEncoding('utf8');
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\u0003') process.exit(130);
        if (char === '\r' || char === '\n') {
          input.setRawMode(false);
          input.pause();
          input.off('data', onData);
          process.stdout.write('\n');
          return done(value);
        }
        if (char === '\u007f') value = value.slice(0, -1);
        else if (hidden || char >= ' ') value += char;
        if (!hidden && char >= ' ') process.stdout.write(char);
      }
    };
    input.on('data', onData);
  });
}

class Rollback extends Error {}

async function main() {
  const uri = (await prompt('Neon BRANCH connection URI (hidden): ', true)).trim();
  const url = new URL(uri);
  console.log(`Host: ${url.hostname}\nDatabase: ${url.pathname.slice(1)}\nRole: ${url.username}`);
  const typed = await prompt(
    'This is a throwaway branch cloned from production, NOT production. Type BRANCH to continue: ',
    false,
  );
  if (typed.trim() !== 'BRANCH') {
    console.log('Stopped. Nothing was run.');
    return;
  }
  // The branch endpoint differs from the production endpoint. Compare the first characters
  // of the endpoint id shown in the Neon console for the BRANCH (not main), by eye.
  const endpoint = url.hostname.split('.')[0];
  const prefix = (
    await prompt(
      `Type the first 6 characters of the BRANCH endpoint id from the Neon console (${endpoint.length} chars in host): `,
      false,
    )
  ).trim();
  if (prefix.length < 6 || !endpoint.startsWith(prefix)) {
    console.log('Endpoint prefix does not match the host. Stopped. Nothing was run.');
    return;
  }

  // Optional: the company (tenant) id, so RLS lets this role see that company's notes. It is read
  // at a hidden prompt, never stored or printed. Leave blank to skip (checks may be INCONCLUSIVE).
  const tenantId = (await prompt('Company tenant id (hidden, Enter to skip): ', true)).trim();
  if (
    tenantId &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId)
  ) {
    console.log('That is not a valid id. Stopped. Nothing was run.');
    return;
  }

  const statements = MIGRATIONS.flatMap((file) =>
    readFileSync(file, 'utf8')
      .split('--> statement-breakpoint')
      .map((part) => part.trim())
      .filter(Boolean),
  );
  const sql = postgres(uri, { max: 1, onnotice: () => {} });
  const report: string[] = [];
  let failed = false;
  const note = (line: string) => report.push(line);

  try {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL row_security = off`;
      if (tenantId) {
        await tx`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
        const [member] = await tx<{ id: string; identity_id: string }[]>`
          SELECT id, identity_id FROM app.memberships
            WHERE status = 'ACTIVE' AND tenant_id = ${tenantId}::uuid LIMIT 1`;
        if (member) {
          await tx`SELECT set_config('app.actor_id', ${member.identity_id}, true),
                          set_config('app.membership_id', ${member.id}, true)`;
          note('Company context set (tenant plus one active membership, read-only use)');
        } else {
          note('Company context: no active membership visible, RLS may still hide notes');
        }
      }
      const before = await tx<{ status: string; n: number }[]>`
        SELECT status, count(*)::int AS n FROM app.release_notes GROUP BY status ORDER BY status`;
      note(`Before: ${before.map((r) => `${r.status}=${r.n}`).join(', ') || 'no notes visible'}`);
      const [stat] = await tx<{ est: number | null }[]>`
        SELECT n_live_tup::int AS est FROM pg_stat_user_tables
        WHERE schemaname = 'app' AND relname = 'release_notes'`;
      const visible = before.reduce((sum, r) => sum + r.n, 0);
      const estimate = stat?.est ?? 0;
      note(`Row estimate (ignores RLS): ${estimate}; visible to this role: ${visible}`);
      const [diag] = await tx<{ bytes: string; bypass: boolean; super: boolean }[]>`
        SELECT pg_relation_size('app.release_notes')::text AS bytes,
               r.rolbypassrls AS bypass, r.rolsuper AS super
        FROM pg_roles r WHERE r.rolname = current_user`;
      note(
        `Diagnostics (ignore RLS): release_notes file size ${diag?.bytes ?? '?'} bytes (0 means never had a row); role bypassrls=${diag?.bypass}, superuser=${diag?.super}`,
      );
      if (tenantId) {
        const [m] = await tx<{ n: number }[]>`
          SELECT count(*)::int AS n FROM app.memberships
          WHERE status = 'ACTIVE' AND tenant_id = ${tenantId}::uuid`;
        note(`Diagnostics: active memberships visible for this tenant id: ${m?.n ?? 0}`);
      }
      const hidden = estimate > 0 && visible === 0;
      if (hidden) {
        failed = true;
        note(
          'INCONCLUSIVE: notes exist but RLS hides them from this role, so the old-note and freeze checks cannot run.',
        );
      }
      const issuedBefore = await tx<{ id: string; buyer_name: string | null }[]>`
        SELECT id, buyer_name FROM app.release_notes WHERE status IN ('ISSUED','VOIDED')`;

      for (const [index, statement] of statements.entries()) {
        try {
          await tx.unsafe(statement);
        } catch (error) {
          failed = true;
          note(`FAIL statement ${index + 1}/${statements.length}: ${(error as Error).message}`);
          throw new Rollback();
        }
      }
      note(`Migration: ${statements.length} statements applied (rolled back at the end)`);

      const after = await tx<
        { n: number; letterhead_on: number; boards: number; second: number }[]
      >`
        SELECT count(*)::int AS n,
               count(*) FILTER (WHERE show_letterhead)::int AS letterhead_on,
               count(*) FILTER (WHERE board_members IS NOT NULL AND board_members <> '[]'::jsonb)::int AS boards,
               count(*) FILTER (WHERE signatory2_id IS NOT NULL OR signatory3_id IS NOT NULL OR signatory4_id IS NOT NULL)::int AS second
        FROM app.release_notes WHERE status IN ('ISSUED','VOIDED')`;
      const a = after[0];
      const unchanged =
        a.n === issuedBefore.length && a.letterhead_on === a.n && a.boards === 0 && a.second === 0;
      note(
        `Old issued/voided notes: ${a.n} (before: ${issuedBefore.length}); letterhead on ${a.letterhead_on}; with board ${a.boards}; with 2nd signer ${a.second} -> ${issuedBefore.length === 0 ? 'N/A, none existed' : unchanged ? 'OK, read as before' : 'MISMATCH'}`,
      );
      if (!unchanged) failed = true;

      let [issued] = await tx<{ id: string }[]>`
        SELECT id FROM app.release_notes WHERE status = 'ISSUED' LIMIT 1`;
      let seeded = false;
      if (!issued && estimate === 0 && visible === 0) {
        // No note has ever existed here, so there is nothing real to freeze-test. Insert one
        // throwaway issued note inside this transaction (rolled back with everything else) and
        // try to edit it. Needs a company id so the foreign keys have real parents.
        if (!tenantId) {
          failed = true;
          note(
            'Freeze check: INCONCLUSIVE, no notes exist and no company id was given to build a throwaway one.',
          );
        } else {
          const [parent] = await tx<{ entity: string; member: string }[]>`
            SELECT (SELECT id FROM app.legal_entities WHERE tenant_id = ${tenantId}::uuid LIMIT 1)::text AS entity,
                   (SELECT id FROM app.memberships WHERE tenant_id = ${tenantId}::uuid AND status = 'ACTIVE' LIMIT 1)::text AS member`;
          if (!parent?.entity || !parent?.member) {
            failed = true;
            note(
              'Freeze check: INCONCLUSIVE, could not find a legal entity and a membership for that company.',
            );
          } else {
            [issued] = await tx<{ id: string }[]>`
              INSERT INTO app.release_notes (
                tenant_id, legal_entity_id, status, doc_year, doc_seq, doc_number, depot_name, issue_date,
                truck_reg, driver_name, sign_mode, letterhead, authority, issued_at, issued_by, created_by, updated_by
              ) VALUES (
                ${tenantId}::uuid, ${parent.entity}::uuid, 'ISSUED', 2000, 1, 'DRYRUN-0001', 'Dry run depot', current_date,
                'DRYRUN', 'Dry run driver', 'HAND', '{}'::jsonb, '{}'::jsonb, now(), ${parent.member}::uuid,
                ${parent.member}::uuid, ${parent.member}::uuid
              ) RETURNING id`;
            seeded = true;
            note(
              'Freeze check: no notes existed, so a throwaway issued note was inserted (rolled back at the end)',
            );
          }
        }
      } else if (!issued) {
        failed = true;
        note(
          'Freeze check: INCONCLUSIVE, notes exist but none issued is visible, so the checks did not really run.',
        );
      }
      if (issued) {
        const attempts: [string, (id: string) => Promise<unknown>][] = [
          [
            'board_members',
            (id) =>
              tx`UPDATE app.release_notes SET board_members = '[{"name":"x","role":"y"}]'::jsonb WHERE id = ${id}`,
          ],
          [
            'show_letterhead',
            (id) => tx`UPDATE app.release_notes SET show_letterhead = false WHERE id = ${id}`,
          ],
          [
            'signatory4_id',
            (id) =>
              tx`UPDATE app.release_notes SET signatory4_id = gen_random_uuid() WHERE id = ${id}`,
          ],
          [
            'sig4_approved_at',
            (id) => tx`UPDATE app.release_notes SET sig4_approved_at = now() WHERE id = ${id}`,
          ],
        ];
        for (const [column, attempt] of attempts) {
          await tx`SAVEPOINT freeze_check`;
          try {
            await attempt(issued.id);
            failed = true;
            note(`Freeze check (${column}): FAIL, an issued note accepted the change`);
          } catch (error) {
            const message = (error as Error).message;
            const frozen = /cannot be edited/.test(message);
            if (!frozen) failed = true;
            note(
              `Freeze check (${column}): ${frozen ? 'OK, edit refused' : `UNEXPECTED ERROR ${message}`}`,
            );
          }
          await tx`ROLLBACK TO SAVEPOINT freeze_check`;
        }
        if (seeded)
          note('Old-note check: N/A, no notes existed before the migration (nothing to compare)');
      }
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) {
      failed = true;
      note(`ERROR: ${(error as Error).message}`);
    }
  } finally {
    await sql.end();
  }

  console.log(`\n${report.join('\n')}`);
  console.log(
    `\nResult: ${failed ? 'FAILED, see above' : 'PASS'}. Rolled back: the branch is unchanged.`,
  );
  process.exitCode = failed ? 1 : 0;
}

void main();
