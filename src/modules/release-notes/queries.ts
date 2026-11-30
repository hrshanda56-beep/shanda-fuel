import 'server-only';

import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { authorize, isPermissionGranted } from '../../platform/security/permissions';
import { withTenantTransaction } from '../../platform/db/transaction';
import { AppError } from '../../platform/errors';
import type { AuthenticatedActorContext } from '../identity';
import { resolveSalesDocumentReadContext } from '../sales-documents/read-context';
import type { ReleaseNoteContext } from './application';
import type { ReleaseNoteStatus, SignMode } from './contracts';

const uuid = z.string().uuid();

export const releaseNoteScopeQuerySchema = z.object({ tenantId: uuid, legalEntityId: uuid });
export const releaseNoteListQuerySchema = releaseNoteScopeQuerySchema.extend({
  status: z.enum(['DRAFT', 'ISSUED', 'VOIDED']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export const releaseNoteDetailQuerySchema = releaseNoteScopeQuerySchema.extend({
  documentId: uuid,
});

export async function readReleaseNoteContext(
  request: Request,
  input: { tenantId: string; legalEntityId: string },
  actor?: AuthenticatedActorContext,
): Promise<ReleaseNoteContext> {
  const context = await resolveSalesDocumentReadContext({
    request,
    tenantId: input.tenantId,
    legalEntityId: input.legalEntityId,
    authenticatedActor: actor,
  });
  authorize({
    actor: context.authority.authorization,
    permissionCode: 'release_note.view',
    requestedScope: context.scope,
  });
  return context;
}

export type ReleaseNoteListRow = {
  id: string;
  status: ReleaseNoteStatus;
  docNumber: string | null;
  releaseOrderRef: string | null;
  buyerName: string;
  depotName: string;
  truckReg: string;
  driverName: string;
  issueDate: string;
  totalQuantity: string;
  version: number;
};

export async function listReleaseNotesFromRequest(
  request: Request,
  rawInput: unknown,
  actor?: AuthenticatedActorContext,
): Promise<ReleaseNoteListRow[]> {
  const input = releaseNoteListQuerySchema.parse(rawInput);
  const context = await readReleaseNoteContext(request, input, actor);
  return withTenantTransaction(context.authority.transaction, async (transaction) => {
    const rows = await transaction.execute<{
      id: string;
      status: ReleaseNoteStatus;
      doc_number: string | null;
      release_order_ref: string | null;
      buyer_name: string;
      depot_name: string;
      truck_reg: string;
      driver_name: string;
      issue_date: string;
      total_quantity: string;
      version: number;
    }>(sql`
      select id, status, doc_number, release_order_ref, buyer_name, depot_name, truck_reg, driver_name,
             issue_date::text as issue_date, total_quantity::text as total_quantity, version
      from app.release_notes
      where tenant_id = ${context.tenantId} and legal_entity_id = ${context.legalEntityId}
        ${input.status ? sql`and status = ${input.status}` : sql``}
      order by created_at desc
      limit ${input.limit}
    `);
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      docNumber: row.doc_number,
      releaseOrderRef: row.release_order_ref,
      buyerName: row.buyer_name,
      depotName: row.depot_name,
      truckReg: row.truck_reg,
      driverName: row.driver_name,
      issueDate: row.issue_date,
      totalQuantity: row.total_quantity,
      version: Number(row.version),
    }));
  });
}

export type ReleaseNoteLine = {
  lineNo: number;
  productId: string | null;
  description: string;
  sOrdNumber: string;
  quantity: string;
  unitLabel: string;
};

/** What an issued note carries. The pictures are only ever in the PDF copy (`withPictures`). */
export type ReleaseNoteAuthority = {
  signMode: SignMode;
  signatory: {
    signatoryId: string;
    name: string;
    title: string | null;
    signatureJpegBase64: string | null;
  } | null;
  stamp: { stampJpegBase64: string | null } | null;
};

export type ReleaseNoteDetail = ReleaseNoteListRow & {
  revision: number;
  customerId: string | null;
  buyerAddress: string | null;
  depotAttention: string | null;
  validUntil: string | null;
  truckId: string | null;
  trailerReg: string | null;
  transporterName: string | null;
  driverId: string | null;
  driverIdNumber: string | null;
  driverPhone: string | null;
  notes: string | null;
  signMode: SignMode;
  signatoryId: string | null;
  signatoryName: string | null;
  applyStamp: boolean;
  letterhead: Record<string, string | null> | null;
  authority: ReleaseNoteAuthority | null;
  voidReason: string | null;
  lines: ReleaseNoteLine[];
};

/**
 * Reads one note with its live lines. For the screen the stamp and signature pictures are left
 * out (`withPictures` false); the PDF download asks for them.
 */
export async function getReleaseNoteFromRequest(
  request: Request,
  rawInput: unknown,
  actor?: AuthenticatedActorContext,
  options: { withPictures?: boolean } = {},
): Promise<ReleaseNoteDetail> {
  const input = releaseNoteDetailQuerySchema.parse(rawInput);
  const context = await readReleaseNoteContext(request, input, actor);
  return withTenantTransaction(context.authority.transaction, async (transaction) => {
    const docs = await transaction.execute<{
      id: string;
      status: ReleaseNoteStatus;
      revision: number;
      version: number;
      doc_number: string | null;
      release_order_ref: string | null;
      customer_id: string | null;
      buyer_name: string;
      buyer_address: string | null;
      depot_name: string;
      depot_attention: string | null;
      issue_date: string;
      valid_until: string | null;
      truck_id: string | null;
      truck_reg: string;
      trailer_reg: string | null;
      transporter_name: string | null;
      driver_id: string | null;
      driver_name: string;
      driver_id_number: string | null;
      driver_phone: string | null;
      total_quantity: string;
      notes: string | null;
      sign_mode: SignMode;
      signatory_id: string | null;
      signatory_name: string | null;
      apply_stamp: boolean;
      letterhead: Record<string, string | null> | null;
      authority: {
        signMode: SignMode;
        signatory: {
          signatoryId: string;
          name: string;
          title: string | null;
          signatureJpegBase64: string | null;
        } | null;
        stamp: { stampJpegBase64: string | null } | null;
      } | null;
      void_reason: string | null;
    }>(sql`
      select n.id, n.status, n.revision, n.version, n.doc_number, n.release_order_ref, n.customer_id,
             n.buyer_name, n.buyer_address, n.depot_name, n.depot_attention, n.issue_date::text as issue_date,
             n.valid_until::text as valid_until, n.truck_id, n.truck_reg, n.trailer_reg, n.transporter_name,
             n.driver_id, n.driver_name, n.driver_id_number, n.driver_phone,
             n.total_quantity::text as total_quantity, n.notes, n.sign_mode, n.signatory_id,
             s.full_name as signatory_name, n.apply_stamp, n.letterhead, n.authority, n.void_reason
      from app.release_notes n
      left join app.release_note_signatories s
        on s.tenant_id = n.tenant_id and s.id = n.signatory_id
      where n.tenant_id = ${context.tenantId} and n.legal_entity_id = ${context.legalEntityId}
        and n.id = ${input.documentId}
    `);
    const doc = docs[0];
    if (!doc) throw new AppError('NOT_FOUND', 'The release note was not found');
    const lines = await transaction.execute<{
      line_no: number;
      product_id: string | null;
      description: string;
      s_ord_number: string;
      quantity: string;
      unit_label: string;
    }>(sql`
      select line_no, product_id, description, s_ord_number, quantity::text as quantity, unit_label
      from app.release_note_lines
      where tenant_id = ${context.tenantId} and document_id = ${doc.id} and revision = ${doc.revision}
      order by line_no
    `);
    const withPictures = options.withPictures === true;
    const authority: ReleaseNoteAuthority | null = doc.authority
      ? {
          signMode: doc.authority.signMode,
          signatory: doc.authority.signatory
            ? {
                ...doc.authority.signatory,
                signatureJpegBase64: withPictures
                  ? doc.authority.signatory.signatureJpegBase64
                  : null,
              }
            : null,
          stamp: doc.authority.stamp
            ? { stampJpegBase64: withPictures ? doc.authority.stamp.stampJpegBase64 : null }
            : null,
        }
      : null;
    return {
      id: doc.id,
      status: doc.status,
      docNumber: doc.doc_number,
      releaseOrderRef: doc.release_order_ref,
      buyerName: doc.buyer_name,
      depotName: doc.depot_name,
      truckReg: doc.truck_reg,
      driverName: doc.driver_name,
      issueDate: doc.issue_date,
      totalQuantity: doc.total_quantity,
      version: Number(doc.version),
      revision: Number(doc.revision),
      customerId: doc.customer_id,
      buyerAddress: doc.buyer_address,
      depotAttention: doc.depot_attention,
      validUntil: doc.valid_until,
      truckId: doc.truck_id,
      trailerReg: doc.trailer_reg,
      transporterName: doc.transporter_name,
      driverId: doc.driver_id,
      driverIdNumber: doc.driver_id_number,
      driverPhone: doc.driver_phone,
      notes: doc.notes,
      signMode: doc.sign_mode,
      signatoryId: doc.signatory_id,
      signatoryName: doc.signatory_name,
      applyStamp: doc.apply_stamp,
      letterhead: doc.letterhead,
      authority,
      voidReason: doc.void_reason,
      lines: lines.map((line) => ({
        lineNo: Number(line.line_no),
        productId: line.product_id,
        description: line.description,
        sOrdNumber: line.s_ord_number,
        quantity: line.quantity,
        unitLabel: line.unit_label,
      })),
    };
  });
}

export type ReleaseNoteTruckRow = {
  truckId: string;
  truckReg: string;
  trailerReg: string | null;
  transporterName: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  version: number;
};
export type ReleaseNoteDriverRow = {
  driverId: string;
  fullName: string;
  idNumber: string | null;
  phone: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  version: number;
};
export type ReleaseNoteSignatoryRow = {
  signatoryId: string;
  fullName: string;
  jobTitle: string | null;
  hasSignature: boolean;
  allowedAt: string | null;
  /** The picture, for the owner who manages signatures only. */
  signatureJpegBase64: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  version: number;
};
export type ReleaseNoteSettingsView = {
  settingsId: string | null;
  version: number | null;
  numberPrefix: string;
  hasStamp: boolean;
  stampAllowedAt: string | null;
  /** The picture, for the owner who manages the stamp only. */
  stampJpegBase64: string | null;
};
export type ReleaseNoteRegister = {
  trucks: ReleaseNoteTruckRow[];
  drivers: ReleaseNoteDriverRow[];
  signatories: ReleaseNoteSignatoryRow[];
  settings: ReleaseNoteSettingsView;
};

export type ReleaseNoteCapabilities = {
  create: boolean;
  issue: boolean;
  void: boolean;
  manageTrucks: boolean;
  /** May put the stored stamp and a stored signature on a note. */
  sign: boolean;
  /** Owner: may load or change the stamp and stored signatures. */
  manageAuthority: boolean;
};

export async function getReleaseNoteCapabilitiesFromRequest(
  request: Request,
  rawInput: unknown,
  actor?: AuthenticatedActorContext,
): Promise<ReleaseNoteCapabilities> {
  const input = releaseNoteScopeQuerySchema.parse(rawInput);
  const context = await readReleaseNoteContext(request, input, actor);
  const may = (permissionCode: Parameters<typeof isPermissionGranted>[0]['permissionCode']) =>
    isPermissionGranted({
      actor: context.authority.authorization,
      permissionCode,
      requestedScope: context.scope,
    });
  return {
    create: may('release_note.create'),
    issue: may('release_note.issue'),
    void: may('release_note.void'),
    manageTrucks: may('release_note.truck.manage'),
    sign: may('release_note.sign'),
    manageAuthority: may('release_note.authority.manage'),
  };
}

/** Saved trucks, drivers, signers and the stamp status. Pictures only reach the owner. */
export async function getReleaseNoteRegisterFromRequest(
  request: Request,
  rawInput: unknown,
  actor?: AuthenticatedActorContext,
): Promise<ReleaseNoteRegister> {
  const input = releaseNoteScopeQuerySchema.parse(rawInput);
  const context = await readReleaseNoteContext(request, input, actor);
  const owner = isPermissionGranted({
    actor: context.authority.authorization,
    permissionCode: 'release_note.authority.manage',
    requestedScope: context.scope,
  });
  return withTenantTransaction(context.authority.transaction, async (transaction) => {
    const scope = sql`tenant_id = ${context.tenantId} and legal_entity_id = ${context.legalEntityId}`;
    const trucks = await transaction.execute<{
      id: string;
      truck_reg: string;
      trailer_reg: string | null;
      transporter_name: string | null;
      status: 'ACTIVE' | 'INACTIVE';
      version: number;
    }>(sql`
      select id, truck_reg, trailer_reg, transporter_name, status, version
      from app.release_note_trucks where ${scope} order by truck_reg limit 500
    `);
    const drivers = await transaction.execute<{
      id: string;
      full_name: string;
      id_number: string | null;
      phone: string | null;
      status: 'ACTIVE' | 'INACTIVE';
      version: number;
    }>(sql`
      select id, full_name, id_number, phone, status, version
      from app.release_note_drivers where ${scope} order by full_name limit 500
    `);
    const signatories = await transaction.execute<{
      id: string;
      full_name: string;
      job_title: string | null;
      has_signature: boolean;
      allowed_at: string | null;
      signature_jpeg_base64: string | null;
      status: 'ACTIVE' | 'INACTIVE';
      version: number;
    }>(sql`
      select id, full_name, job_title, (signature_jpeg_base64 is not null) as has_signature,
             signature_authorised_at::text as allowed_at,
             ${owner ? sql`signature_jpeg_base64` : sql`null::text`} as signature_jpeg_base64, status, version
      from app.release_note_signatories where ${scope} order by full_name limit 200
    `);
    const settings = await transaction.execute<{
      id: string;
      version: number;
      number_prefix: string;
      has_stamp: boolean;
      allowed_at: string | null;
      stamp_jpeg_base64: string | null;
    }>(sql`
      select id, version, number_prefix, (stamp_jpeg_base64 is not null) as has_stamp,
             stamp_authorised_at::text as allowed_at,
             ${owner ? sql`stamp_jpeg_base64` : sql`null::text`} as stamp_jpeg_base64
      from app.release_note_settings where ${scope}
    `);
    const row = settings[0];
    return {
      trucks: trucks.map((t) => ({
        truckId: t.id,
        truckReg: t.truck_reg,
        trailerReg: t.trailer_reg,
        transporterName: t.transporter_name,
        status: t.status,
        version: Number(t.version),
      })),
      drivers: drivers.map((d) => ({
        driverId: d.id,
        fullName: d.full_name,
        idNumber: d.id_number,
        phone: d.phone,
        status: d.status,
        version: Number(d.version),
      })),
      signatories: signatories.map((s) => ({
        signatoryId: s.id,
        fullName: s.full_name,
        jobTitle: s.job_title,
        hasSignature: s.has_signature === true,
        allowedAt: s.allowed_at,
        signatureJpegBase64: s.signature_jpeg_base64,
        status: s.status,
        version: Number(s.version),
      })),
      settings: {
        settingsId: row?.id ?? null,
        version: row ? Number(row.version) : null,
        numberPrefix: row?.number_prefix ?? 'RN',
        hasStamp: row?.has_stamp === true,
        stampAllowedAt: row?.allowed_at ?? null,
        stampJpegBase64: row?.stamp_jpeg_base64 ?? null,
      },
    };
  });
}

export type ReleaseNoteFuelOption = {
  productId: string;
  name: string;
  unit: 'LITRES' | 'KILOGRAMS';
};

/** Fuels the company sells and its saved customers, as pick-lists for the form. No prices. */
export async function getReleaseNoteChoicesFromRequest(
  request: Request,
  rawInput: unknown,
  actor?: AuthenticatedActorContext,
): Promise<{ fuels: ReleaseNoteFuelOption[]; customers: { customerId: string; name: string }[] }> {
  const input = releaseNoteScopeQuerySchema.parse(rawInput);
  const context = await readReleaseNoteContext(request, input, actor);
  return withTenantTransaction(context.authority.transaction, async (transaction) => {
    const fuels = await transaction.execute<{
      id: string;
      name: string;
      unit: 'LITRES' | 'KILOGRAMS';
    }>(sql`
      select id, name, unit from app.products
      where tenant_id = ${context.tenantId} and status = 'ACTIVE' order by name
    `);
    const customers = await transaction.execute<{ id: string; display_name: string }>(sql`
      select id, display_name from app.customers
      where tenant_id = ${context.tenantId} and legal_entity_id = ${context.legalEntityId}
        and status = 'ACTIVE'
      order by display_name limit 500
    `);
    return {
      fuels: fuels.map((f) => ({ productId: f.id, name: f.name, unit: f.unit })),
      customers: customers.map((c) => ({ customerId: c.id, name: c.display_name })),
    };
  });
}

export type ReleaseNoteLetterhead = {
  displayName: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  taxLabel: string;
  taxNumber: string | null;
  tin: string | null;
  registrationNumber: string | null;
  footer: string | null;
  logoJpegBase64: string | null;
  brandColour: string | null;
};

/** The company letterhead as it is now (a draft preview), or `null` until it is set up. */
export async function getReleaseNoteLetterheadFromRequest(
  request: Request,
  rawInput: unknown,
  actor?: AuthenticatedActorContext,
): Promise<ReleaseNoteLetterhead | null> {
  const input = releaseNoteScopeQuerySchema.parse(rawInput);
  const context = await readReleaseNoteContext(request, input, actor);
  return withTenantTransaction(context.authority.transaction, async (transaction) => {
    const rows = await transaction.execute<{
      display_name: string;
      address: string | null;
      phone: string | null;
      email: string | null;
      tax_label: string;
      tax_number: string | null;
      tin: string | null;
      registration_number: string | null;
      footer: string | null;
      logo_jpeg_base64: string | null;
      brand_colour: string | null;
    }>(sql`
      select display_name, address, phone, email, tax_label, tax_number, tin, registration_number,
             footer, logo_jpeg_base64, brand_colour
      from app.sales_doc_profiles
      where tenant_id = ${context.tenantId} and legal_entity_id = ${context.legalEntityId}
    `);
    const row = rows[0];
    if (!row) return null;
    return {
      displayName: row.display_name,
      address: row.address,
      phone: row.phone,
      email: row.email,
      taxLabel: row.tax_label,
      taxNumber: row.tax_number,
      tin: row.tin,
      registrationNumber: row.registration_number,
      footer: row.footer,
      logoJpegBase64: row.logo_jpeg_base64,
      brandColour: row.brand_colour,
    };
  });
}
