import type { Metadata } from 'next';
import { headers } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { EntryShell } from '@/design-system/entry/entry-shell';
import { readOrganisationSignupState } from '@/modules/signup';
import { signupUserIdFromHeaders } from '@/modules/signup/identity';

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
              ? `${state.organisationName} has been created. We check every new company before it can be used. Once it is approved, sign in as usual.`
              : `${state.organisationName} was not approved. If you think this is a mistake, contact us.`}
          </p>
        </header>
        <p className="entry-footnote">
          <Link className="entry-link" href="/login">
            Back to sign in
          </Link>
        </p>
      </section>
    </EntryShell>
  );
}
