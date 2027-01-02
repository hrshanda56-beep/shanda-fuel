import 'server-only';

import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { authorize, isPermissionGranted } from '../../platform/security/permissions';
import { withTenantTransaction } from '../../platform/db/transaction';
import { AppError } from '../../platform/errors';
import { organisationProfile } from '../sales-documents/organisation-profile';
import type { AuthenticatedActorContext } from '../identity';
import { resolveSalesDocumentReadContext } from '../sales-documents/read-context';
import type { ReleaseNoteContext } from './application';
import type { ReleaseNoteStatus, SignMode } from './contracts';
import { signatureBlockers } from './domain';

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
  /** How many lines still have no S-ORD number (only ever above zero on a draft). */
  missingSOrdCount: number;
  version: number;
  /** How many products on this note still have no S-ORD number (only drafts can have any). */
  missingSOrd: number;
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
      missing_sord: string | number;
    }>(sql`
      -- Every draft is always listed, however many newer notes there are; the limit only trims
      -- issued and cancelled notes, so a draft left hanging never drops off the screen.
      with scoped as (
        select n.*, (
          select count(*) from app.release_note_lines l
          where l.tenant_id = n.tenant_id and l.document_id = n.id and l.revision = n.revision
            and btrim(l.s_ord_number) = ''
        )::text as missing_sord
        from app.release_notes n
        where n.tenant_id = ${context.tenantId} and n.legal_entity_id = ${context.legalEntityId}
          and n.status <> 'DISCARDED'
          ${input.status ? sql`and n.status = ${input.status}` : sql``}
      ), kept as (
        (select * from scoped where status = 'DRAFT' order by created_at desc limit 500)
        union all
        (select * from scoped where status <> 'DRAFT' order by created_at desc limit ${input.limit})
      )
      select id, status, doc_number, release_order_ref, buyer_name, depot_name, truck_reg, driver_name,
             issue_date::text as issue_date, total_quantity::text as total_quantity, missing_sord, version
      from kept
      order by created_at desc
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
      missingSOrdCount: Number(row.missing_sord),
      version: Number(row.version),
      missingSOrd: Number(row.missing_sord),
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
export type ReleaseNoteSigner = {
  signatoryId: string;
  name: string;
  title: string | null;
  contactNumber?: string | null;
  signatureJpegBase64: string | null;
};
/** A signer as shown on screen: the picture is kept only for the PDF copy. */
function stripPicture(
  signer: ReleaseNoteSigner | null | undefined,
  withPictures: boolean,
): ReleaseNoteSigner | null {
  if (!signer) return null;
  return { ...signer, signatureJpegBase64: withPictures ? signer.signatureJpegBase64 : null };
}

export type ReleaseNoteAuthority = {
  signMode: SignMode;
  signatory: ReleaseNoteSigner | null;
  /** The further signers, when the note carries more than one signature. */
  signatory2?: ReleaseNoteSigner | null;
  signatory3?: ReleaseNoteSigner | null;
  signatory4?: ReleaseNoteSigner | null;
  stamp: { stampJpegBase64: string | null } | null;
};

export type BoardMemberRow = { name: string; role: string | null; email: string | null };

export type ReleaseNoteDetail = Omit<ReleaseNoteListRow, 'missingSOrdCount' | 'missingSOrd'> & {
  revision: number;
  customerId: string | null;
  buyerAddress: string | null;
  depotId: string | null;
  depotAttention: string | null;
  /** Print the company letterhead (logo, details, board band). */
  showLetterhead: boolean;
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
  signatory2Id?: string | null;
  signatory2Name?: string | null;
  signatory3Id?: string | null;
  signatory3Name?: string | null;
  signatory4Id?: string | null;
  signatory4Name?: string | null;
  /** On a draft: whether each signer has approved their signature. */
  signatureApprovals?: { first: boolean; second: boolean; third: boolean; fourth: boolean };
  /** On a draft: which signature slots are the person viewing's own, so they can approve them. */
  mySignerSlots?: (1 | 2 | 3 | 4)[];
  /**
   * On a draft with stored signatures: what would stop the person viewing from issuing it now. It uses the
   * same rule as the issue step, so the owner's own signature never shows as waiting.
   */
  issueBlockers?: string[];
  /** On a draft: the fuels that still have no S-ORD number. The note cannot be issued until it is empty. */
  missingSOrd: string[];
  applyStamp: boolean;
  letterhead: Record<string, string | null> | null;
  /** The board list printed as a footer band; empty until the company sets one up. */
  boardMembers: BoardMemberRow[];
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
  const me = context.authority.membership.membershipId;
  return withTenantTransaction(context.authority.transaction, async (transaction) => {
    const docs = await transaction.execute<{
      id: string;
      status: ReleaseNoteStatus;
      revision: number;
      version: number;
      doc_number: string | null;
      release_order_ref: string | null;
      customer_id: string | null;
      buyer_name: string | null;
      buyer_address: string | null;
      depot_id: string | null;
      depot_name: string;
      depot_attention: string | null;
      show_letterhead: boolean;
      board_members: BoardMemberRow[] | null;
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
      signatory2_id: string | null;
      signatory2_name: string | null;
      signatory3_id: string | null;
      signatory3_name: string | null;
      signatory4_id: string | null;
      signatory4_name: string | null;
      sig1_approved_by: string | null;
      sig2_approved_by: string | null;
      sig3_approved_by: string | null;
      sig4_approved_by: string | null;
      s1_membership: string | null;
      s2_membership: string | null;
      s3_membership: string | null;
      s4_membership: string | null;
      apply_stamp: boolean;
      letterhead: Record<string, string | null> | null;
      authority: {
        signMode: SignMode;
        signatory: ReleaseNoteSigner | null;
        signatory2?: ReleaseNoteSigner | null;
        signatory3?: ReleaseNoteSigner | null;
        signatory4?: ReleaseNoteSigner | null;
        stamp: { stampJpegBase64: string | null } | null;
      } | null;
      void_reason: string | null;
    }>(sql`
      select n.id, n.status, n.revision, n.version, n.doc_number, n.release_order_ref, n.customer_id,
             n.buyer_name, n.buyer_address, n.depot_id, n.depot_name, n.depot_attention,
             n.show_letterhead, n.board_members, n.issue_date::text as issue_date,
             n.valid_until::text as valid_until, n.truck_id, n.truck_reg, n.trailer_reg, n.transporter_name,
             n.driver_id, n.driver_name, n.driver_id_number, n.driver_phone,
             n.total_quantity::text as total_quantity, n.notes, n.sign_mode, n.signatory_id,
             s.full_name as signatory_name, n.signatory2_id, s2.full_name as signatory2_name,
             n.signatory3_id, s3.full_name as signatory3_name,
             n.signatory4_id, s4.full_name as signatory4_name,
             n.sig1_approved_by, n.sig2_approved_by, n.sig3_approved_by, n.sig4_approved_by,
             s.membership_id as s1_membership, s2.membership_id as s2_membership,
             s3.membership_id as s3_membership, s4.membership_id as s4_membership,
             n.apply_stamp, n.letterhead, n.authority, n.void_reason
      from app.release_notes n
      left join app.release_note_signatories s
        on s.tenant_id = n.tenant_id and s.id = n.signatory_id
      left join app.release_note_signatories s2
        on s2.tenant_id = n.tenant_id and s2.id = n.signatory2_id
      left join app.release_note_signatories s3
        on s3.tenant_id = n.tenant_id and s3.id = n.signatory3_id
      left join app.release_note_signatories s4
        on s4.tenant_id = n.tenant_id and s4.id = n.signatory4_id
      where n.tenant_id = ${context.tenantId} and n.legal_entity_id = ${context.legalEntityId}
        and n.id = ${input.documentId} and n.status <> 'DISCARDED'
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
    // A draft shows the company's current board list; an issued note shows the one frozen at issue.
    let boardMembers: BoardMemberRow[] = doc.board_members ?? [];
    if (doc.status === 'DRAFT') {
      const live = await transaction.execute<{ board_members: BoardMemberRow[] }>(sql`
        select coalesce(board_members, '[]'::jsonb) as board_members from app.release_note_settings
        where tenant_id = ${context.tenantId} and legal_entity_id = ${context.legalEntityId}
      `);
      boardMembers = live[0]?.board_members ?? [];
    }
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
          signatory2: stripPicture(doc.authority.signatory2, withPictures),
          signatory3: stripPicture(doc.authority.signatory3, withPictures),
          signatory4: stripPicture(doc.authority.signatory4, withPictures),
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
      buyerName: doc.buyer_name ?? '',
      depotName: doc.depot_name,
      truckReg: doc.truck_reg,
      driverName: doc.driver_name,
      issueDate: doc.issue_date,
      totalQuantity: doc.total_quantity,
      version: Number(doc.version),
      revision: Number(doc.revision),
      customerId: doc.customer_id,
      buyerAddress: doc.buyer_address,
      depotId: doc.depot_id,
      depotAttention: doc.depot_attention,
      showLetterhead: doc.show_letterhead,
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
      signatory2Id: doc.signatory2_id,
      signatory2Name: doc.signatory2_name,
      signatory3Id: doc.signatory3_id,
      signatory3Name: doc.signatory3_name,
      signatory4Id: doc.signatory4_id,
      signatory4Name: doc.signatory4_name,
      signatureApprovals: {
        first: doc.sig1_approved_by !== null && doc.sig1_approved_by === doc.s1_membership,
        second: doc.sig2_approved_by !== null && doc.sig2_approved_by === doc.s2_membership,
        third: doc.sig3_approved_by !== null && doc.sig3_approved_by === doc.s3_membership,
        fourth: doc.sig4_approved_by !== null && doc.sig4_approved_by === doc.s4_membership,
      },
      issueBlockers:
        doc.status === 'DRAFT' && doc.sign_mode === 'STORED'
          ? signatureBlockers({
              slots: [
                {
                  slot: 1 as const,
                  id: doc.signatory_id,
                  name: doc.signatory_name,
                  m: doc.s1_membership,
                  by: doc.sig1_approved_by,
                },
                {
                  slot: 2 as const,
                  id: doc.signatory2_id,
                  name: doc.signatory2_name,
                  m: doc.s2_membership,
                  by: doc.sig2_approved_by,
                },
                {
                  slot: 3 as const,
                  id: doc.signatory3_id,
                  name: doc.signatory3_name,
                  m: doc.s3_membership,
                  by: doc.sig3_approved_by,
                },
                {
                  slot: 4 as const,
                  id: doc.signatory4_id,
                  name: doc.signatory4_name,
                  m: doc.s4_membership,
                  by: doc.sig4_approved_by,
                },
              ].flatMap((entry) =>
                entry.id
                  ? [
                      {
                        slot: entry.slot,
                        name: entry.name ?? `Signer ${entry.slot}`,
                        membershipId: entry.m,
                        approvedBy: entry.by,
                      },
                    ]
                  : [],
              ),
              actorMembershipId: me,
              issuerIsOwner: isPermissionGranted({
                actor: context.authority.authorization,
                permissionCode: 'release_note.authority.manage',
                requestedScope: context.scope,
              }),
            })
          : [],
      missingSOrd:
        doc.status === 'DRAFT'
          ? lines
              .filter((line) => line.s_ord_number.trim() === '')
              .map((line) => line.description.trim() || 'a product')
          : [],
      mySignerSlots: [
        ...(doc.s1_membership === me ? [1 as const] : []),
        ...(doc.s2_membership === me ? [2 as const] : []),
        ...(doc.s3_membership === me ? [3 as const] : []),
        ...(doc.s4_membership === me ? [4 as const] : []),
      ],
      applyStamp: doc.apply_stamp,
      letterhead: doc.letterhead,
      boardMembers: doc.show_letterhead ? boardMembers : [],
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
export type ReleaseNoteDepotRow = {
  depotId: string;
  name: string;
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
  contactNumber: string | null;
  /** The login this person signs in with (so they can approve their own signature). */
  membershipId: string | null;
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
  /** The "Attention" line pre-filled on each new note. */
  defaultAttention: string | null;
  boardMembers: BoardMemberRow[];
  hasStamp: boolean;
  stampAllowedAt: string | null;
  /** The picture, for the owner who manages the stamp only. */
  stampJpegBase64: string | null;
};
export type ReleaseNoteRegister = {
  trucks: ReleaseNoteTruckRow[];
  /** Names of the saved suppliers who carry fuel, to pick a truck's owner from. */
  transporters: string[];
  depots: ReleaseNoteDepotRow[];
  drivers: ReleaseNoteDriverRow[];
  signatories: ReleaseNoteSignatoryRow[];
  /** Staff who could be linked to a signer. Owners only; empty for everyone else. */
  logins: { membershipId: string; name: string }[];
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
    const transporters = await transaction.execute<{ legal_name: string }>(sql`
      select legal_name from app.suppliers
      where tenant_id = ${context.tenantId} and status = 'ACTIVE' and provides_transport
      order by legal_name limit 500
    `);
    const depots = await transaction.execute<{
      id: string;
      name: string;
      status: 'ACTIVE' | 'INACTIVE';
      version: number;
    }>(sql`
      select id, name, status, version from app.release_note_depots
      where ${scope} order by name limit 200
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
      contact_number: string | null;
      membership_id: string | null;
      has_signature: boolean;
      allowed_at: string | null;
      signature_jpeg_base64: string | null;
      status: 'ACTIVE' | 'INACTIVE';
      version: number;
    }>(sql`
      select id, full_name, job_title, contact_number, membership_id,
             (signature_jpeg_base64 is not null) as has_signature,
             signature_authorised_at::text as allowed_at,
             ${owner ? sql`signature_jpeg_base64` : sql`null::text`} as signature_jpeg_base64, status, version
      from app.release_note_signatories where ${scope} order by full_name limit 200
    `);
    const logins = owner
      ? await transaction.execute<{ id: string; name: string }>(sql`
          select m.id, u.name
          from app.memberships m join app.users u on u.id = m.identity_id
          where m.tenant_id = ${context.tenantId} and m.removed_at is null and m.status = 'ACTIVE'
          order by u.name limit 300
        `)
      : [];
    const settings = await transaction.execute<{
      id: string;
      version: number;
      number_prefix: string;
      default_attention: string | null;
      board_members: BoardMemberRow[];
      has_stamp: boolean;
      allowed_at: string | null;
      stamp_jpeg_base64: string | null;
    }>(sql`
      select id, version, number_prefix, default_attention,
             coalesce(board_members, '[]'::jsonb) as board_members,
             (stamp_jpeg_base64 is not null) as has_stamp,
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
      transporters: transporters.map((row) => row.legal_name),
      depots: depots.map((d) => ({
        depotId: d.id,
        name: d.name,
        status: d.status,
        version: Number(d.version),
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
        contactNumber: s.contact_number,
        membershipId: s.membership_id,
        hasSignature: s.has_signature === true,
        allowedAt: s.allowed_at,
        signatureJpegBase64: s.signature_jpeg_base64,
        status: s.status,
        version: Number(s.version),
      })),
      logins: logins.map((l) => ({ membershipId: l.id, name: l.name })),
      settings: {
        settingsId: row?.id ?? null,
        version: row ? Number(row.version) : null,
        numberPrefix: row?.number_prefix ?? 'RN',
        defaultAttention: row?.default_attention ?? null,
        boardMembers: row?.board_members ?? [],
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
    const row =
      rows[0] ?? (await organisationProfile(transaction, context.tenantId, context.legalEntityId));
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
