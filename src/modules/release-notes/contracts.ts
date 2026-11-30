import { z } from 'zod';
import type { PermissionCode } from '../../platform/security/permissions';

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
  /** The release order (S-ORD) this quantity is taken from. */
  sOrdNumber: text(40).min(1),
  quantity: decimal(3).refine((value) => Number(value) > 0, 'Quantity must be more than zero'),
  unitLabel: text(20).min(1).default('Litres'),
});
export type ReleaseNoteLineInput = z.infer<typeof releaseNoteLineSchema>;

export const saveReleaseNoteSettingsSchema = z.object({
  commandType: z.literal('SaveReleaseNoteSettings'),
  tenantId: uuid,
  legalEntityId: uuid,
  expectedVersion: version.optional(),
  numberPrefix: prefix.default('RN'),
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

export const saveReleaseNoteDriverSchema = z.object({
  commandType: z.literal('SaveReleaseNoteDriver'),
  tenantId: uuid,
  legalEntityId: uuid,
  driverId: uuid.optional(),
  expectedVersion: version.optional(),
  fullName: text(120).min(1),
  idNumber: optionalText(40),
  phone: optionalText(40),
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
  /** Who the fuel is released to. */
  buyerName: text(200).min(1),
  buyerAddress: optionalText(500),
  depotName: text(200).min(1),
  /** The person at the depot the note is addressed to. */
  depotAttention: optionalText(200),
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
  driverPhone: optionalText(40),
  /** Save a typed truck or driver so it can be picked next time. */
  rememberTruck: z.boolean().default(true),
  rememberDriver: z.boolean().default(true),
  notes: optionalText(2000),
  /** HAND leaves blank signature lines to sign on paper; STORED uses a signatory's stored signature. */
  signMode: z.enum(SIGN_MODES).default('HAND'),
  signatoryId: uuid.nullable().optional(),
  applyStamp: z.boolean().default(false),
  lines: z.array(releaseNoteLineSchema).min(1).max(MAX_RELEASE_NOTE_LINES),
});

export const issueReleaseNoteSchema = z.object({
  commandType: z.literal('IssueReleaseNote'),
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

export const RELEASE_NOTE_COMMAND_SCHEMAS = {
  SaveReleaseNoteSettings: saveReleaseNoteSettingsSchema,
  SetReleaseNoteStamp: setReleaseNoteStampSchema,
  SaveReleaseNoteSignatory: saveReleaseNoteSignatorySchema,
  SaveReleaseNoteTruck: saveReleaseNoteTruckSchema,
  SaveReleaseNoteDriver: saveReleaseNoteDriverSchema,
  SaveReleaseNoteDraft: saveReleaseNoteDraftSchema,
  IssueReleaseNote: issueReleaseNoteSchema,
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
  SaveReleaseNoteDriver: {
    permissionCode: 'release_note.truck.manage',
    auditActionCode: 'RELEASE_NOTE.DRIVER_SAVED',
  },
  SaveReleaseNoteDraft: {
    permissionCode: 'release_note.create',
    auditActionCode: 'RELEASE_NOTE.DRAFT_SAVED',
  },
  // Issuing a note that carries the stamp or a stored signature also needs release_note.sign,
  // checked inside the command (see persistence).
  IssueReleaseNote: {
    permissionCode: 'release_note.issue',
    auditActionCode: 'RELEASE_NOTE.ISSUED',
  },
  VoidReleaseNote: {
    permissionCode: 'release_note.void',
    auditActionCode: 'RELEASE_NOTE.VOIDED',
  },
};
