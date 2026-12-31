import 'server-only';

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

import { getAuditSigningKey, getServerEnv } from '../../platform/config/env';
import { getDatabase } from '../../platform/db';
import { withTenantTransaction } from '../../platform/db/transaction';
import { AppError } from '../../platform/errors';
import { createResendEmailSender, type EmailSender } from '../../platform/email';
import { createLogger } from '../../platform/logging';
import { sqlState } from '../../platform/observability';
import { appendSecurityEvent } from '../audit/contracts';
import { authorize } from '../../platform/security/permissions';
import { assertStepUp, ROLE_CODES, type RoleCode } from '../../platform/security';
import { requireAuthenticatedActor } from '../identity';
import { assertWithinPlan } from '../plans/enforce';
import { resolveTenantExecutionContext, type TenantExecutionContext } from '../tenancy/server';
import {
  CLERK_DEACTIVATE_STAFF_ACTION,
  CLERK_PRIVILEGED_ACTION,
} from '../../platform/auth/clerk-step-up';
import {
  createClerkCredentialIdentity,
  deleteClerkCredentialIdentity,
  revokeClerkUserSessions,
} from '../../platform/auth/provider';

import {
  assertInvitationToken,
  createInvitationToken,
  createActivationCode,
  createStaffNumber,
  hashInvitationToken,
  invitationExpiry,
  normalizeEmail,
  normalizeStaffNumber,
  normalizeActivationCode,
  parseRole,
  validateInvitationScope,
} from './domain';
import type { StaffInvitationScope } from './contracts';
import type { Locale } from '../../platform/i18n/locale';
import { requestLocale } from '../../platform/i18n/server';
import { buildInvitationEmail } from './invitation-email';
import {
  clerkUsernameForEmailInvitee,
  clerkUsernameForStaffNumber,
} from '../../platform/auth/staff-username';

type StaffTransaction = Parameters<Parameters<ReturnType<typeof getDatabase>['transaction']>[0]>[0];

const createSchema = z.object({
  commandType: z.literal('CreateStaffInvitation'),
  tenantId: z.string().uuid(),
  invitedName: z.string().trim().min(1).max(160),
  invitedEmail: z.string().trim().email().max(320).optional(),
  staffNumber: z.string().trim().max(32).optional(),
  deliveryMethod: z.enum(['EMAIL', 'MANUAL']).default('EMAIL'),
  assignedRole: z.enum(ROLE_CODES),
  scopeType: z.enum(['TENANT', 'LEGAL_ENTITY', 'STATION']),
  legalEntityId: z.string().uuid().optional(),
  stationIds: z.array(z.string().uuid()).max(100).default([]),
});

const resendSchema = z.object({
  commandType: z.literal('ResendStaffInvitation'),
  tenantId: z.string().uuid(),
  invitationId: z.string().uuid(),
});

const revokeSchema = z.object({
  commandType: z.literal('RevokeStaffInvitation'),
  tenantId: z.string().uuid(),
  invitationId: z.string().uuid(),
});

const deactivateSchema = z.object({
  commandType: z.literal('DeactivateStaffMember'),
  tenantId: z.string().uuid(),
  membershipId: z.string().uuid(),
});

const removeSchema = z.object({
  commandType: z.literal('RemoveStaffMember'),
  tenantId: z.string().uuid(),
  membershipId: z.string().uuid(),
});

const updateAssignmentSchema = z.object({
  commandType: z.literal('UpdateStaffAssignment'),
  tenantId: z.string().uuid(),
  membershipId: z.string().uuid(),
  assignedRole: z.enum(ROLE_CODES),
  scopeType: z.enum(['TENANT', 'LEGAL_ENTITY', 'STATION']),
  legalEntityId: z.string().uuid().optional(),
  stationIds: z.array(z.string().uuid()).max(100).default([]),
});

const acceptanceSchema = z.object({ token: z.string().min(1).max(256) });
const manualActivationSchema = z.object({
  staffNumber: z.string().min(3).max(32),
  activationCode: z.string().min(1).max(128),
  password: z.string().min(8).max(256),
});
const manualConversionSchema = z.object({
  commandType: z.literal('GenerateManualStaffActivation'),
  tenantId: z.string().uuid(),
  invitationId: z.string().uuid(),
});

export type StaffCommandDependencies = Readonly<{
  emailSender?: EmailSender;
  resolveAuthority?: typeof resolveTenantExecutionContext;
  createClerkIdentity?: typeof createClerkCredentialIdentity;
  deleteClerkIdentity?: typeof deleteClerkCredentialIdentity;
  revokeClerkSessions?: typeof revokeClerkUserSessions;
}>;

/** A Postgres error field (such as constraint_name) from the error or the cause Drizzle wrapped it in. */
function databaseErrorField(error: unknown, field: string): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    const value = (current as unknown as Record<string, unknown>)[field];
    if (typeof value === 'string') return value;
    current = current.cause;
  }
  return undefined;
}

/** Bounded error code and message with quoted values removed, so a log never carries names, emails or tokens. */
function safeErrorSummary(error: unknown): { errorCode?: string; errorMessage?: string } {
  let current: unknown = error;
  const summary: { errorCode?: string; errorMessage?: string } = {};
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (!summary.errorCode && typeof code === 'string' && /^[\w.-]{1,40}$/.test(code))
      summary.errorCode = code;
    if (!summary.errorMessage && current.message)
      summary.errorMessage = current.message.replace(/"[^"]*"|'[^']*'|\S+@\S+/g, '…').slice(0, 200);
    current = current.cause;
  }
  return summary;
}

function transactionError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const state = sqlState(error);
  if (state === '23505')
    return new AppError('CONFLICT', 'That staff number or invitation is already in use');
  if (state === 'P0001') return new AppError('FORBIDDEN', 'This invitation is no longer available');
  // Say which database rule refused, never its values, so an unexpected failure can be diagnosed.
  createLogger({ component: 'staff.transaction' }).error('staff.transaction_failed', {
    sqlState: state,
    constraint: databaseErrorField(error, 'constraint_name'),
    routine: databaseErrorField(error, 'routine'),
    errorType: error instanceof Error ? error.constructor.name : typeof error,
    ...safeErrorSummary(error),
  });
  return new AppError('INTERNAL_ERROR', 'The staff operation could not be completed');
}

function hasTenantRole(authority: TenantExecutionContext, role: 'OWNER' | 'ADMINISTRATOR') {
  return authority.authorization.roleAssignments.some(
    (assignment) => assignment.roleCode === role && assignment.scopeType === 'TENANT',
  );
}

function authorizeInvitation(
  authority: TenantExecutionContext,
  role: RoleCode,
  scope: StaffInvitationScope,
) {
  const tenantScope = { tenantId: authority.membership.tenantId, scopeType: 'TENANT' as const };
  if ((role === 'OWNER' || role === 'ADMINISTRATOR') && !hasTenantRole(authority, 'OWNER')) {
    throw new AppError('FORBIDDEN', 'Only an owner can invite privileged staff');
  }
  if (
    role !== 'OWNER' &&
    role !== 'ADMINISTRATOR' &&
    !hasTenantRole(authority, 'OWNER') &&
    !hasTenantRole(authority, 'ADMINISTRATOR')
  ) {
    throw new AppError('FORBIDDEN', 'Only an owner or administrator can invite staff');
  }
  if (scope.scopeType === 'TENANT') {
    authorize({
      actor: authority.authorization,
      permissionCode: 'membership.invite',
      requestedScope: tenantScope,
    });
    return;
  }
  if (scope.scopeType === 'LEGAL_ENTITY') {
    authorize({
      actor: authority.authorization,
      permissionCode: 'membership.invite',
      requestedScope: {
        tenantId: tenantScope.tenantId,
        scopeType: 'LEGAL_ENTITY',
        legalEntityId: scope.legalEntityId!,
      },
    });
    return;
  }
  for (const stationId of scope.stationIds) {
    authorize({
      actor: authority.authorization,
      permissionCode: 'membership.invite',
      requestedScope: {
        tenantId: tenantScope.tenantId,
        scopeType: 'STATION',
        legalEntityId: scope.legalEntityId!,
        stationId,
      },
    });
  }
}

async function sendInvitationEmail(input: {
  token: string;
  email: string;
  name: string;
  organisationName: string;
  emailSender?: EmailSender;
  locale: Locale;
}): Promise<'sent' | 'failed'> {
  try {
    const sender = input.emailSender ?? createResendEmailSender();
    const appUrl = getServerEnv().APP_URL.replace(/\/$/, '');
    const url = `${appUrl}/invite/${input.token}`;
    await sender.send({
      to: input.email,
      ...buildInvitationEmail({
        name: input.name,
        organisationName: input.organisationName,
        url,
        logoUrl: `${appUrl}/email-logo.png`,
        locale: input.locale,
      }),
    });
    return 'sent';
  } catch {
    return 'failed';
  }
}

async function resolveStaffAuthority(
  request: Request,
  tenantId: string,
  deps: StaffCommandDependencies,
) {
  return (deps.resolveAuthority ?? resolveTenantExecutionContext)({
    request,
    requestedTenantId: tenantId,
  });
}

export async function createStaffInvitationFromRequest(
  request: Request,
  body: unknown,
  deps: StaffCommandDependencies = {},
) {
  const input = createSchema.parse(body);
  const role = parseRole(input.assignedRole);
  const scope = validateInvitationScope(role, {
    scopeType: input.scopeType,
    legalEntityId: input.legalEntityId,
    stationIds: input.stationIds,
  });
  const authority = await resolveStaffAuthority(request, input.tenantId, deps);
  authorizeInvitation(authority, role, scope);

  const email = input.invitedEmail ? normalizeEmail(input.invitedEmail) : null;
  if (input.deliveryMethod === 'EMAIL' && !email) {
    throw new AppError('VALIDATION_FAILED', 'Email delivery requires an email address');
  }
  const token = input.deliveryMethod === 'EMAIL' ? createInvitationToken() : createActivationCode();
  const tokenHash = 'codeHash' in token ? token.codeHash : token.tokenHash;
  const rawToken = 'code' in token ? token.code : token.token;
  const staffNumber =
    input.deliveryMethod === 'MANUAL'
      ? input.staffNumber
        ? normalizeStaffNumber(input.staffNumber)
        : createStaffNumber()
      : undefined;
  const expiresAt = invitationExpiry();
  let result: {
    invitationId: string;
    organisationName: string;
    staffNumber?: string;
    activationCode?: string;
  };

  try {
    result = await withTenantTransaction(authority.transaction, async (transaction) => {
      await transaction.execute(
        sql`select id from app.tenants where id = ${input.tenantId} for update`,
      );
      const existingMembership = email
        ? await transaction.execute<{ id: string; status: string }>(sql`
        select membership.id, membership.status
        from app.memberships membership
        join app.users identity on identity.id = membership.identity_id
        where membership.tenant_id = ${input.tenantId}
          and lower(btrim(identity.email)) = ${email}
        for update of membership
      `)
        : [];
      if (existingMembership[0]) {
        throw new AppError(
          'CONFLICT',
          'That email already has a staff record in this organisation',
        );
      }

      const pending = email
        ? await transaction.execute<{ id: string; expires_at: Date }>(sql`
        select id, expires_at
        from app.staff_invitations
        where tenant_id = ${input.tenantId}
          and invited_email = ${email}
          and status = 'PENDING'
        for update
      `)
        : [];
      if (pending[0]) {
        if (new Date(pending[0].expires_at).getTime() > Date.now()) {
          throw new AppError('CONFLICT', 'That email already has a pending invitation');
        }
        await transaction.execute(sql`
          update app.staff_invitations
          set status = 'EXPIRED', updated_at = clock_timestamp()
          where id = ${pending[0].id}
        `);
      }

      if (scope.scopeType === 'STATION') {
        const stations = await transaction.execute<{ station_id: string }>(sql`
          select id as station_id
          from app.stations
          where tenant_id = ${input.tenantId}
            and legal_entity_id = ${scope.legalEntityId!}
            and id in (${sql.join(
              scope.stationIds.map((id) => sql`${id}::uuid`),
              sql`, `,
            )})
            and status in ('ACTIVE', 'ONBOARDING')
          order by id
        `);
        if (stations.length !== scope.stationIds.length) {
          throw new AppError('FORBIDDEN', 'One or more selected stations are not available');
        }
      } else if (scope.scopeType === 'LEGAL_ENTITY') {
        const legalEntity = await transaction.execute(sql`
          select id from app.legal_entities
          where tenant_id = ${input.tenantId} and id = ${scope.legalEntityId!} and status = 'ACTIVE'
        `);
        if (!legalEntity[0])
          throw new AppError('FORBIDDEN', 'The selected legal entity is not available');
      }

      // After duplicates and expiry are settled, so a replaced invitation is not counted twice.
      await assertWithinPlan(transaction, input.tenantId, 'staff');
      const rows = await transaction.execute<{ id: string; name: string }>(sql`
        insert into app.staff_invitations (
          tenant_id, invited_email, invited_name, assigned_role, scope_type,
          legal_entity_id, token_hash, status, expires_at, delivery_method,
          created_by_user_id, created_by_membership_id
        )
        select ${input.tenantId}, ${email}, ${input.invitedName.trim()}, ${role}, ${scope.scopeType},
               ${scope.legalEntityId ?? null}, ${tokenHash}, 'PENDING', ${expiresAt.toISOString()}, 'EMAIL',
               ${authority.actor.identityId}, ${authority.membership.membershipId}
        returning id, (select name from app.tenants where id = ${input.tenantId})
      `);
      const invitation = rows[0];
      if (!invitation) throw new AppError('INTERNAL_ERROR', 'The invitation was not created');

      if (input.deliveryMethod === 'MANUAL' && staffNumber) {
        const registryRows = await transaction.execute<{ registry_id: string }>(sql`
          select app.reserve_staff_number(${invitation.id}, ${staffNumber}) as registry_id
        `);
        const registry = registryRows[0];
        if (!registry) throw new AppError('INTERNAL_ERROR', 'The Staff Number was not reserved');
        await transaction.execute(sql`
          update app.staff_invitations
          set delivery_method = 'MANUAL', staff_number_registry_id = ${registry.registry_id},
              updated_at = clock_timestamp()
          where id = ${invitation.id}
        `);
      }

      if (scope.scopeType === 'STATION') {
        await transaction.execute(sql`
          insert into app.staff_invitation_stations (
            tenant_id, invitation_id, legal_entity_id, station_id
          )
          select ${input.tenantId}, ${invitation.id}, ${scope.legalEntityId}, selected.station_id
          from unnest(
            ARRAY[${sql.join(
              scope.stationIds.map((stationId) => sql`${stationId}::uuid`),
              sql`, `,
            )}]::uuid[]
          ) as selected(station_id)
        `);
      }

      await appendSecurityEvent(
        {
          eventId: randomUUID(),
          tenantId: input.tenantId,
          membershipId: authority.membership.membershipId,
          actorId: authority.actor.identityId,
          actorType: 'HUMAN',
          actionCode: 'STAFF.INVITATION_CREATED',
          subjectType: 'StaffInvitation',
          subjectId: invitation.id,
          requestId: authority.transaction.requestId!,
          occurredAt: new Date().toISOString(),
          after: {
            role,
            scopeType: scope.scopeType,
            legalEntityId: scope.legalEntityId,
            stationCount: scope.stationIds.length,
          },
        },
        getAuditSigningKey(),
        transaction,
      );
      return {
        invitationId: invitation.id,
        organisationName: String(invitation.name),
        ...(staffNumber ? { staffNumber, activationCode: rawToken } : {}),
      };
    });
  } catch (error) {
    throw transactionError(error);
  }

  if (input.deliveryMethod === 'MANUAL') {
    return {
      invitationId: result.invitationId,
      deliveryMethod: 'MANUAL' as const,
      staffNumber: result.staffNumber!,
      activationCode: result.activationCode!,
      expiresAt: expiresAt.toISOString(),
    };
  }
  const delivery = await sendInvitationEmail({
    token: rawToken,
    email: email!,
    name: input.invitedName.trim(),
    organisationName: result.organisationName,
    emailSender: deps.emailSender,
    locale: requestLocale(request),
  });
  return { invitationId: result.invitationId, deliveryMethod: 'EMAIL' as const, delivery };
}

export async function generateManualStaffActivationFromRequest(
  request: Request,
  body: unknown,
  deps: StaffCommandDependencies = {},
) {
  const input = manualConversionSchema.parse(body);
  const authority = await resolveStaffAuthority(request, input.tenantId, deps);
  authorize({
    actor: authority.authorization,
    permissionCode: 'membership.manage',
    requestedScope: { tenantId: input.tenantId, scopeType: 'TENANT' },
  });
  const activation = createActivationCode();
  const expiresAt = invitationExpiry();
  const staffNumber = createStaffNumber();
  try {
    const result = await withTenantTransaction(authority.transaction, async (transaction) => {
      const rows = await transaction.execute<{
        id: string;
        status: string;
        delivery_method: string;
        staff_number_registry_id: string | null;
        staff_number: string | null;
      }>(sql`
        select invitation.id, invitation.status, invitation.delivery_method,
               invitation.staff_number_registry_id,
               (select staff_number from app.resolve_staff_number_for_invitation(invitation.id) limit 1)
                 as staff_number
        from app.staff_invitations invitation
        where invitation.tenant_id = ${input.tenantId}
          and invitation.id = ${input.invitationId}
        for update
      `);
      const invitation = rows[0];
      if (!invitation || invitation.status !== 'PENDING') {
        throw new AppError('CONFLICT', 'That invitation is no longer available');
      }
      let registryId = invitation.staff_number_registry_id;
      let resolvedStaffNumber = invitation.staff_number;
      if (!registryId) {
        const registryRows = await transaction.execute<{ id: string }>(sql`
          select app.reserve_staff_number(${input.invitationId}, ${staffNumber}) as id
        `);
        registryId = registryRows[0]?.id ?? null;
        resolvedStaffNumber = staffNumber;
      }
      if (!registryId || !resolvedStaffNumber) {
        throw new AppError('INTERNAL_ERROR', 'The Staff Number reservation is unavailable');
      }
      await transaction.execute(sql`
        update app.staff_invitations
        set delivery_method = 'MANUAL',
            staff_number_registry_id = ${registryId}, token_hash = ${activation.codeHash},
            expires_at = ${expiresAt.toISOString()}, updated_at = clock_timestamp()
        where id = ${input.invitationId}
      `);
      await appendSecurityEvent(
        {
          eventId: randomUUID(),
          tenantId: input.tenantId,
          membershipId: authority.membership.membershipId,
          actorId: authority.actor.identityId,
          actorType: 'HUMAN',
          actionCode: 'STAFF.INVITATION_MANUAL_ACTIVATION_GENERATED',
          subjectType: 'StaffInvitation',
          subjectId: input.invitationId,
          requestId: authority.transaction.requestId!,
          occurredAt: new Date().toISOString(),
          after: { deliveryMethod: 'MANUAL', staffNumber: resolvedStaffNumber },
        },
        getAuditSigningKey(),
        transaction,
      );
      return {
        invitationId: input.invitationId,
        deliveryMethod: 'MANUAL' as const,
        staffNumber: resolvedStaffNumber,
        activationCode: activation.code,
        expiresAt: expiresAt.toISOString(),
      };
    });
    return result;
  } catch (error) {
    throw transactionError(error);
  }
}

async function updateInvitationToken(
  request: Request,
  body: unknown,
  deps: StaffCommandDependencies,
  actionCode: 'STAFF.INVITATION_RESENT' | 'STAFF.INVITATION_REVOKED',
) {
  const input =
    actionCode === 'STAFF.INVITATION_RESENT' ? resendSchema.parse(body) : revokeSchema.parse(body);
  const authority = await resolveStaffAuthority(request, input.tenantId, deps);
  authorize({
    actor: authority.authorization,
    permissionCode:
      actionCode === 'STAFF.INVITATION_RESENT' ? 'membership.invite' : 'membership.manage',
    requestedScope: { tenantId: input.tenantId, scopeType: 'TENANT' },
  });
  const nextToken = actionCode === 'STAFF.INVITATION_RESENT' ? createInvitationToken() : undefined;
  const expiresAt = nextToken ? invitationExpiry() : undefined;
  let emailDetails: { email: string; name: string; organisationName: string } | undefined;

  try {
    await withTenantTransaction(authority.transaction, async (transaction) => {
      const rows = await transaction.execute<{
        id: string;
        invited_email: string;
        invited_name: string;
        status: string;
        delivery_method: 'EMAIL' | 'MANUAL';
        tenant_name: string;
      }>(sql`
        select invitation.id, invitation.invited_email, invitation.invited_name,
               invitation.status, invitation.delivery_method, tenant.name as tenant_name
        from app.staff_invitations invitation
        join app.tenants tenant on tenant.id = invitation.tenant_id
        where invitation.tenant_id = ${input.tenantId}
          and invitation.id = ${input.invitationId}
        for update
      `);
      const invitation = rows[0];
      if (!invitation || !['PENDING', 'EXPIRED'].includes(invitation.status)) {
        throw new AppError('CONFLICT', 'That invitation is no longer available');
      }
      if (nextToken && (invitation.delivery_method === 'MANUAL' || !invitation.invited_email)) {
        throw new AppError(
          'CONFLICT',
          'Manual invitations must be regenerated from the Staff page',
        );
      }
      if (nextToken) {
        await transaction.execute(sql`
          update app.staff_invitations
          set token_hash = ${nextToken.tokenHash}, status = 'PENDING',
              expires_at = ${expiresAt!.toISOString()}, updated_at = clock_timestamp()
          where id = ${input.invitationId}
        `);
        emailDetails = {
          email: invitation.invited_email,
          name: invitation.invited_name,
          organisationName: invitation.tenant_name,
        };
      } else {
        await transaction.execute(sql`
          update app.staff_invitations
          set status = 'REVOKED', revoked_at = clock_timestamp(),
              revoked_by_user_id = ${authority.actor.identityId}, updated_at = clock_timestamp()
          where id = ${input.invitationId}
        `);
      }
      await appendSecurityEvent(
        {
          eventId: randomUUID(),
          tenantId: input.tenantId,
          membershipId: authority.membership.membershipId,
          actorId: authority.actor.identityId,
          actorType: 'HUMAN',
          actionCode,
          subjectType: 'StaffInvitation',
          subjectId: input.invitationId,
          requestId: authority.transaction.requestId!,
          occurredAt: new Date().toISOString(),
        },
        getAuditSigningKey(),
        transaction,
      );
    });
  } catch (error) {
    throw transactionError(error);
  }

  if (nextToken && emailDetails) {
    const delivery = await sendInvitationEmail({
      ...emailDetails,
      token: nextToken.token,
      emailSender: deps.emailSender,
      locale: requestLocale(request),
    });
    return { invitationId: input.invitationId, delivery };
  }
  return { invitationId: input.invitationId, revoked: true };
}

export const resendStaffInvitationFromRequest = (
  request: Request,
  body: unknown,
  deps: StaffCommandDependencies = {},
) => updateInvitationToken(request, body, deps, 'STAFF.INVITATION_RESENT');

export const revokeStaffInvitationFromRequest = (
  request: Request,
  body: unknown,
  deps: StaffCommandDependencies = {},
) => updateInvitationToken(request, body, deps, 'STAFF.INVITATION_REVOKED');

export async function deactivateStaffMemberFromRequest(
  request: Request,
  body: unknown,
  deps: StaffCommandDependencies = {},
) {
  const input = deactivateSchema.parse(body);
  const authority = await resolveStaffAuthority(request, input.tenantId, deps);
  assertStepUp(
    authority.actor.session,
    1,
    new Date(),
    input.tenantId,
    CLERK_DEACTIVATE_STAFF_ACTION,
  );
  authorize({
    actor: authority.authorization,
    permissionCode: 'membership.disable',
    requestedScope: { tenantId: input.tenantId, scopeType: 'TENANT' },
  });
  if (input.membershipId === authority.membership.membershipId) {
    throw new AppError('FORBIDDEN', 'You cannot deactivate your own membership');
  }

  const revokeClerkSessions = deps.revokeClerkSessions ?? revokeClerkUserSessions;

  try {
    const result = await withTenantTransaction(authority.transaction, async (transaction) => {
      await transaction.execute(
        sql`select id from app.tenants where id = ${input.tenantId} for update`,
      );
      const targetRows = await transaction.execute<{ identity_id: string; status: string }>(sql`
        select identity_id, status from app.memberships
        where tenant_id = ${input.tenantId} and id = ${input.membershipId}
        for update
      `);
      const target = targetRows[0];
      if (!target) throw new AppError('NOT_FOUND', 'Staff member not found');
      const retryingClerkRevocation = target.status === 'DISABLED';
      if (target.status !== 'ACTIVE' && !retryingClerkRevocation)
        throw new AppError('CONFLICT', 'Staff member is already inactive');

      const providerRows = await transaction.execute<{ provider_user_id: string }>(sql`
        select provider_user_id
        from app.resolve_provider_identity_for_membership(
          'CLERK', ${input.tenantId}, ${input.membershipId}
        )
        limit 1
      `);

      if (retryingClerkRevocation) {
        return {
          membershipId: input.membershipId,
          providerUserId: providerRows[0]?.provider_user_id,
          retry: true,
        };
      }

      const ownerRows = await transaction.execute<{ count: string }>(sql`
        select count(*)::text as count
        from app.memberships membership
        join app.membership_role_assignments assignment
          on assignment.tenant_id = membership.tenant_id
         and assignment.membership_id = membership.id
        where membership.tenant_id = ${input.tenantId}
          and membership.status = 'ACTIVE'
          and assignment.role_code = 'OWNER'
          and assignment.scope_type = 'TENANT'
          and (assignment.expires_at is null or assignment.expires_at > now())
      `);
      const targetOwner = await transaction.execute(sql`
        select 1 from app.membership_role_assignments
        where tenant_id = ${input.tenantId}
          and membership_id = ${input.membershipId}
          and role_code = 'OWNER'
          and scope_type = 'TENANT'
          and (expires_at is null or expires_at > now())
        limit 1
      `);
      if (targetOwner[0] && Number(ownerRows[0]?.count ?? 0) <= 1) {
        throw new AppError('INVARIANT_VIOLATION', 'The last active owner cannot be deactivated');
      }

      await transaction.execute(sql`
        update app.memberships
        set status = 'DISABLED', disabled_at = clock_timestamp(), updated_at = clock_timestamp()
        where tenant_id = ${input.tenantId} and id = ${input.membershipId}
      `);
      await transaction.execute(sql`
        update app.staff_invitations invitation
        set status = 'REVOKED', revoked_at = clock_timestamp(),
            revoked_by_user_id = ${authority.actor.identityId}, updated_at = clock_timestamp()
        from app.users identity
        where invitation.tenant_id = ${input.tenantId}
          and invitation.status = 'PENDING'
          and identity.id = ${target.identity_id}
          and invitation.invited_email = lower(btrim(identity.email))
      `);
      await appendSecurityEvent(
        {
          eventId: randomUUID(),
          tenantId: input.tenantId,
          membershipId: authority.membership.membershipId,
          actorId: authority.actor.identityId,
          actorType: 'HUMAN',
          actionCode: 'STAFF.MEMBERSHIP_DEACTIVATED',
          subjectType: 'Membership',
          subjectId: input.membershipId,
          requestId: authority.transaction.requestId!,
          occurredAt: new Date().toISOString(),
        },
        getAuditSigningKey(),
        transaction,
      );
      return {
        membershipId: input.membershipId,
        identityId: target.identity_id,
        providerUserId: providerRows[0]?.provider_user_id,
        retry: false,
      };
    });

    if (!result.providerUserId) {
      return {
        membershipId: result.membershipId,
        sessionsRevoked: false,
        revocationStatus: 'MAPPING_MISSING' as const,
      };
    }

    try {
      const revocation = await revokeClerkSessions(result.providerUserId);
      if (!revocation.complete) {
        return {
          membershipId: result.membershipId,
          sessionsRevoked: false,
          revocationStatus: 'PARTIAL' as const,
          activeSessionsFound: revocation.activeSessionsFound,
          sessionsRevokedCount: revocation.sessionsRevoked,
        };
      }
      return {
        membershipId: result.membershipId,
        sessionsRevoked: true,
        revocationStatus:
          revocation.activeSessionsFound === 0
            ? ('NO_ACTIVE_SESSIONS' as const)
            : ('REVOKED' as const),
        activeSessionsFound: revocation.activeSessionsFound,
        sessionsRevokedCount: revocation.sessionsRevoked,
      };
    } catch {
      return {
        membershipId: result.membershipId,
        sessionsRevoked: false,
        revocationStatus: 'PROVIDER_ERROR' as const,
      };
    }
  } catch (error) {
    throw transactionError(error);
  }
}

/**
 * Take a deactivated staff member off the Staff list. Someone with no records is erased; someone
 * who appears in shifts, cash or approvals is hidden instead so their history stays intact
 * (migration 0102). Active staff must be deactivated first.
 */
export async function removeStaffMemberFromRequest(
  request: Request,
  body: unknown,
  deps: StaffCommandDependencies = {},
) {
  const input = removeSchema.parse(body);
  const authority = await resolveStaffAuthority(request, input.tenantId, deps);
  authorize({
    actor: authority.authorization,
    permissionCode: 'membership.disable',
    requestedScope: { tenantId: input.tenantId, scopeType: 'TENANT' },
  });
  if (input.membershipId === authority.membership.membershipId) {
    throw new AppError('FORBIDDEN', 'You cannot remove your own membership');
  }

  try {
    return await withTenantTransaction(authority.transaction, async (transaction) => {
      await transaction.execute(
        sql`select id from app.tenants where id = ${input.tenantId} for update`,
      );
      const rows = await transaction.execute<{ outcome: 'DELETED' | 'HIDDEN' | null }>(sql`
        select app.remove_staff_membership(${input.tenantId}::uuid, ${input.membershipId}::uuid)
          as outcome
      `);
      const outcome = rows[0]?.outcome;
      if (!outcome) {
        throw new AppError(
          'CONFLICT',
          'Only deactivated staff can be removed, and only by an owner or administrator',
        );
      }
      await appendSecurityEvent(
        {
          eventId: randomUUID(),
          tenantId: input.tenantId,
          membershipId: authority.membership.membershipId,
          actorId: authority.actor.identityId,
          actorType: 'HUMAN',
          actionCode: 'STAFF.MEMBERSHIP_REMOVED',
          subjectType: 'Membership',
          subjectId: input.membershipId,
          requestId: authority.transaction.requestId!,
          occurredAt: new Date().toISOString(),
        },
        getAuditSigningKey(),
        transaction,
      );
      return { membershipId: input.membershipId, outcome };
    });
  } catch (error) {
    throw transactionError(error);
  }
}

/**
 * Change an active staff member's role and where it applies. The old assignments are replaced
 * as one unit, so a person never ends up with half of the old access and half of the new.
 */
export async function updateStaffAssignmentFromRequest(
  request: Request,
  body: unknown,
  deps: StaffCommandDependencies = {},
) {
  const input = updateAssignmentSchema.parse(body);
  const role = parseRole(input.assignedRole);
  const scope = validateInvitationScope(role, {
    scopeType: input.scopeType,
    legalEntityId: input.legalEntityId,
    stationIds: input.stationIds,
  });
  const authority = await resolveStaffAuthority(request, input.tenantId, deps);
  assertStepUp(authority.actor.session, 1, new Date(), input.tenantId, CLERK_PRIVILEGED_ACTION);
  authorizeInvitation(authority, role, scope);
  if (input.membershipId === authority.membership.membershipId) {
    throw new AppError('FORBIDDEN', 'You cannot change your own access');
  }

  try {
    return await withTenantTransaction(authority.transaction, async (transaction) => {
      await transaction.execute(
        sql`select id from app.tenants where id = ${input.tenantId} for update`,
      );
      const targetRows = await transaction.execute<{ status: string }>(sql`
        select status from app.memberships
        where tenant_id = ${input.tenantId} and id = ${input.membershipId}
        for update
      `);
      const target = targetRows[0];
      if (!target) throw new AppError('NOT_FOUND', 'Staff member not found');
      if (target.status !== 'ACTIVE') {
        throw new AppError('CONFLICT', 'Only an active staff member can be changed');
      }

      const current = await transaction.execute<{
        role_code: string;
        scope_type: string;
        legal_entity_id: string | null;
        station_id: string | null;
      }>(sql`
        select role_code, scope_type, legal_entity_id, station_id
        from app.membership_role_assignments
        where tenant_id = ${input.tenantId} and membership_id = ${input.membershipId}
          and (expires_at is null or expires_at > now())
        order by role_code, scope_type, station_id
      `);
      const targetIsPrivileged = current.some(
        (row) =>
          row.scope_type === 'TENANT' &&
          (row.role_code === 'OWNER' || row.role_code === 'ADMINISTRATOR'),
      );
      if (targetIsPrivileged && !hasTenantRole(authority, 'OWNER')) {
        throw new AppError('FORBIDDEN', 'Only an owner can change an owner or administrator');
      }
      const targetIsOwner = current.some(
        (row) => row.scope_type === 'TENANT' && row.role_code === 'OWNER',
      );
      if (targetIsOwner && role !== 'OWNER') {
        const owners = await transaction.execute<{ count: string }>(sql`
          select count(distinct membership.id)::text as count
          from app.memberships membership
          join app.membership_role_assignments assignment
            on assignment.tenant_id = membership.tenant_id
           and assignment.membership_id = membership.id
          where membership.tenant_id = ${input.tenantId}
            and membership.status = 'ACTIVE'
            and assignment.role_code = 'OWNER' and assignment.scope_type = 'TENANT'
            and (assignment.expires_at is null or assignment.expires_at > now())
        `);
        if (Number(owners[0]?.count ?? 0) <= 1) {
          throw new AppError('INVARIANT_VIOLATION', 'The last active owner cannot be changed');
        }
      }

      if (scope.scopeType === 'STATION') {
        const stations = await transaction.execute<{ station_id: string }>(sql`
          select id as station_id from app.stations
          where tenant_id = ${input.tenantId}
            and legal_entity_id = ${scope.legalEntityId!}
            and id in (${sql.join(
              scope.stationIds.map((id) => sql`${id}::uuid`),
              sql`, `,
            )})
            and status in ('ACTIVE', 'ONBOARDING')
        `);
        if (stations.length !== scope.stationIds.length) {
          throw new AppError('FORBIDDEN', 'One or more selected stations are not available');
        }
      } else if (scope.scopeType === 'LEGAL_ENTITY') {
        const entity = await transaction.execute(sql`
          select id from app.legal_entities
          where tenant_id = ${input.tenantId} and id = ${scope.legalEntityId!} and status = 'ACTIVE'
        `);
        if (!entity[0])
          throw new AppError('FORBIDDEN', 'The selected legal entity is not available');
      }

      // The application role cannot delete role assignments directly; this removes the member's
      // old ones for an owner or administrator of the organisation (migration 0101).
      const cleared = await transaction.execute<{ removed: number }>(sql`
        select app.clear_membership_assignments(${input.tenantId}::uuid, ${input.membershipId}::uuid) as removed
      `);
      // Never add new assignments on top of old ones if the removal was declined or short. The
      // function declines unless the caller holds a tenant-wide owner or administrator role, and
      // it also reports zero for a member with nothing to remove, so that is checked here too.
      if (
        !(hasTenantRole(authority, 'OWNER') || hasTenantRole(authority, 'ADMINISTRATOR')) ||
        Number(cleared[0]?.removed ?? 0) < current.length
      ) {
        throw new AppError('FORBIDDEN', 'You cannot change this staff member’s access');
      }
      if (scope.scopeType === 'STATION') {
        for (const stationId of scope.stationIds) {
          await transaction.execute(sql`
            insert into app.membership_role_assignments
              (tenant_id, membership_id, role_code, scope_type, legal_entity_id, station_id)
            values (${input.tenantId}, ${input.membershipId}, ${role}, 'STATION',
              ${scope.legalEntityId!}, ${stationId})
          `);
        }
      } else {
        await transaction.execute(sql`
          insert into app.membership_role_assignments
            (tenant_id, membership_id, role_code, scope_type, legal_entity_id, station_id)
          values (${input.tenantId}, ${input.membershipId}, ${role}, ${scope.scopeType},
            ${scope.scopeType === 'LEGAL_ENTITY' ? scope.legalEntityId! : null}, null)
        `);
      }
      await appendSecurityEvent(
        {
          eventId: randomUUID(),
          tenantId: input.tenantId,
          membershipId: authority.membership.membershipId,
          actorId: authority.actor.identityId,
          actorType: 'HUMAN',
          actionCode: 'STAFF.ASSIGNMENT_CHANGED',
          subjectType: 'Membership',
          subjectId: input.membershipId,
          requestId: authority.transaction.requestId!,
          occurredAt: new Date().toISOString(),
          before: current.map((row) => ({
            role: row.role_code,
            scopeType: row.scope_type,
            legalEntityId: row.legal_entity_id,
            stationId: row.station_id,
          })),
          after: { role, ...scope },
        },
        getAuditSigningKey(),
        transaction,
      );
      return { membershipId: input.membershipId, role, scopeType: scope.scopeType };
    });
  } catch (error) {
    throw transactionError(error);
  }
}

export async function acceptStaffInvitationFromRequest(request: Request, body: unknown) {
  const input = acceptanceSchema.parse(body);
  const token = assertInvitationToken(input.token);
  const actor = await requireAuthenticatedActor(request);
  const requestId = randomUUID();
  try {
    return await getDatabase().transaction(async (transaction) => {
      const rows = await transaction.execute<{
        invitation_id: string;
        tenant_id: string;
        membership_id: string;
      }>(sql`
        select * from app.accept_staff_invitation(${hashInvitationToken(token)}, ${actor.identityId}, ${requestId})
      `);
      const result = rows[0];
      if (!result) throw new AppError('FORBIDDEN', 'This invitation is no longer available');
      await appendSecurityEvent(
        {
          eventId: randomUUID(),
          tenantId: result.tenant_id,
          membershipId: result.membership_id,
          actorId: actor.identityId,
          actorType: 'HUMAN',
          actionCode: 'STAFF.INVITATION_ACCEPTED',
          subjectType: 'StaffInvitation',
          subjectId: result.invitation_id,
          requestId,
          occurredAt: new Date().toISOString(),
        },
        getAuditSigningKey(),
        transaction,
      );
      return { accepted: true, tenantId: result.tenant_id };
    });
  } catch (error) {
    throw transactionError(error);
  }
}

/**
 * Clerk refused to create the invited account. Log only its error codes (never values), and tell
 * the person what they can fix: a password Clerk will not accept, or an email that already has an
 * account. Anything else stays a generic dependency error.
 */
function invitationIdentityError(error: unknown): AppError {
  const providerError = error as {
    status?: number;
    errors?: { code?: string; meta?: { paramName?: string } }[];
  };
  const params = (providerError.errors ?? [])
    .map((e) => e.meta?.paramName)
    .filter((n): n is string => typeof n === 'string' && /^[a-z_]+$/.test(n));
  const codes = (providerError.errors ?? [])
    .map((e) => e.code)
    .filter((c): c is string => typeof c === 'string' && /^[a-z_]+$/.test(c));
  createLogger({ component: 'staff.signup' }).error('staff.signup.provider_rejected', {
    providerStatus: providerError.status,
    errorCodes: codes,
    errorParams: params,
  });
  if (params.includes('last_name') || params.includes('first_name'))
    return new AppError(
      'VALIDATION_FAILED',
      'Your invitation has only one name on it. Ask your manager to send a new invitation with your first and last name.',
    );
  if (codes.some((code) => code.startsWith('form_password')))
    return new AppError(
      'VALIDATION_FAILED',
      'That password was not accepted. Choose a longer, less common password that you have not used elsewhere.',
    );
  if (codes.includes('form_identifier_exists'))
    return new AppError(
      'CONFLICT',
      'An account with this email already exists. Go to the sign-in page and sign in with it.',
    );
  return new AppError(
    'DEPENDENCY_UNAVAILABLE',
    'Account setup could not be completed. Try again, or ask your manager for a new invitation.',
  );
}

export async function signUpFromInvitation(body: unknown, deps: StaffCommandDependencies = {}) {
  const input = z
    .object({ token: z.string().min(1).max(256), password: z.string().min(8).max(256) })
    .parse(body);
  const tokenHash = hashInvitationToken(assertInvitationToken(input.token));
  const createIdentity = deps.createClerkIdentity ?? createClerkCredentialIdentity;
  const deleteIdentity = deps.deleteClerkIdentity ?? deleteClerkCredentialIdentity;
  let created: { providerUserId: string } | undefined;
  try {
    return await getDatabase().transaction(async (transaction) => {
      await transaction.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${tokenHash}, 0))`,
      );
      const rows = await transaction.execute<{
        invited_email: string;
        invited_name: string;
        existing_identity: boolean;
      }>(sql`
        select invited_email, invited_name, existing_identity from app.resolve_staff_invitation(${tokenHash})
      `);
      const invitation = rows[0];
      if (!invitation || invitation.existing_identity)
        throw new AppError(
          'FORBIDDEN',
          'Sign in with the invited account or request a new invitation',
        );
      try {
        created = await createIdentity({
          username: clerkUsernameForEmailInvitee(),
          email: invitation.invited_email,
          password: input.password,
          firstName: invitation.invited_name,
        });
      } catch (error) {
        throw invitationIdentityError(error);
      }
      await transaction.execute(
        sql`select app.register_invited_clerk_identity(${tokenHash}, ${randomUUID()}::uuid, ${created.providerUserId})`,
      );
      return { email: invitation.invited_email };
    });
  } catch (error) {
    if (created) {
      try {
        await deleteIdentity(created.providerUserId);
      } catch {
        createLogger({ component: 'staff.signup' }).error('staff.identity_cleanup_failed', {
          providerUserId: created.providerUserId,
        });
      }
    }
    throw transactionError(error);
  }
}

export async function activateManualStaffFromRequest(
  body: unknown,
  deps: StaffCommandDependencies = {},
) {
  const input = manualActivationSchema.parse(body);
  const staffNumber = normalizeStaffNumber(input.staffNumber);
  let normalizedCode: string;
  try {
    normalizedCode = normalizeActivationCode(input.activationCode);
  } catch {
    normalizedCode = 'invalid-activation-code';
  }
  const tokenHash = hashInvitationToken(normalizedCode);
  const internalUserId = randomUUID();
  const createIdentity = deps.createClerkIdentity ?? createClerkCredentialIdentity;
  const deleteIdentity = deps.deleteClerkIdentity ?? deleteClerkCredentialIdentity;
  let clerkUser: { providerUserId: string } | undefined;

  try {
    const result = await getDatabase().transaction(async (transaction) => {
      const checks = await transaction.execute<{ allowed: boolean }>(sql`
        select app.check_manual_activation_attempt(${staffNumber}, ${tokenHash}) as allowed
      `);
      // Return normally so incorrect-attempt increments commit. Throwing here
      // would roll them back and allow unlimited guessing.
      if (!checks[0]?.allowed) return null;
      const invitationRows = await transaction.execute<{
        invitation_id: string;
        tenant_id: string;
        invited_name: string;
        assigned_role: string;
        scope_type: string;
        legal_entity_id: string | null;
        registry_id: string;
        staff_number: string;
      }>(sql`
        select *
        from app.resolve_manual_staff_invitation(${tokenHash}, ${staffNumber})
      `);
      const invitation = invitationRows[0];
      if (!invitation) throw new AppError('FORBIDDEN', 'This activation is no longer available');

      try {
        clerkUser = await createIdentity({
          username: clerkUsernameForStaffNumber(invitation.staff_number),
          password: input.password,
          firstName: invitation.invited_name,
        });
      } catch (error) {
        const providerError = error as {
          status?: number;
          errors?: { code?: string; meta?: { paramNames?: string[]; param_names?: string[] } }[];
        };
        createLogger({ component: 'staff.activation' }).error(
          'staff.activation.provider_rejected',
          {
            stage: 'create_identity',
            providerStatus: providerError.status,
            errorCodes: providerError.errors
              ?.map((e) => e.code)
              .filter((c) => typeof c === 'string' && /^[a-z_]+$/.test(c)),
          },
        );
        const codes = providerError.errors?.map((e) => e.code) ?? [];
        if (codes.some((code) => code?.startsWith('form_password')))
          throw new AppError(
            'VALIDATION_FAILED',
            'Clerk did not accept that password. Choose a stronger, unique password.',
          );
        throw new AppError(
          'DEPENDENCY_UNAVAILABLE',
          'Account setup could not be completed. Ask your manager to check the employee name and authentication settings. Your activation code was not counted as incorrect.',
        );
      }

      await transaction.execute(sql`
        select app.register_manual_staff_identity(${tokenHash}, ${staffNumber}, ${internalUserId}::uuid)
      `);
      const acceptedRows = await transaction.execute<{
        membership_id: string;
        tenant_id: string;
      }>(sql`
        select *
        from app.accept_manual_staff_invitation(
          ${tokenHash}, ${internalUserId}, ${clerkUser.providerUserId}, ${randomUUID()}
        )
      `);
      const accepted = acceptedRows[0];
      if (!accepted) throw new AppError('FORBIDDEN', 'This activation is no longer available');
      await appendSecurityEvent(
        {
          eventId: randomUUID(),
          tenantId: accepted.tenant_id,
          actorId: internalUserId,
          actorType: 'HUMAN',
          actionCode: 'STAFF.MANUAL_ACTIVATION_ACCEPTED',
          subjectType: 'StaffInvitation',
          subjectId: invitation.invitation_id,
          requestId: randomUUID(),
          occurredAt: new Date().toISOString(),
          after: { role: invitation.assigned_role, scopeType: invitation.scope_type },
        },
        getAuditSigningKey(),
        transaction,
      );
      return { activated: true, tenantId: accepted.tenant_id };
    });
    if (!result)
      throw new AppError(
        'FORBIDDEN',
        'Activation failed. After five incorrect codes, ask your manager for a new code.',
      );
    return result;
  } catch (error) {
    if (clerkUser) {
      try {
        await deleteIdentity(clerkUser.providerUserId);
      } catch {
        // The unmapped Clerk identity remains inaccessible and is handled by
        // the operator reconciliation path.
      }
    }
    throw transactionError(error);
  }
}
