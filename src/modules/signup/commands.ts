import 'server-only';

import { randomUUID } from 'node:crypto';
import { clerkClient } from '@clerk/nextjs/server';
import { sql } from 'drizzle-orm';

import { getAuditSigningKey } from '../../platform/config/env';
import { getDatabase } from '../../platform/db';
import { AppError } from '../../platform/errors';
import { createLogger } from '../../platform/logging';
import { sqlState } from '../../platform/observability';
import { signAuditEvent } from '../audit/contracts';
import { organisationSignupSchema } from './contracts';

export type VerifiedClerkAccount = { email: string };

export type OrganisationSignupDependencies = {
  /** The signed-in Clerk account's own verified primary email, read from Clerk, never the request. */
  loadVerifiedAccount?: (clerkUserId: string) => Promise<VerifiedClerkAccount>;
  database?: Pick<ReturnType<typeof getDatabase>, 'execute'>;
  signingKey?: { keyId: string; secret: string };
};

async function loadVerifiedAccountFromClerk(clerkUserId: string): Promise<VerifiedClerkAccount> {
  const client = await clerkClient();
  const user = await client.users.getUser(clerkUserId);
  const primary = user.emailAddresses.find((address) => address.id === user.primaryEmailAddressId);
  if (!primary || primary.verification?.status !== 'verified') {
    throw new AppError('FORBIDDEN', 'Verify your email address before creating your company');
  }
  return { email: primary.emailAddress };
}

/**
 * Creates a brand-new organisation, pending approval, for the signed-in Clerk account (DEC-060).
 * `clerkUserId` must come from the verified session, never from the request body.
 */
export async function requestOrganisationSignup(
  clerkUserId: string,
  body: unknown,
  deps: OrganisationSignupDependencies = {},
) {
  const input = organisationSignupSchema.parse(body);
  const account = await (deps.loadVerifiedAccount ?? loadVerifiedAccountFromClerk)(clerkUserId);
  const database = deps.database ?? getDatabase();
  const key = deps.signingKey ?? getAuditSigningKey();

  const tenantId = randomUUID();
  const userId = randomUUID();
  const membershipId = randomUUID();
  const event = signAuditEvent(
    {
      eventId: randomUUID(),
      tenantId,
      membershipId,
      actorId: userId,
      actorType: 'HUMAN',
      actionCode: 'ACCESS.ORGANISATION_SIGNUP_REQUESTED',
      subjectType: 'app.tenants',
      subjectId: tenantId,
      requestId: randomUUID(),
      occurredAt: new Date().toISOString(),
      metadata: { organisationName: input.organisationName },
    },
    key,
  );

  try {
    await database.execute(sql`
      select app.create_self_service_organisation(
        ${tenantId}::uuid, ${userId}::uuid, ${membershipId}::uuid,
        ${clerkUserId}, ${account.email}, ${input.ownerName}, ${input.organisationName},
        ${input.firstStationName},
        ${JSON.stringify(event)}::text::jsonb
      )
    `);
  } catch (error) {
    const state = sqlState(error);
    if (state === '23505')
      throw new AppError(
        'CONFLICT',
        'This email is already registered. Sign in, or contact us if you need help.',
      );
    if (state === '22023')
      throw new AppError('VALIDATION_FAILED', 'Check the company name, station name and your name');
    createLogger({ component: 'signup.organisation' }).error('signup.organisation_failed', {
      sqlState: state,
      errorType: error instanceof Error ? error.constructor.name : typeof error,
    });
    throw new AppError('INTERNAL_ERROR', 'Your company could not be created. Try again.');
  }
  return { status: 'PENDING' as const, organisationName: input.organisationName };
}
