import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { EntryShell } from '@/design-system/entry/entry-shell';
import { readOrganisationSignupState } from '@/modules/signup';
import { signupUserIdFromHeaders } from '@/modules/signup/identity';
import { SignupStatusRefresh } from '@/modules/signup/ui/status-refresh';

export const metadata: Metadata = {
  title: 'Your company sign-up',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';

export default async function SignupStatusPage() {
  const userId = await signupUserIdFromHeaders(await headers());
  if (!userId) redirect('/signup');
  const state = await readOrganisationSignupState(userId);
  if (state.status === 'NONE') redirect('/signup');
  if (state.status === 'APPROVED') redirect('/workplace');

  const pending = state.status === 'PENDING';
  return (
    <EntryShell>
      <section aria-labelledby="signup-status-title">
        <header className="entry-heading">
          <h1 id="signup-status-title">
            {pending ? 'We are checking your sign-up' : 'We could not approve this sign-up'}
          </h1>
          <p>
            {pending
              ? `${state.organisationName} is created. This page opens by itself once it is approved.`
              : `${state.organisationName} was not approved. If you think this is a mistake, contact us.`}
          </p>
        </header>
        {pending ? <SignupStatusRefresh /> : null}
        <p className="entry-footnote">
          <Link className="entry-link" href="/contact-sales">
            Questions? Talk to us
          </Link>
        </p>
        <p className="entry-footnote">
          <Link className="entry-link" href="/login">
            Back to sign in
          </Link>
        </p>
      </section>
    </EntryShell>
  );
}
