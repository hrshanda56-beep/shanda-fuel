import { z } from 'zod';
import { PHONE_MESSAGE, isValidPhone } from '../../platform/validation/phone';
import type { PermissionCode } from '../../platform/security/permissions';
import { rateSchema, shortsSchema } from '../deliveries/transport';

export const RELEASE_NOTE_PERMISSION_CODES = [
  'release_note.view',
  'release_note.create',
  'release_note.issue',
  'release_note.void',
  'release_note.truck.manage',
  'release_note.sign',
  'release_note.authority.manage',
] as const satisfies readonly PermissionCode[];

const uuid = z.string().uuid();
/** Exact decimal strings only: JSON numbers are rejected so no value passes through a float. */
const decimal = (decimals: number) =>
  z
    .string()
    .min(1)
    .max(30)
    .regex(
      new RegExp(`^\\d+(?:\\.\\d{1,${decimals}})?$`),
      `An exact decimal string with at most ${decimals} decimals is required`,
    );
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'A YYYY-MM-DD date is required');
const version = z.number().int().nonnegative();
const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  text(max)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional();
const optionalPhone = optionalText(40).refine(
  (value) => value == null || isValidPhone(value),
  PHONE_MESSAGE,
);
const prefix = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{1,10}$/, '1 to 10 letters, numbers or dashes');
/** A small JPEG (the screen shrinks it first), as base64. */
const jpegBase64 = z
  .string()
  .max(300000)
  .regex(/^\/9j\/[A-Za-z0-9+/]+=*$/, 'The picture must be a JPEG');

export const RELEASE_NOTE_STATUSES = ['DRAFT', 'ISSUED', 'VOIDED'] as const;
export type ReleaseNoteStatus = (typeof RELEASE_NOTE_STATUSES)[number];
export const SIGN_MODES = ['HAND', 'STORED'] as const;
export type SignMode = (typeof SIGN_MODES)[number];

export const MAX_RELEASE_NOTE_LINES = 12;

export const releaseNoteLineSchema = z.object({
  /** A fuel from the system, when the line is one. Its name is copied into the description. */
  productId: uuid.nullable().optional(),
  description: text(300).min(1),
  /** The release order (S-ORD) this quantity is taken from. It may be blank on a draft; issuing needs it. */
  sOrdNumber: text(40).default(''),
  quantity: decimal(3).refine((value) => Number(value) > 0, 'Quantity must be more than zero'),
  unitLabel: text(20).min(1).default('Litres'),
});
export type ReleaseNoteLineInput = z.infer<typeof releaseNoteLineSchema>;

export const MAX_BOARD_MEMBERS = 9;
export const boardMemberSchema = z.object({
  name: text(120).min(1),
  role: optionalText(120),
  email: text(200)
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email address')
    .or(z.literal(''))
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional(),
});
export type BoardMemberInput = z.infer<typeof boardMemberSchema>;

export const saveReleaseNoteSettingsSchema = z.object({
  commandType: z.literal('SaveReleaseNoteSettings'),
  tenantId: uuid,
  legalEntityId: uuid,
  expectedVersion: version.optional(),
  numberPrefix: prefix.default('RN'),
  /** The "Attention" line pre-filled on each new note. Leave out to keep; empty clears it. */
  defaultAttention: optionalText(200),
  /** Printed at the foot of the letterhead. Leave out to keep; a list replaces it. */
  boardMembers: z.array(boardMemberSchema).max(MAX_BOARD_MEMBERS).optional(),
});

/** Owner only. `null` removes the stamp; loading one records who allowed it and when. */
export const setReleaseNoteStampSchema = z.object({
  commandType: z.literal('SetReleaseNoteStamp'),
  tenantId: uuid,
  legalEntityId: uuid,
  expectedVersion: version.optional(),
  stampJpegBase64: jpegBase64.nullable(),
});

/** Owner only. A person who may sign release notes, with an optional stored signature. */
export const saveReleaseNoteSignatorySchema = z.object({
  commandType: z.literal('SaveReleaseNoteSignatory'),
  tenantId: uuid,
  legalEntityId: uuid,
  signatoryId: uuid.optional(),
  expectedVersion: version.optional(),
  fullName: text(120).min(1),
  jobTitle: optionalText(120),
  /** Printed under this person's signature as "Authorised signatory contact". Leave out to keep. */
  contactNumber: optionalPhone,
  /** The login this person signs in with, so they can approve their own signature. Leave out to keep. */
  membershipId: uuid.nullable().optional(),
  /** Leave out to keep what is stored; `null` removes the signature. */
  signatureJpegBase64: jpegBase64.nullable().optional(),
  status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
});

export const saveReleaseNoteTruckSchema = z.object({
  commandType: z.literal('SaveReleaseNoteTruck'),
  tenantId: uuid,
  legalEntityId: uuid,
  truckId: uuid.optional(),
  expectedVersion: version.optional(),
  truckReg: text(30).min(1),
  trailerReg: optionalText(30),
  transporterName: optionalText(120),
  status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
});

/** A depot fuel is collected from, such as Msasa or Feruka. */
export const saveReleaseNoteDepotSchema = z.object({
  commandType: z.literal('SaveReleaseNoteDepot'),
  tenantId: uuid,
  legalEntityId: uuid,
  depotId: uuid.optional(),
  expectedVersion: version.optional(),
  name: text(200).min(1),
  status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
});

/** One tap in setup: adds Msasa and Feruka when they are not there yet. */
export const seedReleaseNoteDepotsSchema = z.object({
  commandType: z.literal('SeedReleaseNoteDepots'),
  tenantId: uuid,
  legalEntityId: uuid,
});

export const saveReleaseNoteDriverSchema = z.object({
  commandType: z.literal('SaveReleaseNoteDriver'),
  tenantId: uuid,
  legalEntityId: uuid,
  driverId: uuid.optional(),
  expectedVersion: version.optional(),
  fullName: text(120).min(1),
  idNumber: optionalText(40),
  phone: optionalPhone,
  status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
});

export const saveReleaseNoteDraftSchema = z.object({
  commandType: z.literal('SaveReleaseNoteDraft'),
  tenantId: uuid,
  legalEntityId: uuid,
  /** Omit to start a new draft. */
  documentId: uuid.optional(),
  expectedVersion: version.optional(),
  /** The company's own release-order number, such as T-00545. Separate from our note number. */
  releaseOrderRef: optionalText(60),
  customerId: uuid.nullable().optional(),
  /** Old notes only: the buyer is no longer asked for. */
  buyerName: optionalText(200),
  buyerAddress: optionalText(500),
  /** A saved depot, or leave out and type the name (the "Other" choice). */
  depotId: uuid.nullable().optional(),
  depotName: text(200).min(1),
  /** The "Attention" line: who at the depot the note is addressed to. */
  depotAttention: optionalText(200),
  /** Save a typed depot so it can be picked next time. */
  rememberDepot: z.boolean().default(false),
  /** Print the company letterhead (logo, details, board band). On unless switched off. */
  showLetterhead: z.boolean().default(true),
  issueDate: date,
  validUntil: date.nullable().optional(),
  /** A saved truck, or leave out and type the registration. */
  truckId: uuid.nullable().optional(),
  truckReg: text(30).min(1),
  trailerReg: optionalText(30),
  transporterName: optionalText(120),
  driverId: uuid.nullable().optional(),
  driverName: text(120).min(1),
  driverIdNumber: optionalText(40),
  driverPhone: optionalPhone,
  /** Save a typed truck or driver so it can be picked next time. */
  rememberTruck: z.boolean().default(true),
  rememberDriver: z.boolean().default(true),
  notes: optionalText(2000),
  /** HAND leaves blank signature lines to sign on paper; STORED uses a signatory's stored signature. */
  signMode: z.enum(SIGN_MODES).default('HAND'),
  signatoryId: uuid.nullable().optional(),
  /** Further signers (up to four in all). Each approves their own signature before the note is issued. */
  signatory2Id: uuid.nullable().optional(),
  signatory3Id: uuid.nullable().optional(),
  signatory4Id: uuid.nullable().optional(),
  applyStamp: z.boolean().default(false),
  lines: z.array(releaseNoteLineSchema).min(1).max(MAX_RELEASE_NOTE_LINES),
});

/** A signer approves (or withdraws) their own signature on a draft, in their own login. */
export const approveReleaseNoteSignatureSchema = z.object({
  commandType: z.literal('ApproveReleaseNoteSignature'),
  tenantId: uuid,
  legalEntityId: uuid,
  documentId: uuid,
  approve: z.boolean().default(true),
});

export const issueReleaseNoteSchema = z.object({
  commandType: z.literal('IssueReleaseNote'),
  tenantId: uuid,
  legalEntityId: uuid,
  documentId: uuid,
  expectedVersion: version,
  // The date the note carries and takes its number year from. Left out, the draft's own date stays.
  issueDate: date.optional(),
});

/** Removes a draft that is no longer wanted. Nothing is deleted; it just leaves the lists. */
export const discardReleaseNoteDraftSchema = z.object({
  commandType: z.literal('DiscardReleaseNoteDraft'),
  tenantId: uuid,
  legalEntityId: uuid,
  documentId: uuid,
  expectedVersion: version,
});

export const voidReleaseNoteSchema = z.object({
  commandType: z.literal('VoidReleaseNote'),
  tenantId: uuid,
  legalEntityId: uuid,
  documentId: uuid,
  expectedVersion: version,
  reason: text(500).min(1),
});

/** NOIC memos: quantities are in cubic metres, exactly as the letter shows them. */
export const MAX_NOIC_MEMO_LINES = 20;

/** Up to nine digits before the point: far above any real load, and safe for the database column. */
const cubicMetres = decimal(3).refine(
  (value) => /^\d{1,9}(\.|$)/.test(value),
  'Number is too large',
);

export const noicMemoLineSchema = z.object({
  lineDate: date,
  supplierId: uuid.nullable().optional(),
  supplierName: text(200).min(1, 'Enter the supplier'),
  releaseRef: text(60).min(1, 'Enter the release ref'),
  productId: uuid.nullable().optional(),
  fuelType: text(100).min(1, 'Choose the fuel type'),
  currentBalanceM3: cubicMetres,
  quantityM3: cubicMetres.refine((value) => Number(value) > 0, 'Quantity must be more than zero'),
  location: text(100).min(1, 'Enter the location'),
});
export type NoicMemoLineInput = z.infer<typeof noicMemoLineSchema>;

export const saveNoicMemoSchema = z.object({
  commandType: z.literal('SaveNoicMemo'),
  tenantId: uuid,
  legalEntityId: uuid,
  memoDate: date,
  attention: text(200).min(1).default('NOIC TEAM'),
  lines: z.array(noicMemoLineSchema).min(1).max(MAX_NOIC_MEMO_LINES),
});

export const cancelNoicMemoSchema = z.object({
  commandType: z.literal('CancelNoicMemo'),
  tenantId: uuid,
  legalEntityId: uuid,
  memoId: uuid,
  expectedVersion: version,
  reason: text(500).min(1, 'Say why the memo is cancelled'),
});

/** NOIC's reply to a memo line: the S-ORD number and the litres it holds. */
export const recordNoicSordSchema = z.object({
  commandType: z.literal('RecordNoicSord'),
  tenantId: uuid,
  legalEntityId: uuid,
  memoLineId: uuid,
  sordNumber: text(40).min(1, 'Enter the S-ORD number'),
  sordDate: date,
  depotName: text(200).min(1, 'Enter the depot'),
  productId: uuid.nullable().optional(),
  fuelType: text(100).min(1, 'Choose the fuel type'),
  litres: decimal(3)
    .refine((value) => /^\d{1,12}(\.|$)/.test(value), 'Number is too large')
    .refine((value) => Number(value) > 0, 'Quantity must be more than zero'),
  /** NOIC's "External Document No.", when written. */
  externalDocNo: optionalText(40),
});

export const cancelNoicSordSchema = z.object({
  commandType: z.literal('CancelNoicSord'),
  tenantId: uuid,
  legalEntityId: uuid,
  sordId: uuid,
  expectedVersion: version,
  reason: text(500).min(1, 'Say why the S-ORD is cancelled'),
});

const litres = decimal(3).refine((value) => /^\d{1,12}(\.|$)/.test(value), 'Number is too large');

/** A load from the depot straight to a customer. It never enters a station's stock. */
export const recordCustomerLoadSchema = z.object({
  commandType: z.literal('RecordCustomerLoad'),
  tenantId: uuid,
  legalEntityId: uuid,
  loadDate: date,
  deliveryNoteNumber: text(60).min(1, 'Enter the delivery note number'),
  customerId: uuid.nullable().optional(),
  customerName: text(200).min(1, 'Enter the customer'),
  destination: text(200).min(1, 'Enter where it is going'),
  supplierId: uuid.nullable().optional(),
  depotName: optionalText(200),
  sordNumber: optionalText(40),
  productId: uuid,
  litresLoaded: litres.refine((value) => Number(value) > 0, 'Quantity must be more than zero'),
  litresDelivered: litres.nullable().optional(),
  transporterName: optionalText(120),
  truckReg: optionalText(60),
  driverName: optionalText(120),
  ratePerLitre: rateSchema.nullable().optional(),
  shortsAmount: shortsSchema.nullable().optional(),
});

export const setCustomerLoadTransportSchema = z.object({
  commandType: z.literal('SetCustomerLoadTransport'),
  tenantId: uuid,
  legalEntityId: uuid,
  loadId: uuid,
  expectedVersion: version,
  litresDelivered: litres.nullable(),
  ratePerLitre: rateSchema.nullable(),
  shortsAmount: shortsSchema.nullable().default(null),
  /** Fills in a transporter that was left blank; one already recorded is never replaced. */
  transporterName: optionalText(120),
});

export const cancelCustomerLoadSchema = z.object({
  commandType: z.literal('CancelCustomerLoad'),
  tenantId: uuid,
  legalEntityId: uuid,
  loadId: uuid,
  expectedVersion: version,
  reason: text(500).min(1, 'Say why this delivery is being cancelled'),
});

export const RELEASE_NOTE_COMMAND_SCHEMAS = {
  RecordCustomerLoad: recordCustomerLoadSchema,
  SetCustomerLoadTransport: setCustomerLoadTransportSchema,
  CancelCustomerLoad: cancelCustomerLoadSchema,
  RecordNoicSord: recordNoicSordSchema,
  CancelNoicSord: cancelNoicSordSchema,
  SaveNoicMemo: saveNoicMemoSchema,
  CancelNoicMemo: cancelNoicMemoSchema,
  SaveReleaseNoteSettings: saveReleaseNoteSettingsSchema,
  SetReleaseNoteStamp: setReleaseNoteStampSchema,
  SaveReleaseNoteSignatory: saveReleaseNoteSignatorySchema,
  SaveReleaseNoteTruck: saveReleaseNoteTruckSchema,
  SaveReleaseNoteDepot: saveReleaseNoteDepotSchema,
  SeedReleaseNoteDepots: seedReleaseNoteDepotsSchema,
  SaveReleaseNoteDriver: saveReleaseNoteDriverSchema,
  SaveReleaseNoteDraft: saveReleaseNoteDraftSchema,
  ApproveReleaseNoteSignature: approveReleaseNoteSignatureSchema,
  IssueReleaseNote: issueReleaseNoteSchema,
  DiscardReleaseNoteDraft: discardReleaseNoteDraftSchema,
  VoidReleaseNote: voidReleaseNoteSchema,
} as const;

export type ReleaseNoteCommandType = keyof typeof RELEASE_NOTE_COMMAND_SCHEMAS;
export type ReleaseNoteCommandInput<T extends ReleaseNoteCommandType> = z.infer<
  (typeof RELEASE_NOTE_COMMAND_SCHEMAS)[T]
>;

export const RELEASE_NOTE_COMMAND_TYPES = Object.keys(
  RELEASE_NOTE_COMMAND_SCHEMAS,
) as ReleaseNoteCommandType[];

export const RELEASE_NOTE_COMMAND_POLICY: Record<
  ReleaseNoteCommandType,
  { permissionCode: PermissionCode; auditActionCode: string }
> = {
  RecordCustomerLoad: {
    permissionCode: 'release_note.create',
    auditActionCode: 'RELEASE_NOTE.CUSTOMER_LOAD_RECORDED',
  },
  SetCustomerLoadTransport: {
    permissionCode: 'release_note.create',
    auditActionCode: 'RELEASE_NOTE.CUSTOMER_LOAD_PRICED',
  },
  CancelCustomerLoad: {
    permissionCode: 'release_note.void',
    auditActionCode: 'RELEASE_NOTE.CUSTOMER_LOAD_CANCELLED',
  },
  RecordNoicSord: {
    permissionCode: 'release_note.create',
    auditActionCode: 'RELEASE_NOTE.SORD_RECORDED',
  },
  CancelNoicSord: {
    permissionCode: 'release_note.void',
    auditActionCode: 'RELEASE_NOTE.SORD_CANCELLED',
  },
  SaveNoicMemo: {
    permissionCode: 'release_note.create',
    auditActionCode: 'RELEASE_NOTE.MEMO_SAVED',
  },
  CancelNoicMemo: {
    permissionCode: 'release_note.void',
    auditActionCode: 'RELEASE_NOTE.MEMO_CANCELLED',
  },
  SaveReleaseNoteSettings: {
    permissionCode: 'release_note.authority.manage',
    auditActionCode: 'RELEASE_NOTE.SETTINGS_SAVED',
  },
  // Both of these are high-risk, so each needs a fresh identity check.
  SetReleaseNoteStamp: {
    permissionCode: 'release_note.authority.manage',
    auditActionCode: 'RELEASE_NOTE.STAMP_CHANGED',
  },
  SaveReleaseNoteSignatory: {
    permissionCode: 'release_note.authority.manage',
    auditActionCode: 'RELEASE_NOTE.SIGNATORY_SAVED',
  },
  SaveReleaseNoteTruck: {
    permissionCode: 'release_note.truck.manage',
    auditActionCode: 'RELEASE_NOTE.TRUCK_SAVED',
  },
  SaveReleaseNoteDepot: {
    permissionCode: 'release_note.truck.manage',
    auditActionCode: 'RELEASE_NOTE.DEPOT_SAVED',
  },
  SeedReleaseNoteDepots: {
    permissionCode: 'release_note.truck.manage',
    auditActionCode: 'RELEASE_NOTE.DEPOTS_SEEDED',
  },
  SaveReleaseNoteDriver: {
    permissionCode: 'release_note.truck.manage',
    auditActionCode: 'RELEASE_NOTE.DRIVER_SAVED',
  },
  SaveReleaseNoteDraft: {
    permissionCode: 'release_note.create',
    auditActionCode: 'RELEASE_NOTE.DRAFT_SAVED',
  },
  // Needs release_note.sign (with a fresh identity check); the command itself only lets a person
  // approve the signature that is theirs.
  ApproveReleaseNoteSignature: {
    permissionCode: 'release_note.sign',
    auditActionCode: 'RELEASE_NOTE.SIGNATURE_APPROVED',
  },
  // Issuing a note that carries the stamp or a stored signature also needs release_note.sign,
  // checked inside the command (see persistence).
  IssueReleaseNote: {
    permissionCode: 'release_note.issue',
    auditActionCode: 'RELEASE_NOTE.ISSUED',
  },
  // Whoever may prepare drafts may also remove one; an issued note can only be cancelled (void).
  DiscardReleaseNoteDraft: {
    permissionCode: 'release_note.create',
    auditActionCode: 'RELEASE_NOTE.DRAFT_DISCARDED',
  },
  VoidReleaseNote: {
    permissionCode: 'release_note.void',
    auditActionCode: 'RELEASE_NOTE.VOIDED',
  },
};
