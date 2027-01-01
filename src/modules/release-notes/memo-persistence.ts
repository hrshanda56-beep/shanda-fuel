import 'server-only';

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AppError } from '../../platform/errors';
import { organisationProfile } from '../sales-documents/organisation-profile';
import type { ReleaseNoteContext, ReleaseNoteTransaction } from './application';
import type { ReleaseNoteCommandInput } from './contracts';
import { formatReleaseNoteNumber } from './domain';
import { lockNoicSords } from './sord-persistence';

type Tx = ReleaseNoteTransaction;
type Ctx = ReleaseNoteContext;

const actorId = (context: Ctx): string => context.authority.membership.membershipId;

/** A supplier or fuel chosen from the lists must belong to this organisation. */
async function assertKnown(tx: Tx, ctx: Ctx, table: 'suppliers' | 'products', ids: string[]) {
  for (const id of new Set(ids)) {
    const rows = await tx.execute(
      sql`select 1 from app.${sql.raw(table)} where tenant_id = ${ctx.tenantId} and id = ${id}`,
    );
    if (rows.length === 0) {
      throw new AppError(
        'VALIDATION_FAILED',
        table === 'suppliers' ? 'That supplier does not exist' : 'That fuel does not exist',
      );
    }
  }
}

export async function saveNoicMemoInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'SaveNoicMemo'>,
) {
  // The letter carries the company details as they were on the day it was made.
  const profiles = await tx.execute<{ letterhead: Record<string, unknown> }>(sql`
    select jsonb_build_object(
      'displayName', display_name, 'address', address, 'phone', phone, 'email', email,
      'tin', tin, 'registrationNumber', registration_number, 'taxLabel', tax_label,
      'taxNumber', tax_number, 'logoJpegBase64', logo_jpeg_base64, 'brandColour', brand_colour
    ) as letterhead
    from app.sales_doc_profiles
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId}
  `);
  let letterhead = profiles[0]?.letterhead;
  if (!letterhead) {
    const own = await organisationProfile(tx, ctx.tenantId, ctx.legalEntityId);
    letterhead = own && {
      displayName: own.display_name,
      address: null,
      phone: null,
      email: null,
      tin: null,
      registrationNumber: own.registration_number,
      taxLabel: own.tax_label,
      taxNumber: null,
      logoJpegBase64: null,
      brandColour: null,
    };
  }
  if (!letterhead) {
    throw new AppError('VALIDATION_FAILED', 'Add your company details first');
  }
  await assertKnown(
    tx,
    ctx,
    'suppliers',
    input.lines.flatMap((line) => (line.supplierId ? [line.supplierId] : [])),
  );
  await assertKnown(
    tx,
    ctx,
    'products',
    input.lines.flatMap((line) => (line.productId ? [line.productId] : [])),
  );

  const year = Number(input.memoDate.slice(0, 4));
  const counters = await tx.execute<{ last_number: number }>(sql`
    insert into app.noic_memo_counters (tenant_id, legal_entity_id, doc_year, last_number)
    values (${ctx.tenantId}, ${ctx.legalEntityId}, ${year}, 1)
    on conflict (tenant_id, legal_entity_id, doc_year)
    do update set last_number = app.noic_memo_counters.last_number + 1
    returning last_number
  `);
  const docNumber = formatReleaseNoteNumber('NM', year, Number(counters[0]!.last_number));
  const memoId = randomUUID();
  await tx.execute(sql`
    insert into app.noic_memos (
      id, tenant_id, legal_entity_id, doc_number, memo_date, attention, letterhead, created_by
    ) values (
      ${memoId}, ${ctx.tenantId}, ${ctx.legalEntityId}, ${docNumber}, ${input.memoDate},
      ${input.attention}, ${JSON.stringify(letterhead)}::jsonb, ${actorId(ctx)}
    )
  `);
  for (const [index, line] of input.lines.entries()) {
    await tx.execute(sql`
      insert into app.noic_memo_lines (
        tenant_id, memo_id, line_no, line_date, supplier_id, supplier_name, release_ref,
        product_id, fuel_type, current_balance_m3, quantity_m3, location
      ) values (
        ${ctx.tenantId}, ${memoId}, ${index + 1}, ${line.lineDate}, ${line.supplierId ?? null},
        ${line.supplierName}, ${line.releaseRef}, ${line.productId ?? null}, ${line.fuelType},
        ${line.currentBalanceM3}, ${line.quantityM3}, ${line.location}
      )
    `);
  }
  return { memoId, docNumber };
}

export async function cancelNoicMemoInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'CancelNoicMemo'>,
) {
  // A reply being recorded at the same moment must not slip past the check below.
  await lockNoicSords(tx, ctx);
  const rows = await tx.execute<{ status: string; version: number; doc_number: string }>(sql`
    select status, version, doc_number from app.noic_memos
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId}
      and id = ${input.memoId}
    for update
  `);
  const memo = rows[0];
  if (!memo) throw new AppError('NOT_FOUND', 'That memo does not exist');
  if (Number(memo.version) !== input.expectedVersion) {
    throw new AppError('CONFLICT', 'The memo changed since it was opened; reload and try again');
  }
  if (memo.status === 'CANCELLED') {
    throw new AppError('CONFLICT', 'That memo is already cancelled');
  }
  const replies = await tx.execute(sql`
    select 1 from app.noic_sords s
    join app.noic_memo_lines l on l.tenant_id = s.tenant_id and l.id = s.memo_line_id
    where s.tenant_id = ${ctx.tenantId} and l.memo_id = ${input.memoId} and s.status = 'RECORDED'
    limit 1
  `);
  if (replies.length > 0) {
    throw new AppError(
      'INVARIANT_VIOLATION',
      'NOIC has already replied to this memo. Cancel its S-ORD numbers first',
    );
  }
  await tx.execute(sql`
    update app.noic_memos set status = 'CANCELLED', cancelled_at = now(),
      cancelled_by = ${actorId(ctx)}, cancel_reason = ${input.reason}, version = version + 1
    where tenant_id = ${ctx.tenantId} and id = ${input.memoId}
  `);
  return { memoId: input.memoId, docNumber: memo.doc_number };
}
