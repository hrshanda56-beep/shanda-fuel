import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { submitSalesEnquiry } from './commands';
import { buildSalesEnquiryEmail } from './notify';

const valid = {
  contactName: ' Pat Buyer ',
  companyName: 'Acme Fuels',
  email: ' PAT@Example.COM ',
  phone: '',
  stationCount: '6-25',
  message: '',
};

function fakeDatabase(execute = vi.fn(async () => [])) {
  return { execute } as never;
}

describe('submitSalesEnquiry', () => {
  it('stores a trimmed enquiry with the email lower-cased and tells the operator', async () => {
    const execute = vi.fn(async () => []);
    const notify = vi.fn(async () => undefined);
    const result = await submitSalesEnquiry(valid, { database: fakeDatabase(execute), notify });
    expect(result).toEqual({ received: true });
    expect(execute).toHaveBeenCalledTimes(1);
    const rendered = JSON.stringify((execute.mock.calls[0] as unknown[])[0]);
    expect(rendered).toContain('pat@example.com');
    expect(rendered).toContain('Pat Buyer');
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'pat@example.com', phone: undefined, message: undefined }),
    );
  });

  it('stores nothing and says nothing when the hidden bot field is filled', async () => {
    const execute = vi.fn();
    const result = await submitSalesEnquiry(
      { ...valid, website: 'http://spam.example' },
      { database: fakeDatabase(execute) },
    );
    expect(result).toEqual({ received: true });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ['no name', { contactName: '' }],
    ['a bad email', { email: 'not-an-email' }],
    ['an unknown station range', { stationCount: '1000' }],
    ['a tiny phone', { phone: '123' }],
    ['a huge message', { message: 'x'.repeat(2001) }],
  ])('refuses %s before touching the database', async (_label, patch) => {
    const execute = vi.fn();
    await expect(
      submitSalesEnquiry({ ...valid, ...patch }, { database: fakeDatabase(execute) }),
    ).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });

  it('answers "received" without storing when the database throttles', async () => {
    const execute = vi.fn(async () => {
      throw Object.assign(new Error('too many'), { code: '54000' });
    });
    await expect(submitSalesEnquiry(valid, { database: fakeDatabase(execute) })).resolves.toEqual({
      received: true,
    });
  });

  it('keeps the enquiry when the operator email fails', async () => {
    const notify = vi.fn(async () => {
      throw new Error('email down');
    });
    await expect(submitSalesEnquiry(valid, { database: fakeDatabase(), notify })).resolves.toEqual({
      received: true,
    });
  });

  it('reports a real database failure plainly', async () => {
    const execute = vi.fn(async () => {
      throw new Error('boom');
    });
    await expect(
      submitSalesEnquiry(valid, { database: fakeDatabase(execute) }),
    ).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
  });
});

describe('buildSalesEnquiryEmail', () => {
  it('lists the enquiry and escapes what the visitor typed', () => {
    const { subject, html, text } = buildSalesEnquiryEmail({
      logoUrl: 'https://example.com/logo.png',
      enquiry: {
        contactName: 'Pat <b>Buyer</b>',
        companyName: 'Acme',
        email: 'pat@example.com',
        phone: undefined,
        stationCount: '2-5',
        message: '<script>alert(1)</script>',
      },
    });
    expect(subject).toBe('Sales enquiry: Acme');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(text).toContain('Stations: 2 to 5');
  });
});
