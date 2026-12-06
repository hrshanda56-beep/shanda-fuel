import 'server-only';

import { getServerEnv } from '../../platform/config/env';
import { createResendEmailSender } from '../../platform/email';
import { buildSalesEnquiryEmail } from './notify';
import type { SalesEnquiryInput } from './contracts';

/** Emails the operator about a new enquiry. Does nothing when SALES_NOTIFY_EMAIL is not set. */
export async function emailSalesEnquiryToOperator(
  enquiry: Omit<SalesEnquiryInput, 'website'>,
): Promise<void> {
  const env = getServerEnv();
  if (!env.SALES_NOTIFY_EMAIL) return;
  const logoUrl = `${env.APP_URL.replace(/\/$/, '')}/email-logo.png`;
  const content = buildSalesEnquiryEmail({ enquiry, logoUrl });
  await createResendEmailSender(env).send({ to: env.SALES_NOTIFY_EMAIL, ...content });
}
