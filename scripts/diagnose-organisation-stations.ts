/**
 * Operator tool: why does an organisation show no stations? Read-only.
 *
 *   pnpm ops:diagnose-stations <tenant_id>
 *
 * Prints the organisation, its legal entities, its stations (with status), each membership with
 * its status and role assignments. Needs DATABASE_DIRECT_URL as the migration owner (typed into
 * the shell by you, never into chat). Prints no secrets, emails only.
 */
import 'dotenv/config';

import postgres from 'postgres';

async function main(): Promise<void> {
  const tenantId = process.argv[2];
  if (!tenantId || !/^[0-9a-f-]{36}$/i.test(tenantId))
    throw new Error('Usage: ops:diagnose-stations <tenant_id>');
  const url = process.env.DATABASE_DIRECT_URL;
  if (!url) throw new Error('DATABASE_DIRECT_URL is required (migration owner)');
  const sql = postgres(url, { max: 1 });
  const out = (line: string) => process.stdout.write(`${line}\n`);
  try {
    const [t] = await sql<{ name: string; status: string; plan: string }[]>`
      select name, status, plan_key as plan from app.tenants where id = ${tenantId}`;
    if (!t) throw new Error('No such organisation.');
    out(`Organisation: ${t.name} | ${t.status} | plan ${t.plan}`);
    const entities = await sql<{ id: string; legal_name: string; status: string }[]>`
      select id, legal_name, status from app.legal_entities where tenant_id = ${tenantId}`;
    out(`\nLegal entities (${entities.length}):`);
    for (const e of entities) out(`  ${e.id}  ${e.legal_name} | ${e.status}`);
    const stations = await sql<
      { id: string; code: string; name: string; status: string; timezone: string; le: string }[]
    >`select id, code, name, status, timezone, legal_entity_id as le
        from app.stations where tenant_id = ${tenantId} order by code`;
    out(`\nStations (${stations.length}):`);
    for (const s of stations) {
      const known = entities.some((e) => e.id === s.le);
      out(
        `  ${s.code}  ${s.name} | ${s.status} | ${s.timezone} | legal entity ${known ? 'found' : 'MISSING'}`,
      );
    }
    const members = await sql<{ email: string | null; status: string; roles: string | null }[]>`
      select u.email, m.status,
             (select string_agg(r.role_code || '@' || r.scope_type, ', ')
                from app.membership_role_assignments r
               where r.membership_id = m.id and r.tenant_id = m.tenant_id) as roles
        from app.memberships m left join app.users u on u.id = m.identity_id
       where m.tenant_id = ${tenantId}`;
    out(`\nMemberships (${members.length}):`);
    for (const m of members)
      out(`  ${m.email ?? '(no email)'} | ${m.status} | ${m.roles ?? 'NO ROLES'}`);
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Failed'}\n`);
  process.exitCode = 1;
});
