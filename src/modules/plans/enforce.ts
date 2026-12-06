import 'server-only';

import { sql } from 'drizzle-orm';

import { withTenantTransaction } from '../../platform/db/transaction';
import { AppError } from '../../platform/errors';
import { isPlanKey, limitMessage, wouldExceed, type LimitedResource } from './tiers';

type Executor = Pick<Parameters<Parameters<typeof withTenantTransaction>[1]>[0], 'execute'>;

/**
 * Throws if the organisation is already at its plan limit. Call inside the tenant transaction,
 * after taking `select ... from app.tenants where id = $1 for update`, so two simultaneous adds
 * cannot both slip under the limit.
 */
export async function assertWithinPlan(
  transaction: Executor,
  tenantId: string,
  resource: LimitedResource,
): Promise<void> {
  const planRows = await transaction.execute<{ plan_key: string }>(
    sql`select plan_key from app.tenants where id = ${tenantId}`,
  );
  const planKey = planRows[0]?.plan_key;
  if (!isPlanKey(planKey)) {
    // Fail closed: an organisation with no readable plan cannot grow.
    throw new AppError('FORBIDDEN', 'Your plan could not be checked. Contact us.');
  }
  const counted =
    resource === 'stations'
      ? await transaction.execute<{ n: number }>(sql`
          select count(*)::int as n from app.stations
          where tenant_id = ${tenantId} and status <> 'ARCHIVED'`)
      : await transaction.execute<{ n: number }>(sql`
          select (
            (select count(*) from app.memberships
              where tenant_id = ${tenantId} and status in ('ACTIVE', 'INVITED'))
            +
            (select count(*) from app.staff_invitations
              where tenant_id = ${tenantId} and status = 'PENDING'
                and expires_at > clock_timestamp())
          )::int as n`);
  if (wouldExceed(planKey, resource, counted[0]?.n ?? 0)) {
    throw new AppError('FORBIDDEN', limitMessage(planKey, resource));
  }
}
