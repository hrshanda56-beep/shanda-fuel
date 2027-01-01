import 'server-only';

import { sql } from 'drizzle-orm';
import type { SalesDocumentTransaction } from './application';

/**
 * The company details a company has before anyone saves their own: its name and registration
 * reference from the organisation, with the usual defaults. Nothing is stored, so a change to the
 * organisation shows through until details are saved; saved details always win.
 */
export type OrganisationProfileRow = {
  id: string;
  display_name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  tax_label: string;
  tax_number: string | null;
  tin: string | null;
  registration_number: string | null;
  default_tax_rate: string;
  bank_details: string | null;
  default_terms: string | null;
  footer: string | null;
  logo_jpeg_base64: string | null;
  app_logo_png_base64: string | null;
  brand_colour: string | null;
  quotation_prefix: string;
  invoice_prefix: string;
  receipt_prefix: string;
  default_valid_days: number;
  default_due_days: number;
  version: number;
};

export async function organisationProfile(
  tx: SalesDocumentTransaction,
  tenantId: string,
  legalEntityId: string,
): Promise<OrganisationProfileRow | undefined> {
  const rows = await tx.execute<{ legal_name: string; registration_reference: string | null }>(sql`
    select legal_name, registration_reference from app.legal_entities
    where tenant_id = ${tenantId} and id = ${legalEntityId}
  `);
  const entity = rows[0];
  if (!entity) return undefined;
  return {
    id: '',
    display_name: entity.legal_name.trim(),
    address: null,
    phone: null,
    email: null,
    tax_label: 'VAT',
    tax_number: null,
    tin: null,
    registration_number: entity.registration_reference?.trim() || null,
    default_tax_rate: '0',
    bank_details: null,
    default_terms: null,
    footer: null,
    logo_jpeg_base64: null,
    app_logo_png_base64: null,
    brand_colour: null,
    quotation_prefix: 'QT',
    invoice_prefix: 'INV',
    receipt_prefix: 'RC',
    default_valid_days: 30,
    default_due_days: 30,
    version: 0,
  };
}
