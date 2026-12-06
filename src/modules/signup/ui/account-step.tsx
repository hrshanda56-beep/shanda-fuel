'use client';

import { SignUp } from '@clerk/nextjs';
import Link from 'next/link';

/** Step 1: Clerk creates the account and verifies the email with a code. */
export function SignupAccountStep({ localDev = false }: { localDev?: boolean }) {
  return (
    <section aria-labelledby="signup-title">
      <header className="entry-heading">
        <h1 id="signup-title">Create your company account</h1>
        <p>Start with your email address. We will send you a code to confirm it.</p>
      </header>
      {localDev ? (
        <form method="post" action="/api/dev-signup-login">
          <p>Local testing only: this skips Clerk and uses a throwaway test account.</p>
          <button className="entry-button" type="submit">
            Continue as a new test user
          </button>
        </form>
      ) : (
        <SignUp routing="hash" signInUrl="/login" forceRedirectUrl="/signup" />
      )}
      <p className="entry-footnote">
        <Link className="entry-link" href="/contact-sales">
          Running several stations? Talk to us
        </Link>
      </p>
    </section>
  );
}
