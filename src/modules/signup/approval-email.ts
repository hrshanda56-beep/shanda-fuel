import { renderEmail } from '../../platform/email/layout';

/** The email an owner gets when their new company is approved (DEC-060). Pure; sends nothing. */
export function buildSignupApprovedEmail(input: {
  name: string;
  organisationName: string;
  /** The sign-in page, absolute: mail apps cannot follow relative links. */
  signInUrl: string;
  logoUrl: string;
}): { subject: string; text: string; html: string } {
  const { text, html } = renderEmail({
    logoUrl: input.logoUrl,
    heading: 'Your company is approved',
    subheading: input.organisationName,
    greeting: `Hello ${input.name},`,
    paragraphs: [
      `${input.organisationName} is approved on Shanda Fuel. Sign in with the email address and password you chose when you signed up, then follow the guided setup for your fuel, pumps and station.`,
    ],
    button: { label: 'Sign in', url: input.signInUrl },
    showLinkFallback: true,
    notice: {
      title: 'Security notice',
      body: 'We will never ask for your password by email. If you did not sign up for Shanda Fuel, you can ignore this email.',
    },
    footer: `Sent by Shanda Fuel for ${input.organisationName}.`,
  });
  return { subject: `${input.organisationName} is approved on Shanda Fuel`, text, html };
}

export const REJECTION_REASON_MIN = 5;
export const REJECTION_REASON_MAX = 500;

/**
 * The operator's reason is shown to the owner, so it must be real text: trimmed, single-spaced
 * and bounded. Throws a plain message the operator can act on.
 */
export function normaliseRejectionReason(raw: string | undefined): string {
  const reason = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (reason.length < REJECTION_REASON_MIN) {
    throw new Error(
      `A rejection needs a reason of at least ${REJECTION_REASON_MIN} characters: the owner is sent it`,
    );
  }
  if (reason.length > REJECTION_REASON_MAX) {
    throw new Error(`The reason is too long (${REJECTION_REASON_MAX} characters at most)`);
  }
  return reason;
}

/** The email an owner gets when their sign-up is declined, carrying the operator's reason. */
export function buildSignupRejectedEmail(input: {
  name: string;
  organisationName: string;
  /** Already passed through normaliseRejectionReason. */
  reason: string;
  logoUrl: string;
}): { subject: string; text: string; html: string } {
  const { text, html } = renderEmail({
    logoUrl: input.logoUrl,
    heading: 'We could not approve your sign-up',
    subheading: input.organisationName,
    greeting: `Hello ${input.name},`,
    paragraphs: [
      `Thank you for your interest in Shanda Fuel. We are not able to approve the sign-up for ${input.organisationName} at this time.`,
      `Reason: ${input.reason}`,
      'If you think this is a mistake, or you can give us more information, please reply to this email or contact us.',
    ],
    notice: {
      title: 'Security notice',
      body: 'We will never ask for your password by email. If you did not sign up for Shanda Fuel, you can ignore this email.',
    },
    footer: `Sent by Shanda Fuel regarding ${input.organisationName}.`,
  });
  return { subject: `Your Shanda Fuel sign-up for ${input.organisationName}`, text, html };
}
