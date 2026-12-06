import type postgres from 'postgres';

import type { EmailSender } from '../../platform/email';
import {
  buildSignupApprovedEmail,
  buildSignupRejectedEmail,
  normaliseRejectionReason,
} from './approval-email';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type OperatorDecisionInput = {
  /** A connection as the migration owner; the web application never has one. */
  sql: postgres.Sql;
  /** Created lazily so a decision with no email configured still reaches the database. */
  emailSender: () => EmailSender;
  appUrl: string;
  tenantId: string;
  decision: 'APPROVED' | 'REJECTED';
  decidedBy: string;
  /** For REJECTED this is the reason the owner is emailed, word for word. */
  note?: string;
};

export type OperatorDecisionResult = { company: string; emailSent: boolean };

/**
 * Decides a pending sign-up, then emails the owner (DEC-060). Everything is checked before anything
 * is written; the decision is committed before the email is tried, so a failed email never undoes it.
 */
export async function decideOrganisationSignup(
  input: OperatorDecisionInput,
): Promise<OperatorDecisionResult> {
  if (!UUID.test(input.tenantId)) throw new Error('That is not a valid tenant id');
  const decidedBy = input.decidedBy.trim();
  if (decidedBy.length < 2) throw new Error('Say who is deciding (at least 2 characters)');
  const note =
    input.decision === 'REJECTED'
      ? normaliseRejectionReason(input.note)
      : (input.note ?? '').trim();

  const [owner] = await input.sql<
    { name: string; email: string; company: string; status: string }[]
  >`
    select u.name, u.email, t.name as company, s.status
      from platform.organisation_signups s
      join app.tenants t on t.id = s.tenant_id
      join app.users u on u.id = s.owner_user_id
     where s.tenant_id = ${input.tenantId}::uuid`;
  if (!owner) throw new Error('No signup found for that tenant id');
  if (owner.status !== 'PENDING')
    throw new Error(`That signup was already decided (${owner.status})`);

  await input.sql`select platform.decide_organisation_signup(
    ${input.tenantId}::uuid, ${input.decision}, ${decidedBy}, ${note})`;

  try {
    const base = input.appUrl.replace(/\/$/, '');
    const logoUrl = `${base}/email-logo.png`;
    const content =
      input.decision === 'APPROVED'
        ? buildSignupApprovedEmail({
            name: owner.name,
            organisationName: owner.company,
            signInUrl: `${base}/login`,
            logoUrl,
          })
        : buildSignupRejectedEmail({
            name: owner.name,
            organisationName: owner.company,
            reason: note,
            logoUrl,
          });
    await input.emailSender().send({ to: owner.email, ...content });
    return { company: owner.company, emailSent: true };
  } catch {
    return { company: owner.company, emailSent: false };
  }
}
