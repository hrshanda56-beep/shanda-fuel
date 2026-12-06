import { describe, expect, it } from 'vitest';
import {
  buildSignupApprovedEmail,
  buildSignupRejectedEmail,
  normaliseRejectionReason,
} from './approval-email';

describe('buildSignupApprovedEmail', () => {
  const email = buildSignupApprovedEmail({
    name: 'Tendai <b>',
    organisationName: 'Kampani',
    signInUrl: 'https://fuel.shandahr.com/login',
    logoUrl: 'https://fuel.shandahr.com/email-logo.png',
  });

  it('tells the owner they are approved and links to sign-in in both parts', () => {
    expect(email.subject).toBe('Kampani is approved on Shanda Fuel');
    expect(email.html).toContain('href="https://fuel.shandahr.com/login"');
    expect(email.text).toContain('https://fuel.shandahr.com/login');
  });

  it('never carries a password or token, and escapes names', () => {
    expect(email.html).not.toContain('<b>');
    expect(email.html).toContain('Tendai &lt;b&gt;');
    expect(email.text.toLowerCase()).not.toMatch(/temporary password|token=/);
  });
});

describe('rejection', () => {
  it('requires a real, bounded reason and tidies whitespace', () => {
    expect(() => normaliseRejectionReason(undefined)).toThrow(/needs a reason/);
    expect(() => normaliseRejectionReason('  no  ')).toThrow(/needs a reason/);
    expect(() => normaliseRejectionReason('x'.repeat(501))).toThrow(/too long/);
    expect(normaliseRejectionReason('  Could not\n verify   the company ')).toBe(
      'Could not verify the company',
    );
  });

  it('carries the reason to the owner, escaped, and no sign-in link', () => {
    const email = buildSignupRejectedEmail({
      name: 'Tendai',
      organisationName: 'Kampani',
      reason: 'Registration <script>x</script> not found',
      logoUrl: 'https://fuel.shandahr.com/email-logo.png',
    });
    expect(email.text).toContain('Reason: Registration <script>x</script> not found');
    expect(email.html).toContain('Registration &lt;script&gt;x&lt;/script&gt; not found');
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('/login');
  });
});
