/**
 * READ-ONLY dry run for the "start from scratch with 3 owners" database reset.
 *
 * This file can never change data: every statement runs inside a
 * `BEGIN READ ONLY` transaction that is always rolled back. The executable
 * reset is a separate, separately reviewed script that does not exist until a
 * human has reviewed this report (AGENTS.md section 7.3 pattern).
 *
 * Credentials: the connection URI is read from a hidden terminal prompt. It is
 * never accepted in argv, the environment or a file, and is never printed.
 * Only the host name, database name and role name are echoed.
 *
 * Usage (from the repository root, interactive terminal):
 *   node --import tsx scripts/production/reset-to-three-owners-dry-run.ts
 */
import postgres from 'postgres';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export const KEEP_UNTOUCHED = [
  'drizzle.__drizzle_migrations',
  'platform.permission_definitions',
  'platform.role_definitions',
  'platform.role_permissions',
] as const;

/** Only the rows for the three owners survive in these tables. */
export const KEEP_FILTERED = [
  'app.tenants',
  'app.users',
  'app.auth_identities',
  'app.memberships',
  'app.membership_role_assignments',
  'app.staff_number_registry',
] as const;

type Prompter = {
  hidden(question: string): Promise<string>;
  visible(question: string): Promise<string>;
};

export function createTerminalPrompter(
  input: NodeJS.ReadStream = process.stdin,
  output: NodeJS.WriteStream = process.stdout,
): Prompter {
  if (!input.isTTY || !output.isTTY) throw new Error('This tool needs an interactive terminal.');
  const read = (question: string, hidden: boolean) =>
    new Promise<string>((resolve, reject) => {
      output.write(question);
      let value = '';
      input.setEncoding('utf8');
      if (hidden) input.setRawMode(true);
      input.resume();
      const finish = (error?: Error) => {
        input.removeListener('data', onData);
        if (hidden) input.setRawMode(false);
        input.pause();
        output.write('\n');
        if (error) reject(error);
        else resolve(value);
      };
      const onData = (chunk: string) => {
        for (const char of chunk) {
          if (char === '\r' || char === '\n') return finish();
          if (char === '\u0003') return finish(new Error('cancelled'));
          if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
          else if (hidden || char >= ' ') value += char;
        }
      };
      input.on('data', onData);
    });
  return {
    hidden: (question) => read(question, true),
    visible: (question) => read(question, false),
  };
}

type Row = Record<string, unknown>;

function table(rows: readonly Row[]): string {
  if (rows.length === 0) return '  (none)';
  const cols = Object.keys(rows[0]!);
  const text = rows.map((row) => cols.map((col) => String(row[col] ?? '—')));
  const widths = cols.map((col, i) => Math.max(col.length, ...text.map((r) => r[i]!.length)));
  const line = (cells: readonly string[]) =>
    '  ' + cells.map((cell, i) => cell.padEnd(widths[i]!)).join('  ');
  return [line(cols), line(widths.map((w) => '-'.repeat(w))), ...text.map(line)].join('\n');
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
  const rawEmails = [
    await prompter.visible('First owner staff number [blank on both = just list everyone]: '),
    await prompter.visible('Second owner email: '),
  ];
  const sql = postgres(uri, { max: 1, onnotice: () => undefined, connect_timeout: 20 });
  if (rawEmails.every((value) => value.trim() === '')) {
    try {
      await sql.begin('read only', async (tx) => {
        write('\n== Everyone in this database (read only) ==');
        write(
          table(
            await tx<Row[]>`
          select u.name, u.email, s.staff_number, m.status,
                 (select string_agg(a.role_code || '/' || a.scope_type, ', ')
                    from app.membership_role_assignments a where a.membership_id = m.id) as roles
          from app.users u
          left join app.staff_number_registry s on s.internal_user_id = u.id
          left join app.memberships m on m.identity_id = u.id
          order by u.name`,
          ),
        );
        write('\n== Invitations ==');
        write(
          table(
            await tx<Row[]>`
          select i.invited_name as name, i.invited_email as email, i.status,
                 i.assigned_role as role, i.scope_type, i.expires_at::date as expires,
                 (select s.staff_number from app.staff_number_registry s where s.reserved_invitation_id = i.id) as reserved_staff_number
          from app.staff_invitations i order by i.created_at`,
          ),
        );
      });
    } finally {
      await sql.end({ timeout: 5 });
    }
    write(
      '\nNothing was changed. Re-run and enter the staff number and email of the two owners to keep.',
    );
    return 0;
  }
  const staffNumber = rawEmails[0]!.trim().toUpperCase();
  const adminEmail = rawEmails[1]!.trim().toLowerCase();
  if (!staffNumber || !adminEmail)
    throw new Error('Both the staff number and the email are required.');
  const warnings: string[] = [];
  try {
    await sql.begin('read only', async (tx) => {
      const keepIds = (
        await tx<Row[]>`
        select u.id from app.users u
        where lower(u.email) = ${adminEmail}
           or u.id in (select internal_user_id from app.staff_number_registry
                       where normalized_staff_number = ${staffNumber} and internal_user_id is not null)`
      ).map((r) => String(r.id));
      const [who] = await tx<Row[]>`
        select current_user as role, current_database() as database,
               split_part(version(), ' ', 2) as server_version,
               (select rolsuper from pg_roles where rolname = current_user) as is_superuser,
               (select rolbypassrls from pg_roles where rolname = current_user) as bypasses_rls`;
      write('\n== 1. Connection (secret-free) ==');
      write(`  host: ${parsed.hostname}`);
      write(
        `  database: ${String(who!.database)}   role: ${String(who!.role)}   server: ${String(who!.server_version)}`,
      );
      if (who!.role !== 'migration_owner') {
        warnings.push(
          `Connected as "${String(who!.role)}", not migration_owner. The real reset is built for migration_owner.`,
        );
      }

      write('\n== 2. The two existing accounts to keep ==');
      const people = await tx<Row[]>`
        select u.name, u.email, u.id as user_id,
               (select s.staff_number from app.staff_number_registry s where s.internal_user_id = u.id limit 1) as staff_number
        from app.users u where u.id = any(${keepIds}::uuid[]) order by u.name`;
      write(table(people));
      if (people.length !== 2)
        warnings.push(`Expected 2 existing accounts (the two owners) but found ${people.length}.`);

      const memberships = await tx<Row[]>`
        select u.name, t.name as organisation, m.status, m.id as membership_id,
               (select string_agg(a.role_code || '/' || a.scope_type, ', ')
                  from app.membership_role_assignments a where a.membership_id = m.id) as roles
        from app.memberships m
        join app.users u on u.id = m.identity_id
        join app.tenants t on t.id = m.tenant_id
        where u.id = any(${keepIds}::uuid[]) order by u.name, t.name`;
      write('\n  Memberships of those people:');
      write(table(memberships));
      const tenantIds = [
        ...new Set(
          (
            await tx<Row[]>`
        select distinct m.tenant_id from app.memberships m
        join app.users u on u.id = m.identity_id where u.id = any(${keepIds}::uuid[])`
          ).map((r) => String(r.tenant_id)),
        ),
      ];
      if (tenantIds.length !== 1) {
        warnings.push(
          `The three people belong to ${tenantIds.length} organisations. Exactly 1 is required; decide which to keep.`,
        );
      }

      write('\n== 3. Organisations in this database ==');
      write(
        table(
          await tx<Row[]>`
        select t.name, t.slug, t.status, t.id,
               (select count(*) from app.memberships m where m.tenant_id = t.id) as memberships,
               (case when t.id = any(${tenantIds}::uuid[]) then 'KEEP (shell only)' else 'DELETE' end) as plan
        from app.tenants t order by t.created_at`,
        ),
      );

      write('\n  Pending staff member (invitation only, not an account yet):');
      write(
        table(
          await tx<Row[]>`
        select invited_name as name, invited_email as email, status, expires_at::date as expires
        from app.staff_invitations where status = 'PENDING' and assigned_role = 'OWNER'`,
        ),
      );
      write('  Plan: the invitation is deleted by the reset; an owner re-invites her afterwards.');

      write('\n== 4. Scope check on the kept role assignments ==');
      const scoped = await tx<Row[]>`
        select u.name, a.role_code, a.scope_type, a.legal_entity_id, a.station_id
        from app.membership_role_assignments a
        join app.memberships m on m.id = a.membership_id
        join app.users u on u.id = m.identity_id
        where u.id = any(${keepIds}::uuid[])
          and (a.legal_entity_id is not null or a.station_id is not null)`;
      write(
        scoped.length === 0
          ? '  OK: all kept assignments are organisation-wide (no station or legal-entity ids).'
          : table(scoped),
      );
      if (scoped.length > 0) {
        warnings.push(
          'Some kept role assignments point at a station or legal entity, which will be deleted. They would have to be converted or dropped.',
        );
      }
      const reserved = await tx<Row[]>`
        select s.staff_number, s.reserved_invitation_id from app.staff_number_registry s
        join app.users u on u.id = s.internal_user_id
        where u.id = any(${keepIds}::uuid[]) and s.reserved_invitation_id is not null`;
      if (reserved.length > 0) {
        write('  Kept staff numbers still tied to an invitation:');
        write(table(reserved));
        warnings.push(
          'A kept staff number is tied to an invitation that will be deleted; the reset must clear that link.',
        );
      }

      write('\n== 5. Every table and what would happen to it ==');
      const stats = await tx<Row[]>`
        select n.nspname || '.' || c.relname as table_name,
               coalesce(s.n_live_tup, 0)::bigint as approx_rows,
               c.relforcerowsecurity as forced_rls
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        left join pg_stat_user_tables s on s.relid = c.oid
        where c.relkind in ('r', 'p') and n.nspname in ('app', 'platform', 'auth', 'drizzle')
        order by 1`;
      const plan = (name: string) =>
        (KEEP_UNTOUCHED as readonly string[]).includes(name)
          ? 'KEEP (reference data)'
          : (KEEP_FILTERED as readonly string[]).includes(name)
            ? 'KEEP 3 owners only'
            : 'EMPTY';
      write(
        table(
          stats.map((r) => ({
            table: r.table_name,
            approx_rows: r.approx_rows,
            plan: plan(String(r.table_name)),
          })),
        ),
      );
      const wiped = stats.filter((r) => plan(String(r.table_name)) === 'EMPTY');
      const authLeft = stats.filter((r) => String(r.table_name).startsWith('auth.'));
      write(
        `\n  ${wiped.length} tables would be emptied; ${KEEP_UNTOUCHED.length} reference tables untouched; ${KEEP_FILTERED.length} tables keep only the 3 owners.`,
      );
      write(
        '  Row counts are estimates (RLS hides most rows from migration_owner, which is expected).',
      );
      if (authLeft.length > 0)
        warnings.push(
          `Legacy "auth" schema still exists (${authLeft.length} tables). The reset does not cover it; review.`,
        );

      const missingKept = [...KEEP_UNTOUCHED, ...KEEP_FILTERED].filter(
        (name) => !stats.some((r) => r.table_name === name),
      );
      if (missingKept.length > 0)
        warnings.push(`Expected tables not found: ${missingKept.join(', ')}.`);

      write('\n== 6. Audit log ==');
      const [audit] = await tx<
        Row[]
      >`select count(*)::int as events, min(occurred_at) as first_event, max(occurred_at) as last_event from platform.security_events`;
      write(
        `  platform.security_events: ${String(audit!.events)} signed events (${String(audit!.first_event)} to ${String(audit!.last_event)}). Plan: EMPTY (you chose a brand-new look).`,
      );
    });
  } finally {
    await sql.end({ timeout: 5 });
  }

  write('\n== 7. Warnings ==');
  if (warnings.length === 0) write('  None.');
  else warnings.forEach((w, i) => write(`  ${i + 1}. ${w}`));
  write(
    '\nZero-write proof: the whole run was one READ ONLY transaction, rolled back. Nothing was changed.',
  );
  return warnings.length === 0 ? 0 : 3;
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
