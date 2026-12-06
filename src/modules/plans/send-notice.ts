import 'server-only';

import { getServerEnv } from '../../platform/config/env';
import { createResendEmailSender } from '../../platform/email';
import { buildPlanChangeEmail } from './notify';
import type { PlanKey } from './tiers';

/** Emails the operator about a plan change. Does nothing when SALES_NOTIFY_EMAIL is not set. */
export async function emailPlanChangeToOperator(input: {
  organisationName: string;
  from: PlanKey;
  to: PlanKey;
}): Promise<void> {
  const env = getServerEnv();
  if (!env.SALES_NOTIFY_EMAIL) return;
  const logoUrl = `${env.APP_URL.replace(/\/$/, '')}/email-logo.png`;
  await createResendEmailSender(env).send({
    to: env.SALES_NOTIFY_EMAIL,
    ...buildPlanChangeEmail({ ...input, logoUrl }),
  });
}
