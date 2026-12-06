import 'server-only';

import { sql } from 'drizzle-orm';

import { getDatabase } from '../../platform/db';
import type { OrganisationSignupState } from './contracts';

/** The signed-in account's own sign-up state. The database function answers only for that id. */
export async function readOrganisationSignupState(
  clerkUserId: string,
  database: Pick<ReturnType<typeof getDatabase>, 'execute'> = getDatabase(),
): Promise<OrganisationSignupState> {
  const rows = await database.execute<{ status: string; organisation_name: string }>(
    sql`select status, organisation_name from app.read_organisation_signup_state(${clerkUserId})`,
  );
  const row = rows[0];
  if (!row) return { status: 'NONE' };
  return {
    status: row.status as 'PENDING' | 'APPROVED' | 'REJECTED',
    organisationName: row.organisation_name,
  };
}
