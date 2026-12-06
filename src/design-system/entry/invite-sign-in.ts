/**
 * Signs a newly invited person in straight after they set their password, so they are not shown a
 * second sign-in form. This is an ordinary Clerk password sign-in using the password they just
 * chose: every Clerk check still applies, including the emailed code for a new device. Nothing
 * is bypassed and the password is never stored, only passed through.
 */

type SecondFactor = { strategy: string; emailAddressId?: string };

export type InviteSignInResource = {
  create(params: { identifier: string; password: string }): Promise<InviteSignInAttempt>;
  prepareSecondFactor(params: {
    strategy: 'email_code';
    emailAddressId?: string;
  }): Promise<unknown>;
  attemptSecondFactor(params: {
    strategy: 'email_code';
    code: string;
  }): Promise<InviteSignInAttempt>;
  supportedSecondFactors?: SecondFactor[] | null;
};

export type InviteSignInAttempt = {
  status: string | null;
  createdSessionId: string | null;
  supportedSecondFactors?: SecondFactor[] | null;
};

export type InviteSignInOutcome =
  | { kind: 'complete'; sessionId: string }
  | { kind: 'code' }
  /** Anything unexpected: show the normal sign-in form instead. */
  | { kind: 'fallback' };

function outcomeOf(
  attempt: InviteSignInAttempt,
): { kind: 'complete'; sessionId: string } | undefined {
  if (attempt.status === 'complete' && attempt.createdSessionId) {
    return { kind: 'complete', sessionId: attempt.createdSessionId };
  }
  return undefined;
}

/** Password sign-in, then ask Clerk to email the code when it wants one. */
export async function signInInvitedPerson(
  signIn: InviteSignInResource,
  email: string,
  password: string,
): Promise<InviteSignInOutcome> {
  try {
    const attempt = await signIn.create({ identifier: email, password });
    const done = outcomeOf(attempt);
    if (done) return done;
    if (attempt.status !== 'needs_client_trust' && attempt.status !== 'needs_second_factor') {
      return { kind: 'fallback' };
    }
    const factors = attempt.supportedSecondFactors ?? signIn.supportedSecondFactors ?? [];
    const emailCode = factors.find((factor) => factor.strategy === 'email_code');
    if (!emailCode) return { kind: 'fallback' };
    await signIn.prepareSecondFactor({
      strategy: 'email_code',
      ...(emailCode.emailAddressId ? { emailAddressId: emailCode.emailAddressId } : {}),
    });
    return { kind: 'code' };
  } catch {
    return { kind: 'fallback' };
  }
}

export type InviteCodeResult =
  { kind: 'complete'; sessionId: string } | { kind: 'wrong-code' } | { kind: 'fallback' };

/** Check the emailed code. A wrong or expired code is retryable; anything else falls back. */
export async function confirmInviteCode(
  signIn: InviteSignInResource,
  code: string,
): Promise<InviteCodeResult> {
  try {
    const attempt = await signIn.attemptSecondFactor({ strategy: 'email_code', code: code.trim() });
    const done = outcomeOf(attempt);
    return done ?? { kind: 'fallback' };
  } catch (caught) {
    const codes =
      typeof caught === 'object' &&
      caught !== null &&
      'errors' in caught &&
      Array.isArray(caught.errors)
        ? caught.errors.map((item: { code?: string }) => item?.code)
        : [];
    return codes.some((item) =>
      ['form_code_incorrect', 'verification_failed', 'verification_expired'].includes(item ?? ''),
    )
      ? { kind: 'wrong-code' }
      : { kind: 'fallback' };
  }
}
