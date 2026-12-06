/**
 * Operator tool (DEC-060): approve or reject a pending self-service signup, and email the owner.
 * Run it as the migration owner, with the owner's connection string in DATABASE_DIRECT_URL
 * (typed into a hidden prompt, never passed on the command line).
 *
 *   pnpm ops:decide-signup <tenant_id> APPROVED "<your name>" "<note>"
 *   pnpm ops:decide-signup <tenant_id> REJECTED "<your name>" "<reason the owner will read>"
 *
 * For REJECTED the last argument is the reason: it is required and it is emailed to the owner word
 * for word. The decision is committed first. If the email cannot be sent the decision still stands
 * and this says so (exit code 2), so you can tell the owner yourself. Nothing here prints a
 * connection string or secret.
 */
import 'dotenv/config';

import postgres from 'postgres';

import { decideOrganisationSignup } from '../src/modules/signup/operator-decision';
import { getServerEnv } from '../src/platform/config/env';
import { createResendEmailSender } from '../src/platform/email';

async function main(): Promise<void> {
  const [tenantId, decision, decidedBy, note] = process.argv.slice(2);
  if (!tenantId || (decision !== 'APPROVED' && decision !== 'REJECTED') || !decidedBy) {
    throw new Error(
      'Usage: ops:decide-signup <tenant_id> APPROVED|REJECTED "<your name>" "<note or reason>"',
    );
  }
  const url = process.env.DATABASE_DIRECT_URL;
  if (!url) throw new Error('DATABASE_DIRECT_URL is required (migration owner)');

  const sql = postgres(url, { max: 1 });
  try {
    const result = await decideOrganisationSignup({
      sql,
      emailSender: () => createResendEmailSender(),
      appUrl: getServerEnv().APP_URL,
      tenantId,
      decision,
      decidedBy,
      note,
    });
    process.stdout.write(`${decision}: ${result.company}\n`);
    if (result.emailSent) {
      process.stdout.write('Email sent to the owner.\n');
    } else {
      process.stdout.write(
        `${decision}, but the email was NOT sent (email delivery failed or is not configured). Tell the owner yourself.\n`,
      );
      process.exitCode = 2;
    }
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'Failed'}\n`);
  process.exitCode = 1;
});
