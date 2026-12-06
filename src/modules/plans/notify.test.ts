import { describe, expect, it } from 'vitest';

import { buildPlanChangeEmail } from './notify';

describe('buildPlanChangeEmail', () => {
  it('names the organisation and both plans so it can be invoiced', () => {
    const mail = buildPlanChangeEmail({
      organisationName: 'Acme Fuels',
      from: 'STARTER',
      to: 'GROWTH',
      logoUrl: 'https://example.com/email-logo.png',
    });
    expect(mail.subject).toBe('Plan change: Acme Fuels to Growth');
    expect(mail.text).toContain('Acme Fuels moved from Starter to Growth');
    expect(mail.text).toContain('pnpm ops:plans');
  });

  it('escapes an organisation name written to break out of the HTML', () => {
    const mail = buildPlanChangeEmail({
      organisationName: '<script>alert(1)</script>\r\nBcc: x@evil.example',
      from: 'GROWTH',
      to: 'GROUP',
      logoUrl: 'https://example.com/email-logo.png',
    });
    expect(mail.html).not.toContain('<script>');
    expect(mail.subject).not.toMatch(/[\r\n]/);
  });
});
