import 'server-only';

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

import { getAuditSigningKey } from '../../platform/config/env';
import { withTenantTransaction } from '../../platform/db/transaction';
import { AppError } from '../../platform/errors';
import { createLogger } from '../../platform/logging';
import { sqlState } from '../../platform/observability';
import { authorize } from '../../platform/security/permissions';
import { appendSecurityEvent } from '../audit/contracts';
import { resolveTenantExecutionContext } from '../tenancy/authority';
import { readPlanOverview } from './overview';
import { isPlanKey, PLANS, planFitProblems, SELF_SERVICE_PLAN_KEYS, type PlanKey } from './tiers';

const changePlanSchema = z.object({
  tenantId: z.string().uuid(),
  plan: z.enum(SELF_SERVICE_PLAN_KEYS),
});

export type PlanChangeResult = { changed: boolean; from: PlanKey; to: PlanKey };

export type PlanChangeDependencies = {
  /** Tells the operator so the change can be invoiced. Best effort: it never undoes the change. */
  notify?: (change: { organisationName: string; from: PlanKey; to: PlanKey }) => Promise<void>;
};

/**
 * An owner switches their organisation to another paid tier (DEC-065). Upgrades take effect now;
 * a smaller tier is refused while the organisation is over its limits. The database function
 * repeats every check, so this layer is only for clear messages and the signed audit event.
 */
export async function changeOwnPlan(
  request: Request,
  body: unknown,
  deps: PlanChangeDependencies = {},
): Promise<PlanChangeResult> {
  const parsed = changePlanSchema.safeParse(body);
  if (!parsed.success) throw new AppError('VALIDATION_FAILED', 'Choose one of the plans.');
  const { tenantId, plan } = parsed.data;

  const authority = await resolveTenantExecutionContext({ request, requestedTenantId: tenantId });
  authorize({
    actor: authority.authorization,
    permissionCode: 'tenant.manage',
    requestedScope: { tenantId, scopeType: 'TENANT' },
  });
  const isOwner = authority.authorization.roleAssignments.some(
    (assignment) => assignment.roleCode === 'OWNER' && assignment.scopeType === 'TENANT',
  );
  if (!isOwner) throw new AppError('FORBIDDEN', 'Only the owner can change the plan.');

  const outcome = await withTenantTransaction(authority.transaction, async (transaction) => {
    const overview = await readPlanOverview(transaction, tenantId);
    if (!overview) throw new AppError('FORBIDDEN', 'Your plan could not be read. Contact us.');
    if (overview.plan === 'UNLIMITED') {
      throw new AppError('FORBIDDEN', 'Your plan is arranged with us. Contact us to change it.');
    }
    if (overview.plan === plan) return { changed: false, from: overview.plan, to: plan };
    const problems = planFitProblems(plan, overview.usage);
    if (problems.length > 0) {
      throw new AppError(
        'CONFLICT',
        `${PLANS[plan].label} is too small for you right now. ${problems.join(' ')}`,
      );
    }

    let result: { changed: boolean; from: string; to: string } | undefined;
    try {
      const rows = await transaction.execute<{ result: typeof result }>(
        sql`select app.change_own_organisation_plan(${plan}) as result`,
      );
      result = rows[0]?.result;
    } catch (error) {
      const state = sqlState(error);
      if (state === 'P0001')
        throw new AppError('CONFLICT', 'Your usage changed just now. Reload and try again.');
      if (state === '42501') throw new AppError('FORBIDDEN', 'Only the owner can change the plan.');
      throw error;
    }
    if (!result || !isPlanKey(result.from) || !isPlanKey(result.to)) {
      throw new AppError('INTERNAL_ERROR', 'The plan could not be changed. Try again.');
    }
    if (result.changed) {
      await appendSecurityEvent(
        {
          eventId: randomUUID(),
          tenantId,
          membershipId: authority.membership.membershipId,
          actorId: authority.actor.identityId,
          actorType: 'HUMAN',
          actionCode: 'TENANT.PLAN_CHANGED',
          subjectType: 'app.tenants',
          subjectId: tenantId,
          requestId: authority.transaction.requestId ?? randomUUID(),
          occurredAt: new Date().toISOString(),
          after: { from: result.from, to: result.to },
        },
        getAuditSigningKey(),
        transaction,
      );
    }
    return { changed: result.changed, from: result.from, to: result.to };
  });

  if (outcome.changed) {
    try {
      const names = await withTenantTransaction(authority.transaction, (transaction) =>
        transaction.execute<{ name: string }>(
          sql`select name from app.tenants where id = ${tenantId}`,
        ),
      );
      await deps.notify?.({
        organisationName: names[0]?.name ?? 'An organisation',
        from: outcome.from,
        to: outcome.to,
      });
    } catch {
      createLogger({ component: 'plans.change' }).warn('plans.change_notify_failed', {});
    }
  }
  return outcome;
}
