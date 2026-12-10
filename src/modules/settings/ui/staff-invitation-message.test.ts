import { expect, it } from 'vitest';
import { formatStaffInvitationMessage } from './staff-invitation-message';
it('copies a short message: link, credentials, unambiguous expiry and one line of instructions', () => {
  const message = formatStaffInvitationMessage(
    { staffNumber: 'E12345', activationCode: '7K3M-9R2X', expiresAt: '2026-10-21T00:16:59Z' },
    'https://fuel.example.test',
  );
  expect(message).toContain('Staff number: E12345');
  expect(message).toContain('Activation code: 7K3M-9R2X');
  expect(message).toMatch(/Use it before: 21 October 2026(?:,| at) 00:16 UTC/);
  expect(message).toContain('https://fuel.example.test/join');
  expect(message).toContain('choose a password');
  expect(message).toContain('staff number is your username');
  expect(message.split('\n').length).toBeLessThanOrEqual(8);
});
