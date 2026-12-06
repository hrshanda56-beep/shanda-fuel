import 'server-only';

import { sql } from 'drizzle-orm';

import { withTenantTransaction } from '../../platform/db/transaction';
import { isPlanKey, type PlanKey, type PlanUsage } from './tiers';

type Executor = Pick<Parameters<Parameters<typeof withTenantTransaction>[1]>[0], 'execute'>;

/** Same counting rules as `assertWithinPlan` and the database function that switches plans. */
export async function readPlanUsage(transaction: Executor, tenantId: string): Promise<PlanUsage> {
  const rows = await transaction.execute<{ stations: number; staff: number }>(sql`
    select
      (select count(*) from app.stations
        where tenant_id = ${tenantId} and status <> 'ARCHIVED')::int as stations,
      ((select count(*) from app.memberships
          where tenant_id = ${tenantId} and status in ('ACTIVE', 'INVITED'))
       + (select count(*) from app.staff_invitations
          where tenant_id = ${tenantId} and status = 'PENDING' and expires_at > clock_timestamp())
      )::int as staff`);
  return { stations: rows[0]?.stations ?? 0, staff: rows[0]?.staff ?? 0 };
}

export type PlanOverview = Readonly<{ plan: PlanKey; usage: PlanUsage }>;

export async function readPlanOverview(
  transaction: Executor,
  tenantId: string,
): Promise<PlanOverview | null> {
  const rows = await transaction.execute<{ plan_key: string }>(
    sql`select plan_key from app.tenants where id = ${tenantId}`,
  );
  const plan = rows[0]?.plan_key;
  if (!isPlanKey(plan)) return null;
  return { plan, usage: await readPlanUsage(transaction, tenantId) };
}
