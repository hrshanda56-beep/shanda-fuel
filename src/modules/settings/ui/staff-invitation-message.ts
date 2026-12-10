export function formatStaffInvitationMessage(
  invitation: { staffNumber: string; activationCode: string; expiresAt: string },
  origin: string,
): string {
  const expiry = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(new Date(invitation.expiresAt));
  return [
    'Your Shanda Fuel invitation',
    '',
    `Activate: ${new URL('/join', origin).href}`,
    `Staff number: ${invitation.staffNumber}`,
    `Activation code: ${invitation.activationCode}`,
    `Use it before: ${expiry} UTC`,
    '',
    'Enter these, then choose a password. Your staff number is your username. Keep this private.',
  ].join('\n');
}
