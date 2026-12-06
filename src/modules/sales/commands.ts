import 'server-only';

import { sql } from 'drizzle-orm';

import { getDatabase } from '../../platform/db';
import { AppError } from '../../platform/errors';
import { sqlState } from '../../platform/observability';
import { createLogger } from '../../platform/logging';
import { salesEnquirySchema, type SalesEnquiryInput } from './contracts';

export type SalesEnquiryDependencies = {
  database?: Pick<ReturnType<typeof getDatabase>, 'execute'>;
  /** Tells the operator about the enquiry. Best effort: a failure never loses the enquiry. */
  notify?: (enquiry: Omit<SalesEnquiryInput, 'website'>) => Promise<void>;
};

/**
 * Records a "Talk to sales" enquiry from a visitor with no account. The database function checks
 * the input again and refuses floods; the visitor learns only that it was received.
 */
export async function submitSalesEnquiry(
  body: unknown,
  deps: SalesEnquiryDependencies = {},
): Promise<{ received: true }> {
  const { website, ...input } = salesEnquirySchema.parse(body);
  // A bot filled in the hidden field. Say "received" and store nothing, so it learns nothing.
  if (website) return { received: true };

  const database = deps.database ?? getDatabase();
  try {
    await database.execute(sql`
      select app.submit_sales_enquiry(
        ${input.contactName}, ${input.companyName}, ${input.email},
        ${input.phone ?? null}, ${input.stationCount}, ${input.message ?? null}
      )
    `);
  } catch (error) {
    const state = sqlState(error);
    if (state === '54000') {
      // Too many from this address or overall. Tell the visitor nothing new and store nothing.
      createLogger({ component: 'sales.enquiry' }).warn('sales.enquiry_throttled', {});
      return { received: true };
    }
    if (state === '22023')
      throw new AppError('VALIDATION_FAILED', 'Check your details and try again');
    createLogger({ component: 'sales.enquiry' }).error('sales.enquiry_failed', {
      sqlState: state,
      errorType: error instanceof Error ? error.constructor.name : typeof error,
    });
    throw new AppError('INTERNAL_ERROR', 'Your message could not be sent. Try again.');
  }

  try {
    await deps.notify?.(input);
  } catch {
    createLogger({ component: 'sales.enquiry' }).warn('sales.enquiry_notify_failed', {});
  }
  return { received: true };
}
