'use client';

import { phoneError } from '@/platform/validation/phone';
import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';

import { Button, Field } from '@/design-system/primitives';

import { STATION_COUNT_OPTIONS } from '../contracts';

/** "Talk to sales": one short form, no account needed. */
export function SalesForm() {
  const [contactName, setContactName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [stationCount, setStationCount] = useState('');
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState('');
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const submitting = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    if (contactName.trim().length < 2) return setError('Enter your name.');
    if (companyName.trim().length < 2) return setError('Enter your company name.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()))
      return setError('Enter a valid email address.');
    const phoneProblem = phoneError(phone);
    if (phoneProblem) return setError(phoneProblem);
    if (!stationCount) return setError('Tell us roughly how many stations you have.');
    if (submitting.current) return;
    submitting.current = true;
    setLoading(true);
    try {
      const response = await fetch('/api/contact-sales', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contactName,
          companyName,
          email,
          phone,
          stationCount,
          message,
          website,
        }),
      });
      if (response.ok) {
        setSent(true);
        return;
      }
      setError(
        response.status === 429
          ? 'Too many tries. Please wait a minute and try again.'
          : 'We could not send your message. Check your answers and try again.',
      );
    } catch {
      setError('We could not reach the server. Check your connection and try again.');
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  }

  if (sent) {
    return (
      <section aria-labelledby="sales-title">
        <header className="entry-heading">
          <h1 id="sales-title">Thank you</h1>
          <p>We have your message and will get back to you by email soon.</p>
        </header>
        <p className="entry-footnote">
          <Link className="entry-link" href="/login">
            Back to sign in
          </Link>
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="sales-title">
      <header className="entry-heading">
        <h1 id="sales-title">Talk to us</h1>
        <p>
          Running several stations, or need something different? Tell us a little and we will get
          back to you.
        </p>
      </header>
      <form className="entry-form" aria-labelledby="sales-title" onSubmit={submit} noValidate>
        <Field id="contactName" label="Your name" required>
          <input
            id="contactName"
            name="contactName"
            type="text"
            autoComplete="name"
            maxLength={120}
            value={contactName}
            onChange={(event) => setContactName(event.target.value)}
          />
        </Field>
        <Field id="companyName" label="Company name" required>
          <input
            id="companyName"
            name="companyName"
            type="text"
            autoComplete="organization"
            maxLength={120}
            value={companyName}
            onChange={(event) => setCompanyName(event.target.value)}
          />
        </Field>
        <div className="entry-form-pair">
          <Field id="email" label="Email address" required>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              maxLength={320}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field>
          <Field id="phone" label="Phone" optional>
            <input
              id="phone"
              name="phone"
              type="tel"
              autoComplete="tel"
              maxLength={40}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </Field>
        </div>
        <Field id="stationCount" label="How many stations do you have?" required>
          <select
            id="stationCount"
            name="stationCount"
            style={{ borderRadius: 'var(--radius-xl)', minHeight: 'var(--touch-target-min)' }}
            value={stationCount}
            onChange={(event) => setStationCount(event.target.value)}
          >
            <option value="">Choose one</option>
            {STATION_COUNT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
        <Field id="message" label="Anything we should know?" optional>
          <textarea
            id="message"
            name="message"
            rows={4}
            style={{ borderRadius: 'var(--radius-xl)' }}
            maxLength={2000}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
        </Field>
        {/* A trap for bots: invisible to people, and never reachable by keyboard. */}
        <div aria-hidden="true" style={{ position: 'absolute', left: '-9999px' }}>
          <label htmlFor="website">Leave this empty</label>
          <input
            id="website"
            name="website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(event) => setWebsite(event.target.value)}
          />
        </div>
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
          Send message
        </Button>
        <p className="entry-footnote">
          <Link className="entry-link" href="/signup">
            Just one station? Create your account instead
          </Link>
        </p>
      </form>
    </section>
  );
}
