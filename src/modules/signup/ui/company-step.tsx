'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';

import { Button, Field } from '@/design-system/primitives';

type Step = 'company' | 'station' | 'owner';

/** Step 2: two plain questions, one at a time. */
export function SignupCompanyStep() {
  const router = useRouter();
  const [step, setStep] = useState<Step>('company');
  const [organisationName, setOrganisationName] = useState('');
  const [firstStationName, setFirstStationName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const submitting = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    if (step === 'company') {
      if (organisationName.trim().length < 2) {
        setError('Enter your company name.');
        return;
      }
      setStep('station');
      return;
    }
    if (step === 'station') {
      if (firstStationName.trim().length < 1) {
        setError('Enter the name of your station.');
        return;
      }
      setStep('owner');
      return;
    }
    if (ownerName.trim().length < 2) {
      setError('Enter your name.');
      return;
    }
    if (submitting.current) return;
    submitting.current = true;
    setLoading(true);
    try {
      const response = await fetch('/api/signup/organisation', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ organisationName, firstStationName, ownerName }),
      });
      if (response.ok) {
        router.push('/signup/status');
        router.refresh();
        return;
      }
      setError(
        response.status === 409
          ? 'This email is already registered. Sign in, or contact us if you need help.'
          : response.status === 429
            ? 'Too many tries. Please wait a minute and try again.'
            : response.status === 403
              ? 'Please confirm your email address first, then try again.'
              : 'We could not create your company. Check your answers and try again.',
      );
    } catch {
      setError('We could not reach the server. Check your connection and try again.');
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  }

  const onCompany = step === 'company';
  const onStation = step === 'station';
  const heading = onCompany
    ? 'What is your company called?'
    : onStation
      ? 'What is your first station called?'
      : 'And what is your name?';
  const hint = onCompany
    ? 'This is the name your team will see.'
    : onStation
      ? 'You can add more stations later.'
      : 'You will be the owner of this company.';
  const stepNumber = onCompany ? 1 : onStation ? 2 : 3;
  return (
    <section aria-labelledby="signup-company-title">
      <header className="entry-heading">
        <p>
          Step {stepNumber} of 3. Then we check your company and you set up your pumps and prices.
        </p>
        <h1 id="signup-company-title">{heading}</h1>
        <p>{hint}</p>
      </header>
      <form className="entry-form" aria-labelledby="signup-company-title" onSubmit={submit}>
        {onCompany ? (
          <Field id="organisationName" label="Company name" required>
            <input
              id="organisationName"
              name="organisationName"
              type="text"
              autoComplete="organization"
              maxLength={120}
              value={organisationName}
              onChange={(event) => setOrganisationName(event.target.value)}
              autoFocus
            />
          </Field>
        ) : onStation ? (
          <Field id="firstStationName" label="Station name" required>
            <input
              id="firstStationName"
              name="firstStationName"
              type="text"
              maxLength={160}
              value={firstStationName}
              onChange={(event) => setFirstStationName(event.target.value)}
              autoFocus
            />
          </Field>
        ) : (
          <Field id="ownerName" label="Your full name" required>
            <input
              id="ownerName"
              name="ownerName"
              type="text"
              autoComplete="name"
              maxLength={120}
              value={ownerName}
              onChange={(event) => setOwnerName(event.target.value)}
              autoFocus
            />
          </Field>
        )}
        {error ? (
          <p className="entry-alert" role="alert">
            {error}
          </p>
        ) : null}
        <Button
          type="submit"
          variant="primary"
          size="lg"
          block
          loading={loading}
          disabled={loading}
        >
          {step === 'owner' ? 'Create my company' : 'Continue'}
        </Button>
        {!onCompany ? (
          <button
            type="button"
            className="entry-link"
            onClick={() => setStep(onStation ? 'company' : 'station')}
          >
            Back
          </button>
        ) : null}
      </form>
    </section>
  );
}
