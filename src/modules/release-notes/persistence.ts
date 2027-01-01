import 'server-only';

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AppError } from '../../platform/errors';
import { organisationProfile } from '../sales-documents/organisation-profile';
import { authorize, isPermissionGranted } from '../../platform/security/permissions';
import { readJpeg } from '../sales-documents/pdf';
import type { ReleaseNoteContext, ReleaseNoteTransaction } from './application';
import type { ReleaseNoteCommandInput, ReleaseNoteLineInput } from './contracts';
import {
  assertSignatureChoice,
  formatReleaseNoteNumber,
  needsSignAuthority,
  signatureBlockers,
  sOrdBlockers,
  signerIdsOf,
  type SignerSlot,
  totalQuantity,
  truckKey,
} from './domain';
import { assertSordsCover } from './sord-persistence';

type Tx = ReleaseNoteTransaction;
type Ctx = ReleaseNoteContext;

function actorId(context: Ctx): string {
  return context.authority.membership.membershipId;
}

function assertVersion(actual: number | string, expected: number | undefined, label: string): void {
  if (expected === undefined || Number(actual) !== expected) {
    throw new AppError('CONFLICT', `${label} changed since it was opened; reload and try again`);
  }
}

// ---------------------------------------------------------------------------------------------
// Settings, stamp, signatories (owner only)
// ---------------------------------------------------------------------------------------------

type SettingsRow = {
  id: string;
  number_prefix: string;
  stamp_jpeg_base64: string | null;
  stamp_authorised_by: string | null;
  stamp_authorised_at: string | null;
  default_attention: string | null;
  board_members: BoardMember[];
  version: number;
};

type BoardMember = { name: string; role: string | null; email: string | null };

async function loadSettings(tx: Tx, ctx: Ctx, lock = false): Promise<SettingsRow | undefined> {
  const rows = await tx.execute<SettingsRow>(sql`
    select id, number_prefix, stamp_jpeg_base64, stamp_authorised_by,
           stamp_authorised_at::text as stamp_authorised_at, default_attention,
           coalesce(board_members, '[]'::jsonb) as board_members, version
    from app.release_note_settings
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId}
    ${lock ? sql`for update` : sql``}
  `);
  return rows[0];
}

function cleanBoard(
  members: ReleaseNoteCommandInput<'SaveReleaseNoteSettings'>['boardMembers'],
): BoardMember[] {
  return (members ?? []).map((member) => ({
    name: member.name,
    role: member.role ?? null,
    email: member.email ?? null,
  }));
}

export async function saveReleaseNoteSettingsInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'SaveReleaseNoteSettings'>,
) {
  const existing = await loadSettings(tx, ctx, true);
  if (!existing) {
    const settingsId = randomUUID();
    await tx.execute(sql`
      insert into app.release_note_settings (
        id, tenant_id, legal_entity_id, number_prefix, default_attention, board_members, version, updated_by
      ) values (
        ${settingsId}, ${ctx.tenantId}, ${ctx.legalEntityId}, ${input.numberPrefix},
        ${input.defaultAttention ?? null}, ${JSON.stringify(cleanBoard(input.boardMembers))}::jsonb,
        0, ${actorId(ctx)}
      )
    `);
    return { settingsId, version: 0 };
  }
  assertVersion(existing.version, input.expectedVersion, 'The release note settings');
  // Leaving a field out keeps what is stored; an empty attention clears it and a list replaces the board.
  const attention =
    input.defaultAttention === undefined ? existing.default_attention : input.defaultAttention;
  const board =
    input.boardMembers === undefined ? existing.board_members : cleanBoard(input.boardMembers);
  await tx.execute(sql`
    update app.release_note_settings set number_prefix = ${input.numberPrefix},
      default_attention = ${attention}, board_members = ${JSON.stringify(board)}::jsonb,
      version = version + 1, updated_by = ${actorId(ctx)}, updated_at = now()
    where tenant_id = ${ctx.tenantId} and id = ${existing.id}
  `);
  return { settingsId: existing.id, version: existing.version + 1 };
}

export async function setReleaseNoteStampInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'SetReleaseNoteStamp'>,
) {
  const existing = await loadSettings(tx, ctx, true);
  const stamp = input.stampJpegBase64;
  // Loading a stamp is the owner allowing it: who and when are kept with it. Removing it clears both.
  if (!existing) {
    const settingsId = randomUUID();
    await tx.execute(sql`
      insert into app.release_note_settings (
        id, tenant_id, legal_entity_id, stamp_jpeg_base64, stamp_authorised_by, stamp_authorised_at, version, updated_by
      ) values (
        ${settingsId}, ${ctx.tenantId}, ${ctx.legalEntityId}, ${stamp},
        ${stamp ? actorId(ctx) : null}, ${stamp ? sql`now()` : null}, 0, ${actorId(ctx)}
      )
    `);
    return { settingsId, version: 0, hasStamp: stamp !== null };
  }
  assertVersion(existing.version, input.expectedVersion, 'The release note settings');
  await tx.execute(sql`
    update app.release_note_settings set
      stamp_jpeg_base64 = ${stamp},
      stamp_authorised_by = ${stamp ? actorId(ctx) : null},
      stamp_authorised_at = ${stamp ? sql`now()` : null},
      version = version + 1, updated_by = ${actorId(ctx)}, updated_at = now()
    where tenant_id = ${ctx.tenantId} and id = ${existing.id}
  `);
  return { settingsId: existing.id, version: existing.version + 1, hasStamp: stamp !== null };
}

type SignatoryRow = {
  id: string;
  full_name: string;
  job_title: string | null;
  contact_number: string | null;
  membership_id: string | null;
  signature_jpeg_base64: string | null;
  signature_authorised_by: string | null;
  signature_authorised_at: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  version: number;
};

async function loadSignatory(tx: Tx, ctx: Ctx, id: string, lock = false) {
  const rows = await tx.execute<SignatoryRow>(sql`
    select id, full_name, job_title, contact_number, membership_id, signature_jpeg_base64,
           signature_authorised_by,
           signature_authorised_at::text as signature_authorised_at, status, version
    from app.release_note_signatories
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId} and id = ${id}
    ${lock ? sql`for update` : sql``}
  `);
  return rows[0];
}

/** A login can be linked to one signer per company, and must be a live member of this organisation. */
async function assertLoginLinkable(
  tx: Tx,
  ctx: Ctx,
  membershipId: string | null | undefined,
  signatoryId: string | undefined,
) {
  if (!membershipId) return;
  const member = await tx.execute<{ id: string }>(sql`
    select id from app.memberships
    where tenant_id = ${ctx.tenantId} and id = ${membershipId} and removed_at is null and status = 'ACTIVE'
  `);
  if (!member[0]) throw new AppError('NOT_FOUND', 'That person was not found among your staff');
  const taken = await tx.execute<{ id: string }>(sql`
    select id from app.release_note_signatories
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId}
      and membership_id = ${membershipId}
      ${signatoryId ? sql`and id <> ${signatoryId}` : sql``}
  `);
  if (taken[0]) throw new AppError('CONFLICT', 'That login is already linked to another signer');
}

export async function saveReleaseNoteSignatoryInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'SaveReleaseNoteSignatory'>,
) {
  const dupes = await tx.execute<{ id: string }>(sql`
    select id from app.release_note_signatories
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId}
      and lower(btrim(full_name)) = lower(btrim(${input.fullName}))
      ${input.signatoryId ? sql`and id <> ${input.signatoryId}` : sql``}
  `);
  if (dupes[0]) throw new AppError('CONFLICT', 'A signatory with that name is already saved');
  await assertLoginLinkable(tx, ctx, input.membershipId, input.signatoryId);
  if (!input.signatoryId) {
    const signatoryId = randomUUID();
    const signature = input.signatureJpegBase64 ?? null;
    await tx.execute(sql`
      insert into app.release_note_signatories (
        id, tenant_id, legal_entity_id, full_name, job_title, contact_number, membership_id,
        signature_jpeg_base64, signature_authorised_by, signature_authorised_at, status, version,
        created_by, updated_by
      ) values (
        ${signatoryId}, ${ctx.tenantId}, ${ctx.legalEntityId}, ${input.fullName}, ${input.jobTitle ?? null},
        ${input.contactNumber ?? null}, ${input.membershipId ?? null}, ${signature}, ${signature ? actorId(ctx) : null}, ${signature ? sql`now()` : null},
        ${input.status}, 0, ${actorId(ctx)}, ${actorId(ctx)}
      )
    `);
    return { signatoryId, version: 0, hasSignature: signature !== null };
  }
  const current = await loadSignatory(tx, ctx, input.signatoryId, true);
  if (!current) throw new AppError('NOT_FOUND', 'That signatory was not found');
  assertVersion(current.version, input.expectedVersion, 'The signatory');
  // Leaving the picture out keeps what is stored (and who allowed it). A new picture, or removing
  // it, is the owner acting again, so authorisation moves to this owner now.
  const changed = input.signatureJpegBase64 !== undefined;
  const signature = changed ? input.signatureJpegBase64! : current.signature_jpeg_base64;
  await tx.execute(sql`
    update app.release_note_signatories set
      full_name = ${input.fullName}, job_title = ${input.jobTitle ?? null},
      contact_number = ${input.contactNumber === undefined ? current.contact_number : input.contactNumber},
      membership_id = ${input.membershipId === undefined ? current.membership_id : input.membershipId},
      signature_jpeg_base64 = ${signature},
      signature_authorised_by = ${changed ? (signature ? actorId(ctx) : null) : current.signature_authorised_by},
      signature_authorised_at = ${changed ? (signature ? sql`now()` : null) : current.signature_authorised_at},
      status = ${input.status}, version = version + 1, updated_by = ${actorId(ctx)}, updated_at = now()
    where tenant_id = ${ctx.tenantId} and id = ${current.id}
  `);
  return {
    signatoryId: current.id,
    version: current.version + 1,
    hasSignature: signature !== null,
  };
}

// ---------------------------------------------------------------------------------------------
// Trucks and drivers
// ---------------------------------------------------------------------------------------------

type TruckRow = {
  id: string;
  truck_reg: string;
  trailer_reg: string | null;
  transporter_name: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  version: number;
};

async function findTruckByReg(
  tx: Tx,
  ctx: Ctx,
  registration: string,
): Promise<TruckRow | undefined> {
  const rows = await tx.execute<TruckRow>(sql`
    select id, truck_reg, trailer_reg, transporter_name, status, version
    from app.release_note_trucks
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId}
      and upper(replace(truck_reg, ' ', '')) = ${truckKey(registration)}
  `);
  return rows[0];
}

async function loadTruck(
  tx: Tx,
  ctx: Ctx,
  id: string,
  lock = false,
): Promise<TruckRow | undefined> {
  const rows = await tx.execute<TruckRow>(sql`
    select id, truck_reg, trailer_reg, transporter_name, status, version
    from app.release_note_trucks
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId} and id = ${id}
    ${lock ? sql`for update` : sql``}
  `);
  return rows[0];
}

export async function saveReleaseNoteTruckInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'SaveReleaseNoteTruck'>,
) {
  const sameReg = await findTruckByReg(tx, ctx, input.truckReg);
  if (sameReg && sameReg.id !== input.truckId) {
    throw new AppError('CONFLICT', 'That truck registration is already saved');
  }
  if (!input.truckId) {
    const truckId = randomUUID();
    await tx.execute(sql`
      insert into app.release_note_trucks (
        id, tenant_id, legal_entity_id, truck_reg, trailer_reg, transporter_name, status, version, created_by, updated_by
      ) values (
        ${truckId}, ${ctx.tenantId}, ${ctx.legalEntityId}, ${input.truckReg}, ${input.trailerReg ?? null},
        ${input.transporterName ?? null}, ${input.status}, 0, ${actorId(ctx)}, ${actorId(ctx)}
      )
    `);
    return { truckId, version: 0 };
  }
  const current = await loadTruck(tx, ctx, input.truckId, true);
  if (!current) throw new AppError('NOT_FOUND', 'That truck was not found');
  assertVersion(current.version, input.expectedVersion, 'The truck');
  await tx.execute(sql`
    update app.release_note_trucks set truck_reg = ${input.truckReg}, trailer_reg = ${input.trailerReg ?? null},
      transporter_name = ${input.transporterName ?? null}, status = ${input.status},
      version = version + 1, updated_by = ${actorId(ctx)}, updated_at = now()
    where tenant_id = ${ctx.tenantId} and id = ${current.id}
  `);
  return { truckId: current.id, version: current.version + 1 };
}

type DepotRow = {
  id: string;
  name: string;
  status: 'ACTIVE' | 'INACTIVE';
  version: number;
};

async function findDepotByName(tx: Tx, ctx: Ctx, name: string): Promise<DepotRow | undefined> {
  const rows = await tx.execute<DepotRow>(sql`
    select id, name, status, version from app.release_note_depots
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId}
      and lower(btrim(name)) = lower(btrim(${name}))
  `);
  return rows[0];
}

async function loadDepot(
  tx: Tx,
  ctx: Ctx,
  id: string,
  lock = false,
): Promise<DepotRow | undefined> {
  const rows = await tx.execute<DepotRow>(sql`
    select id, name, status, version from app.release_note_depots
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId} and id = ${id}
    ${lock ? sql`for update` : sql``}
  `);
  return rows[0];
}

export async function saveReleaseNoteDepotInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'SaveReleaseNoteDepot'>,
) {
  const same = await findDepotByName(tx, ctx, input.name);
  if (same && same.id !== input.depotId) {
    throw new AppError('CONFLICT', 'That depot is already saved');
  }
  if (!input.depotId) {
    const depotId = randomUUID();
    await tx.execute(sql`
      insert into app.release_note_depots (
        id, tenant_id, legal_entity_id, name, status, version, created_by, updated_by
      ) values (
        ${depotId}, ${ctx.tenantId}, ${ctx.legalEntityId}, ${input.name}, ${input.status}, 0,
        ${actorId(ctx)}, ${actorId(ctx)}
      )
    `);
    return { depotId, version: 0 };
  }
  const current = await loadDepot(tx, ctx, input.depotId, true);
  if (!current) throw new AppError('NOT_FOUND', 'That depot was not found');
  assertVersion(current.version, input.expectedVersion, 'The depot');
  await tx.execute(sql`
    update app.release_note_depots set name = ${input.name}, status = ${input.status},
      version = version + 1, updated_by = ${actorId(ctx)}, updated_at = now()
    where tenant_id = ${ctx.tenantId} and id = ${current.id}
  `);
  return { depotId: current.id, version: current.version + 1 };
}

const STARTER_DEPOTS = ['Msasa', 'Feruka'] as const;

/** Adds Msasa and Feruka when missing. Safe to repeat: a depot already there is left alone. */
export async function seedReleaseNoteDepotsInTransaction(
  tx: Tx,
  ctx: Ctx,
  _input: ReleaseNoteCommandInput<'SeedReleaseNoteDepots'>,
) {
  const added: string[] = [];
  let firstDepotId: string | null = null;
  for (const name of STARTER_DEPOTS) {
    const existing = await findDepotByName(tx, ctx, name);
    if (existing) {
      firstDepotId ??= existing.id;
      continue;
    }
    const depotId = randomUUID();
    firstDepotId ??= depotId;
    await tx.execute(sql`
      insert into app.release_note_depots (
        id, tenant_id, legal_entity_id, name, status, version, created_by, updated_by
      ) values (
        ${depotId}, ${ctx.tenantId}, ${ctx.legalEntityId}, ${name}, 'ACTIVE', 0,
        ${actorId(ctx)}, ${actorId(ctx)}
      )
    `);
    added.push(name);
  }
  return { added, firstDepotId };
}

type DriverRow = {
  id: string;
  full_name: string;
  id_number: string | null;
  phone: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  version: number;
};

async function findDriver(
  tx: Tx,
  ctx: Ctx,
  fullName: string,
  idNumber: string | null | undefined,
): Promise<DriverRow | undefined> {
  const rows = await tx.execute<DriverRow>(sql`
    select id, full_name, id_number, phone, status, version
    from app.release_note_drivers
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId}
      and lower(btrim(full_name)) = lower(btrim(${fullName}))
      and upper(replace(coalesce(id_number, ''), ' ', '')) = ${(idNumber ?? '').replace(/ /g, '').toUpperCase()}
  `);
  return rows[0];
}

async function loadDriver(
  tx: Tx,
  ctx: Ctx,
  id: string,
  lock = false,
): Promise<DriverRow | undefined> {
  const rows = await tx.execute<DriverRow>(sql`
    select id, full_name, id_number, phone, status, version
    from app.release_note_drivers
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId} and id = ${id}
    ${lock ? sql`for update` : sql``}
  `);
  return rows[0];
}

export async function saveReleaseNoteDriverInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'SaveReleaseNoteDriver'>,
) {
  const same = await findDriver(tx, ctx, input.fullName, input.idNumber);
  if (same && same.id !== input.driverId) {
    throw new AppError('CONFLICT', 'That driver is already saved');
  }
  if (!input.driverId) {
    const driverId = randomUUID();
    await tx.execute(sql`
      insert into app.release_note_drivers (
        id, tenant_id, legal_entity_id, full_name, id_number, phone, status, version, created_by, updated_by
      ) values (
        ${driverId}, ${ctx.tenantId}, ${ctx.legalEntityId}, ${input.fullName}, ${input.idNumber ?? null},
        ${input.phone ?? null}, ${input.status}, 0, ${actorId(ctx)}, ${actorId(ctx)}
      )
    `);
    return { driverId, version: 0 };
  }
  const current = await loadDriver(tx, ctx, input.driverId, true);
  if (!current) throw new AppError('NOT_FOUND', 'That driver was not found');
  assertVersion(current.version, input.expectedVersion, 'The driver');
  await tx.execute(sql`
    update app.release_note_drivers set full_name = ${input.fullName}, id_number = ${input.idNumber ?? null},
      phone = ${input.phone ?? null}, status = ${input.status},
      version = version + 1, updated_by = ${actorId(ctx)}, updated_at = now()
    where tenant_id = ${ctx.tenantId} and id = ${current.id}
  `);
  return { driverId: current.id, version: current.version + 1 };
}

// ---------------------------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------------------------

type NoteRow = {
  id: string;
  status: 'DRAFT' | 'ISSUED' | 'VOIDED' | 'DISCARDED';
  revision: number;
  version: number;
  doc_number: string | null;
  issue_date: string;
  sign_mode: 'HAND' | 'STORED';
  signatory_id: string | null;
  signatory2_id: string | null;
  signatory3_id: string | null;
  signatory4_id: string | null;
  sig1_approved_by: string | null;
  sig2_approved_by: string | null;
  sig3_approved_by: string | null;
  sig4_approved_by: string | null;
  apply_stamp: boolean;
  show_letterhead: boolean;
};

async function lockNote(tx: Tx, ctx: Ctx, documentId: string): Promise<NoteRow> {
  const rows = await tx.execute<NoteRow>(sql`
    select id, status, revision, version, doc_number, issue_date::text as issue_date,
           sign_mode, signatory_id, signatory2_id, signatory3_id, signatory4_id,
           sig1_approved_by, sig2_approved_by, sig3_approved_by, sig4_approved_by,
           apply_stamp, show_letterhead
    from app.release_notes
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId} and id = ${documentId}
    for update
  `);
  const row = rows[0];
  if (!row) throw new AppError('NOT_FOUND', 'The release note was not found');
  return row;
}

async function assertCustomerInCompany(tx: Tx, ctx: Ctx, customerId: string | null | undefined) {
  if (!customerId) return;
  const rows = await tx.execute<{ id: string }>(sql`
    select id from app.customers
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId} and id = ${customerId}
  `);
  if (!rows[0]) throw new AppError('NOT_FOUND', 'That customer was not found in this company');
}

async function assertProducts(tx: Tx, ctx: Ctx, lines: readonly ReleaseNoteLineInput[]) {
  const ids = [...new Set(lines.map((line) => line.productId).filter((id): id is string => !!id))];
  if (ids.length === 0) return;
  const rows = await tx.execute<{ id: string }>(sql`
    select id from app.products
    where tenant_id = ${ctx.tenantId} and id in (${sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `,
    )})
  `);
  if (rows.length !== ids.length) throw new AppError('NOT_FOUND', 'One of the fuels was not found');
}

async function insertLines(
  tx: Tx,
  ctx: Ctx,
  documentId: string,
  revision: number,
  lines: readonly ReleaseNoteLineInput[],
) {
  for (const [index, line] of lines.entries()) {
    await tx.execute(sql`
      insert into app.release_note_lines (
        tenant_id, document_id, revision, line_no, product_id, description, s_ord_number, quantity, unit_label
      ) values (
        ${ctx.tenantId}, ${documentId}, ${revision}, ${index + 1}, ${line.productId ?? null},
        ${line.description}, ${line.sOrdNumber}, ${line.quantity}, ${line.unitLabel}
      )
    `);
  }
}

/** The truck and driver as they will be printed: a saved one is copied from the register. */
async function resolveTruckAndDriver(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'SaveReleaseNoteDraft'>,
) {
  let truck = {
    id: null as string | null,
    reg: input.truckReg,
    trailer: input.trailerReg ?? null,
    transporter: input.transporterName ?? null,
  };
  if (input.truckId) {
    const saved = await loadTruck(tx, ctx, input.truckId);
    if (!saved) throw new AppError('NOT_FOUND', 'That truck was not found');
    if (saved.status !== 'ACTIVE') {
      throw new AppError('INVARIANT_VIOLATION', 'That truck is no longer in use');
    }
    truck = {
      id: saved.id,
      reg: saved.truck_reg,
      trailer: saved.trailer_reg,
      transporter: saved.transporter_name,
    };
  } else {
    const existing = await findTruckByReg(tx, ctx, input.truckReg);
    if (existing?.status === 'INACTIVE') {
      throw new AppError('INVARIANT_VIOLATION', 'That truck is no longer in use');
    }
    if (existing) {
      truck.id = existing.id;
    } else if (input.rememberTruck) {
      truck.id = randomUUID();
      await tx.execute(sql`
        insert into app.release_note_trucks (
          id, tenant_id, legal_entity_id, truck_reg, trailer_reg, transporter_name, status, version, created_by, updated_by
        ) values (
          ${truck.id}, ${ctx.tenantId}, ${ctx.legalEntityId}, ${truck.reg}, ${truck.trailer},
          ${truck.transporter}, 'ACTIVE', 0, ${actorId(ctx)}, ${actorId(ctx)}
        )
      `);
    }
  }
  let driver = {
    id: null as string | null,
    name: input.driverName,
    idNumber: input.driverIdNumber ?? null,
    phone: input.driverPhone ?? null,
  };
  if (input.driverId) {
    const saved = await loadDriver(tx, ctx, input.driverId);
    if (!saved) throw new AppError('NOT_FOUND', 'That driver was not found');
    if (saved.status !== 'ACTIVE') {
      throw new AppError('INVARIANT_VIOLATION', 'That driver is no longer in use');
    }
    driver = { id: saved.id, name: saved.full_name, idNumber: saved.id_number, phone: saved.phone };
  } else {
    const existing = await findDriver(tx, ctx, input.driverName, input.driverIdNumber);
    if (existing?.status === 'INACTIVE') {
      throw new AppError('INVARIANT_VIOLATION', 'That driver is no longer in use');
    }
    if (existing) {
      driver.id = existing.id;
    } else if (input.rememberDriver) {
      driver.id = randomUUID();
      await tx.execute(sql`
        insert into app.release_note_drivers (
          id, tenant_id, legal_entity_id, full_name, id_number, phone, status, version, created_by, updated_by
        ) values (
          ${driver.id}, ${ctx.tenantId}, ${ctx.legalEntityId}, ${driver.name}, ${driver.idNumber},
          ${driver.phone}, 'ACTIVE', 0, ${actorId(ctx)}, ${actorId(ctx)}
        )
      `);
    }
  }
  return { truck, driver };
}

/** The depot as it will be printed: a saved one is copied from the register, "Other" is typed. */
async function resolveDepot(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'SaveReleaseNoteDraft'>,
): Promise<{ id: string | null; name: string }> {
  if (input.depotId) {
    const saved = await loadDepot(tx, ctx, input.depotId);
    if (!saved) throw new AppError('NOT_FOUND', 'That depot was not found');
    if (saved.status !== 'ACTIVE') {
      throw new AppError('INVARIANT_VIOLATION', 'That depot is no longer in use');
    }
    return { id: saved.id, name: saved.name };
  }
  const existing = await findDepotByName(tx, ctx, input.depotName);
  if (existing?.status === 'INACTIVE') {
    throw new AppError('INVARIANT_VIOLATION', 'That depot is no longer in use');
  }
  if (existing) return { id: existing.id, name: existing.name };
  if (!input.rememberDepot) return { id: null, name: input.depotName };
  const depotId = randomUUID();
  await tx.execute(sql`
    insert into app.release_note_depots (
      id, tenant_id, legal_entity_id, name, status, version, created_by, updated_by
    ) values (
      ${depotId}, ${ctx.tenantId}, ${ctx.legalEntityId}, ${input.depotName}, 'ACTIVE', 0,
      ${actorId(ctx)}, ${actorId(ctx)}
    )
  `);
  return { id: depotId, name: input.depotName };
}

export async function saveReleaseNoteDraftInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'SaveReleaseNoteDraft'>,
) {
  if (input.validUntil && input.validUntil < input.issueDate) {
    throw new AppError('VALIDATION_FAILED', 'The valid-until date is before the note date');
  }
  const choice = {
    signMode: input.signMode,
    signatoryId: input.signatoryId,
    signatory2Id: input.signatory2Id,
    signatory3Id: input.signatory3Id,
    signatory4Id: input.signatory4Id,
    applyStamp: input.applyStamp,
  };
  assertSignatureChoice(choice);
  await assertCustomerInCompany(tx, ctx, input.customerId);
  await assertProducts(tx, ctx, input.lines);
  for (const id of signerIdsOf(choice)) {
    const signatory = await loadSignatory(tx, ctx, id);
    if (!signatory || signatory.status !== 'ACTIVE') {
      throw new AppError('NOT_FOUND', 'That signatory was not found');
    }
  }
  const { truck, driver } = await resolveTruckAndDriver(tx, ctx, input);
  const depot = await resolveDepot(tx, ctx, input);
  const quantity = totalQuantity(input.lines.map((line) => line.quantity));
  const values = {
    releaseOrderRef: input.releaseOrderRef ?? null,
    customerId: input.customerId ?? null,
    buyerName: input.buyerName ?? null,
    buyerAddress: input.buyerAddress ?? null,
    depotAttention: input.depotAttention ?? null,
    validUntil: input.validUntil ?? null,
    notes: input.notes ?? null,
    signatoryId: input.signMode === 'STORED' ? (input.signatoryId ?? null) : null,
    signatory2Id: input.signMode === 'STORED' ? (input.signatory2Id ?? null) : null,
    signatory3Id: input.signMode === 'STORED' ? (input.signatory3Id ?? null) : null,
    signatory4Id: input.signMode === 'STORED' ? (input.signatory4Id ?? null) : null,
  };
  if (!input.documentId) {
    const documentId = randomUUID();
    await tx.execute(sql`
      insert into app.release_notes (
        id, tenant_id, legal_entity_id, status, revision, release_order_ref, customer_id, buyer_name,
        buyer_address, depot_id, depot_name, depot_attention, show_letterhead, issue_date, valid_until, truck_id, truck_reg,
        trailer_reg, transporter_name, driver_id, driver_name, driver_id_number, driver_phone,
        total_quantity, notes, sign_mode, signatory_id, signatory2_id, signatory3_id, signatory4_id, apply_stamp, version, created_by, updated_by
      ) values (
        ${documentId}, ${ctx.tenantId}, ${ctx.legalEntityId}, 'DRAFT', 1, ${values.releaseOrderRef},
        ${values.customerId}, ${values.buyerName}, ${values.buyerAddress}, ${depot.id}, ${depot.name},
        ${values.depotAttention}, ${input.showLetterhead}, ${input.issueDate}, ${values.validUntil}, ${truck.id}, ${truck.reg},
        ${truck.trailer}, ${truck.transporter}, ${driver.id}, ${driver.name}, ${driver.idNumber},
        ${driver.phone}, ${quantity}, ${values.notes}, ${input.signMode}, ${values.signatoryId},
        ${values.signatory2Id}, ${values.signatory3Id}, ${values.signatory4Id}, ${input.applyStamp}, 0, ${actorId(ctx)}, ${actorId(ctx)}
      )
    `);
    await insertLines(tx, ctx, documentId, 1, input.lines);
    return { documentId, status: 'DRAFT' as const, version: 0, totalQuantity: quantity };
  }
  const current = await lockNote(tx, ctx, input.documentId);
  if (current.status !== 'DRAFT') {
    throw new AppError(
      'INVARIANT_VIOLATION',
      'This release note is no longer a draft, or it was removed, so it cannot be changed. Go back to the list to see where it is.',
    );
  }
  assertVersion(current.version, input.expectedVersion, 'The draft');
  const revision = current.revision + 1;
  await tx.execute(sql`
    update app.release_notes set
      revision = ${revision}, release_order_ref = ${values.releaseOrderRef}, customer_id = ${values.customerId},
      buyer_name = ${values.buyerName}, buyer_address = ${values.buyerAddress}, depot_id = ${depot.id},
      depot_name = ${depot.name}, depot_attention = ${values.depotAttention},
      show_letterhead = ${input.showLetterhead}, issue_date = ${input.issueDate}, valid_until = ${values.validUntil},
      truck_id = ${truck.id}, truck_reg = ${truck.reg}, trailer_reg = ${truck.trailer},
      transporter_name = ${truck.transporter}, driver_id = ${driver.id}, driver_name = ${driver.name},
      driver_id_number = ${driver.idNumber}, driver_phone = ${driver.phone}, total_quantity = ${quantity},
      notes = ${values.notes}, sign_mode = ${input.signMode}, signatory_id = ${values.signatoryId},
      signatory2_id = ${values.signatory2Id}, signatory3_id = ${values.signatory3Id},
      signatory4_id = ${values.signatory4Id},
      sig1_approved_by = null, sig1_approved_at = null, sig2_approved_by = null, sig2_approved_at = null,
      sig3_approved_by = null, sig3_approved_at = null, sig4_approved_by = null, sig4_approved_at = null,
      apply_stamp = ${input.applyStamp}, version = version + 1, updated_by = ${actorId(ctx)}, updated_at = now()
    where tenant_id = ${ctx.tenantId} and id = ${current.id}
  `);
  await insertLines(tx, ctx, current.id, revision, input.lines);
  return {
    documentId: current.id,
    status: 'DRAFT' as const,
    version: current.version + 1,
    totalQuantity: quantity,
  };
}

type ProfileRow = {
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
};

async function requireProfile(tx: Tx, ctx: Ctx): Promise<ProfileRow> {
  const rows = await tx.execute<ProfileRow>(sql`
    select display_name, address, phone, email, tax_label, tax_number, tin, registration_number,
           footer, logo_jpeg_base64, brand_colour
    from app.sales_doc_profiles
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId}
  `);
  const profile = rows[0] ?? (await organisationProfile(tx, ctx.tenantId, ctx.legalEntityId));
  if (!profile) {
    throw new AppError(
      'INVARIANT_VIOLATION',
      'Set up the company details for documents first (Settings > Company documents)',
    );
  }
  return profile;
}

/** What is copied onto an issued note so later edits to the company never change it. */
function letterheadSnapshot(profile: ProfileRow) {
  return {
    displayName: profile.display_name,
    address: profile.address,
    phone: profile.phone,
    email: profile.email,
    taxLabel: profile.tax_label,
    taxNumber: profile.tax_number,
    tin: profile.tin,
    registrationNumber: profile.registration_number,
    footer: profile.footer,
    logoJpegBase64: profile.logo_jpeg_base64,
    brandColour: profile.brand_colour,
  };
}

/** Gap-free: the counter row is locked by the update, so two issues can never share a number. */
async function takeNumber(tx: Tx, ctx: Ctx, prefix: string, year: number) {
  const rows = await tx.execute<{ last_number: number }>(sql`
    insert into app.release_note_counters (tenant_id, legal_entity_id, doc_year, last_number)
    values (${ctx.tenantId}, ${ctx.legalEntityId}, ${year}, 1)
    on conflict (tenant_id, legal_entity_id, doc_year)
    do update set last_number = app.release_note_counters.last_number + 1
    returning last_number
  `);
  const sequence = Number(rows[0]!.last_number);
  return { sequence, number: formatReleaseNoteNumber(prefix, year, sequence) };
}

export async function issueReleaseNoteInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'IssueReleaseNote'>,
) {
  const current = await lockNote(tx, ctx, input.documentId);
  if (current.status !== 'DRAFT') {
    throw new AppError('INVARIANT_VIOLATION', 'This release note has already been issued');
  }
  assertVersion(current.version, input.expectedVersion, 'The draft');
  // The person may choose the date at the moment of issuing (the day it was written, today, or any
  // other). It moves the draft's own date first, so the printed date and the numbering year agree.
  let issueDate = current.issue_date;
  if (input.issueDate && input.issueDate !== current.issue_date) {
    const parsed = new Date(`${input.issueDate}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== input.issueDate) {
      throw new AppError('VALIDATION_FAILED', 'That is not a real date');
    }
    const until = (
      await tx.execute<{ valid_until: string | null }>(sql`
        select valid_until::text as valid_until from app.release_notes
        where tenant_id = ${ctx.tenantId} and id = ${current.id}
      `)
    )[0]?.valid_until;
    if (until && until < input.issueDate) {
      throw new AppError(
        'VALIDATION_FAILED',
        'The valid-until date is before the date you chose. Edit the draft to change it first',
      );
    }
    issueDate = input.issueDate;
  }
  const noSOrd = await tx.execute<{
    description: string;
    s_ord_number: string;
    product_id: string | null;
    quantity: string;
    unit_label: string;
  }>(sql`
    select description, s_ord_number, product_id, quantity::text as quantity, unit_label
    from app.release_note_lines
    where tenant_id = ${ctx.tenantId} and document_id = ${current.id} and revision = ${current.revision}
    order by line_no
  `);
  const sOrdProblems = sOrdBlockers(
    noSOrd.map((row) => ({ description: row.description, sOrdNumber: row.s_ord_number })),
  );
  if (sOrdProblems[0]) {
    throw new AppError(
      'INVARIANT_VIOLATION',
      `${sOrdProblems.join('. ')}. Open the draft, add it, then issue the note`,
    );
  }
  await assertSordsCover(
    tx,
    ctx,
    noSOrd.map((row) => ({
      sOrdNumber: row.s_ord_number,
      productId: row.product_id,
      quantity: row.quantity,
      unitLabel: row.unit_label,
    })),
  );
  const choice = {
    signMode: current.sign_mode,
    signatoryId: current.signatory_id,
    signatory2Id: current.signatory2_id,
    signatory3Id: current.signatory3_id,
    signatory4Id: current.signatory4_id,
    applyStamp: current.apply_stamp,
  };
  assertSignatureChoice(choice);

  // The stamp and a stored signature are the owner's to allow (when loaded) and the signer's role
  // to apply (now). Applying either needs the sign permission and a fresh identity check.
  let authority: Record<string, unknown> = {
    signMode: 'HAND',
    signatory: null,
    stamp: null,
    appliedBy: null,
  };
  if (needsSignAuthority(choice)) {
    authorize({
      actor: ctx.authority.authorization,
      permissionCode: 'release_note.sign',
      requestedScope: ctx.scope,
    });
    let signatory: Record<string, unknown> | null = null;
    let further: (Record<string, unknown> | null)[] = [];
    if (choice.signMode === 'STORED') {
      const slots: SignerSlot[] = [];
      const snapshots: Record<string, unknown>[] = [];
      const picks = (
        [
          { slot: 1 as const, id: choice.signatoryId, approvedBy: current.sig1_approved_by },
          { slot: 2 as const, id: choice.signatory2Id, approvedBy: current.sig2_approved_by },
          { slot: 3 as const, id: choice.signatory3Id, approvedBy: current.sig3_approved_by },
          { slot: 4 as const, id: choice.signatory4Id, approvedBy: current.sig4_approved_by },
        ] as const
      ).flatMap((pick) => (pick.id ? [{ ...pick, id: pick.id }] : []));
      for (const pick of picks) {
        const person = await loadSignatory(tx, ctx, pick.id);
        if (!person || person.status !== 'ACTIVE') {
          throw new AppError('INVARIANT_VIOLATION', 'The chosen signatory is no longer in use');
        }
        if (!person.signature_jpeg_base64 || !person.signature_authorised_by) {
          throw new AppError(
            'INVARIANT_VIOLATION',
            `${person.full_name} has no signature on file that the owner has allowed`,
          );
        }
        // A picture the printer cannot read would silently print no signature, so refuse here.
        if (!readJpeg(person.signature_jpeg_base64)) {
          throw new AppError(
            'INVARIANT_VIOLATION',
            `${person.full_name}'s stored signature picture cannot be read. Upload it again in the signer setup`,
          );
        }
        slots.push({
          slot: pick.slot,
          name: person.full_name,
          membershipId: person.membership_id,
          approvedBy: pick.approvedBy,
        });
        snapshots.push({
          signatoryId: person.id,
          name: person.full_name,
          title: person.job_title,
          contactNumber: person.contact_number,
          signatureJpegBase64: person.signature_jpeg_base64,
          allowedBy: person.signature_authorised_by,
          allowedAt: person.signature_authorised_at,
          approvedBy: pick.approvedBy,
        });
      }
      const blockers = signatureBlockers({
        slots,
        actorMembershipId: actorId(ctx),
        issuerIsOwner: isPermissionGranted({
          actor: ctx.authority.authorization,
          permissionCode: 'release_note.authority.manage',
          requestedScope: ctx.scope,
        }),
      });
      if (blockers[0]) throw new AppError('INVARIANT_VIOLATION', blockers.join('. '));
      signatory = snapshots[0] ?? null;
      further = snapshots.slice(1);
    }
    let stamp: Record<string, unknown> | null = null;
    if (choice.applyStamp) {
      const settings = await loadSettings(tx, ctx);
      if (!settings?.stamp_jpeg_base64 || !settings.stamp_authorised_by) {
        throw new AppError(
          'INVARIANT_VIOLATION',
          'There is no company stamp on file that the owner has allowed',
        );
      }
      if (!readJpeg(settings.stamp_jpeg_base64)) {
        throw new AppError(
          'INVARIANT_VIOLATION',
          'The company stamp picture cannot be read. Upload it again in the note setup',
        );
      }
      stamp = {
        stampJpegBase64: settings.stamp_jpeg_base64,
        allowedBy: settings.stamp_authorised_by,
        allowedAt: settings.stamp_authorised_at,
      };
    }
    authority = {
      signMode: choice.signMode,
      signatory,
      signatory2: further[0] ?? null,
      signatory3: further[1] ?? null,
      signatory4: further[2] ?? null,
      stamp,
      appliedBy: actorId(ctx),
    };
  }

  const lineCount = await tx.execute<{ n: string }>(sql`
    select count(*)::text as n from app.release_note_lines
    where tenant_id = ${ctx.tenantId} and document_id = ${current.id} and revision = ${current.revision}
  `);
  if (Number(lineCount[0]?.n ?? 0) < 1) {
    throw new AppError('INVARIANT_VIOLATION', 'A release note needs at least one line');
  }
  const profile = await requireProfile(tx, ctx);
  const settings = await loadSettings(tx, ctx);
  const boardMembers = current.show_letterhead ? (settings?.board_members ?? []) : [];
  const year = Number(issueDate.slice(0, 4));
  const { sequence, number } = await takeNumber(tx, ctx, settings?.number_prefix ?? 'RN', year);
  await tx.execute(sql`
    update app.release_notes set
      status = 'ISSUED', issue_date = ${issueDate}, doc_year = ${year}, doc_seq = ${sequence}, doc_number = ${number},
      letterhead = ${JSON.stringify(letterheadSnapshot(profile))}::jsonb,
      board_members = ${JSON.stringify(boardMembers)}::jsonb,
      authority = ${JSON.stringify(authority)}::jsonb,
      issued_at = now(), issued_by = ${actorId(ctx)}, version = version + 1,
      updated_by = ${actorId(ctx)}, updated_at = now()
    where tenant_id = ${ctx.tenantId} and id = ${current.id}
  `);
  // The result goes to the audit log, so it names what was applied but never carries a picture.
  return {
    documentId: current.id,
    status: 'ISSUED' as const,
    docNumber: number,
    version: current.version + 1,
    signMode: choice.signMode,
    signatoryId: choice.signMode === 'STORED' ? choice.signatoryId : null,
    signatory2Id: choice.signMode === 'STORED' ? (choice.signatory2Id ?? null) : null,
    signatory3Id: choice.signMode === 'STORED' ? (choice.signatory3Id ?? null) : null,
    signatory4Id: choice.signMode === 'STORED' ? (choice.signatory4Id ?? null) : null,
    stampApplied: choice.applyStamp,
  };
}

/**
 * A signer approves (or withdraws) the signature that is theirs, in their own login. Nobody can
 * approve for another person: the signer's linked login must be the one acting. Any edit to the
 * draft clears approvals, so a signer only ever approves the note as it stands.
 */
export async function approveReleaseNoteSignatureInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'ApproveReleaseNoteSignature'>,
) {
  const current = await lockNote(tx, ctx, input.documentId);
  if (current.status !== 'DRAFT') {
    throw new AppError('INVARIANT_VIOLATION', 'Only a draft can be approved for signing');
  }
  if (current.sign_mode !== 'STORED') {
    throw new AppError(
      'INVARIANT_VIOLATION',
      'This note is signed by hand, so there is nothing to approve',
    );
  }
  const mine: (1 | 2 | 3 | 4)[] = [];
  for (const [slot, id] of [
    [1, current.signatory_id],
    [2, current.signatory2_id],
    [3, current.signatory3_id],
    [4, current.signatory4_id],
  ] as const) {
    if (!id) continue;
    const person = await loadSignatory(tx, ctx, id);
    if (person?.membership_id && person.membership_id === actorId(ctx)) {
      mine.push(slot);
      if (input.approve && !person.signature_jpeg_base64) {
        throw new AppError(
          'INVARIANT_VIOLATION',
          'You have no stored signature yet. Add yours under Release Notes setup, then approve again',
        );
      }
      if (input.approve && !person.signature_authorised_by) {
        throw new AppError(
          'INVARIANT_VIOLATION',
          'Your stored signature has not been allowed by the owner yet, so it cannot be approved',
        );
      }
    }
  }
  if (mine.length === 0) {
    throw new AppError('FORBIDDEN', 'You are not one of the signers on this note');
  }
  const value = input.approve ? actorId(ctx) : null;
  await tx.execute(sql`
    update app.release_notes set
      ${mine.includes(1) ? sql`sig1_approved_by = ${value}, sig1_approved_at = ${input.approve ? sql`now()` : null},` : sql``}
      ${mine.includes(2) ? sql`sig2_approved_by = ${value}, sig2_approved_at = ${input.approve ? sql`now()` : null},` : sql``}
      ${mine.includes(3) ? sql`sig3_approved_by = ${value}, sig3_approved_at = ${input.approve ? sql`now()` : null},` : sql``}
      ${mine.includes(4) ? sql`sig4_approved_by = ${value}, sig4_approved_at = ${input.approve ? sql`now()` : null},` : sql``}
      updated_by = ${actorId(ctx)}, updated_at = now()
    where tenant_id = ${ctx.tenantId} and id = ${current.id}
  `);
  return {
    documentId: current.id,
    status: 'DRAFT' as const,
    version: current.version,
    approved: input.approve,
    slots: mine,
  };
}

export async function discardReleaseNoteDraftInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'DiscardReleaseNoteDraft'>,
) {
  const current = await lockNote(tx, ctx, input.documentId);
  if (current.status !== 'DRAFT') {
    throw new AppError(
      'INVARIANT_VIOLATION',
      current.status === 'DISCARDED'
        ? 'This draft has already been removed'
        : 'Only a draft can be removed. An issued release note has to be cancelled instead',
    );
  }
  assertVersion(current.version, input.expectedVersion, 'The draft');
  await tx.execute(sql`
    update app.release_notes set status = 'DISCARDED', discarded_at = now(),
      discarded_by = ${actorId(ctx)}, version = version + 1,
      updated_by = ${actorId(ctx)}, updated_at = now()
    where tenant_id = ${ctx.tenantId} and id = ${current.id}
  `);
  return {
    documentId: current.id,
    status: 'DISCARDED' as const,
    version: current.version + 1,
  };
}

export async function voidReleaseNoteInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'VoidReleaseNote'>,
) {
  const current = await lockNote(tx, ctx, input.documentId);
  if (current.status !== 'ISSUED') {
    throw new AppError(
      'INVARIANT_VIOLATION',
      current.status === 'DRAFT'
        ? 'A draft was never issued, so there is nothing to void'
        : 'This release note is already void',
    );
  }
  assertVersion(current.version, input.expectedVersion, 'The release note');
  await tx.execute(sql`
    update app.release_notes set status = 'VOIDED', voided_at = now(),
      voided_by = ${actorId(ctx)}, void_reason = ${input.reason}, version = version + 1,
      updated_by = ${actorId(ctx)}, updated_at = now()
    where tenant_id = ${ctx.tenantId} and id = ${current.id}
  `);
  return {
    documentId: current.id,
    status: 'VOIDED' as const,
    docNumber: current.doc_number,
    version: current.version + 1,
  };
}
