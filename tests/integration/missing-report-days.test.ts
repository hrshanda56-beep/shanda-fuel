import { seedClerkSession, seedActiveStepUp, clerkHeaders } from './auth-session-fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres, { type Sql } from 'postgres';
import { randomUUID } from 'node:crypto';
import { GET as dailyGet } from '../../src/app/api/reports/daily/route';

/**
 * "Missing reports": a day entered afterwards (catch-up or a test) must not make every day since
 * count as missing. The station starts owing reports on its first day opened on the day itself.
 * Synthetic data, new ids every run.
 */
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required for missing report day tests.');

const ids = {
  tenant: randomUUID(),
  legal: randomUUID(),
  station: randomUUID(),
  admin: randomUUID(),
  membership: randomUUID(),
  session: randomUUID(),
};
const token = `missing-days-token-${ids.admin}`;
const ZONE = 'Africa/Harare';
let client: Sql;

/** A date in the station's own zone, `back` days before today. */
function stationDay(back: number): string {
  const at = new Date(Date.now() - back * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(at);
}

async function missingDays(): Promise<string[]> {
  const response = await dailyGet(
    new Request(
      `http://127.0.0.1:3000/api/reports/daily?tenantId=${ids.tenant}&stationIds=${ids.station}&fromDate=${stationDay(30)}&toDate=${stationDay(0)}`,
      { headers: { ...clerkHeaders(token) } },
    ),
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { missingReportDays: { businessDate: string }[] };
  return body.missingReportDays.map((day) => day.businessDate);
}

describe('missing report days (PostgreSQL)', () => {
  beforeAll(async () => {
    process.env.APP_ENV ??= 'test';
    process.env.APP_URL ??= 'http://127.0.0.1:3000';
    process.env.AUDIT_SIGNING_KEY_ID ??= 'integration-missing-key';
    process.env.AUDIT_SIGNING_KEY ??= 'integration-missing-secret-integration-missing-secret';
    client = postgres(databaseUrl!, { max: 4, prepare: false });
    await client.unsafe(`
      insert into app.tenants (id, name, slug) values ('${ids.tenant}', 'Missing Days Tenant', 'missing-days-${ids.tenant.slice(0, 8)}');
      insert into app.users (id, name, email) values ('${ids.admin}', 'Missing Days Admin', 'missing-days-${ids.admin}@example.test');
      insert into app.memberships (id, tenant_id, identity_id, status) values ('${ids.membership}', '${ids.tenant}', '${ids.admin}', 'ACTIVE');
      insert into app.legal_entities (id, tenant_id, legal_name) values ('${ids.legal}', '${ids.tenant}', 'Missing Days Legal');
      insert into app.stations (id, tenant_id, legal_entity_id, code, name, status, timezone)
        values ('${ids.station}', '${ids.tenant}', '${ids.legal}', 'MISSD', 'Missing Days Station', 'ACTIVE', '${ZONE}');
      insert into app.membership_role_assignments (tenant_id, membership_id, role_code, scope_type, legal_entity_id, station_id)
        values ('${ids.tenant}', '${ids.membership}', 'ADMINISTRATOR', 'TENANT', null, null);
      -- A day typed in long afterwards, and two ordinary days opened on the day.
      insert into app.station_business_days (id, tenant_id, station_id, business_date, state, entered_late, entered_late_by, entered_late_at)
        values (gen_random_uuid(), '${ids.tenant}', '${ids.station}', '${stationDay(20)}', 'NOT_STARTED', true, '${ids.membership}', now());
      insert into app.station_business_days (id, tenant_id, station_id, business_date, state)
        values (gen_random_uuid(), '${ids.tenant}', '${ids.station}', '${stationDay(4)}', 'NOT_STARTED'),
               (gen_random_uuid(), '${ids.tenant}', '${ids.station}', '${stationDay(3)}', 'NOT_STARTED');
    `);
    await seedClerkSession(client, ids.session, token, ids.admin, true);
    await seedActiveStepUp(client, ids.session, ids.tenant);
  });

  afterAll(async () => client?.end());

  it('counts only days since the first day opened on the day, not since a late-entered one', async () => {
    const missing = await missingDays();
    // The report is late after one day of grace, so the last day that can be missing is two back.
    expect(missing).toEqual(expect.arrayContaining([stationDay(4), stationDay(3), stationDay(2)]));
    expect(missing).not.toContain(stationDay(20));
    expect(missing).not.toContain(stationDay(10));
    expect(missing.every((day) => day >= stationDay(4))).toBe(true);
  });

  it('counts from the creation date when every day was entered late', async () => {
    await client.unsafe(
      `update app.station_business_days set entered_late = true, entered_late_by = '${ids.membership}', entered_late_at = now() where station_id = '${ids.station}'`,
    );
    const missing = await missingDays();
    // Nothing earlier than the day the station was created (today, in these tests) is owed.
    expect(missing.every((day) => day >= stationDay(0))).toBe(true);
  });
});
