import 'server-only';

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { AppError } from '../../platform/errors';
import type { ReleaseNoteContext, ReleaseNoteTransaction } from './application';
import type { ReleaseNoteCommandInput } from './contracts';
import { litresText, sordKey, sordProblems, type SordBalance } from './sord';

type Tx = ReleaseNoteTransaction;
type Ctx = ReleaseNoteContext;

const actorId = (context: Ctx): string => context.authority.membership.membershipId;

/**
 * One at a time for a company: recording, cancelling and drawing down S-ORDs. Without it two notes
 * issued together could each see the same litres as still there.
 */
export async function lockNoicSords(tx: Tx, ctx: Ctx): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`noic-sord:${ctx.tenantId}:${ctx.legalEntityId}`}, 0))`,
  );
}

/** Litres already on issued release notes carrying this number. */
export const drawnByNumber = (
  ctx: { tenantId: string; legalEntityId: string },
  key: unknown,
) => sql`
  select coalesce(sum(l.quantity), 0) from app.release_note_lines l
  join app.release_notes n
    on n.tenant_id = l.tenant_id and n.id = l.document_id and n.revision = l.revision
  where n.tenant_id = ${ctx.tenantId} and n.legal_entity_id = ${ctx.legalEntityId}
    and n.status = 'ISSUED' and upper(replace(l.s_ord_number, ' ', '')) = ${key}`;

/** Refuses to issue a note that takes more fuel than a recorded S-ORD has left. */
export async function assertSordsCover(
  tx: Tx,
  ctx: Ctx,
  lines: readonly {
    sOrdNumber: string;
    productId: string | null;
    quantity: string;
    unitLabel: string;
  }[],
): Promise<void> {
  await lockNoicSords(tx, ctx);
  const balances: SordBalance[] = [];
  for (const key of new Set(lines.map((line) => sordKey(line.sOrdNumber)))) {
    const rows = await tx.execute<{
      sord_number: string;
      product_id: string | null;
      fuel_type: string;
      left_litres: string;
    }>(sql`
      select s.sord_number, s.product_id, s.fuel_type,
             (s.litres - (${drawnByNumber(ctx, key)}))::numeric(18, 3)::text as left_litres
      from app.noic_sords s
      where s.tenant_id = ${ctx.tenantId} and s.legal_entity_id = ${ctx.legalEntityId}
        and s.status = 'RECORDED' and s.number_key = ${key}
    `);
    const row = rows[0];
    if (row) {
      balances.push({
        sordNumber: row.sord_number,
        productId: row.product_id,
        fuelType: row.fuel_type,
        leftLitres: row.left_litres,
      });
    }
  }
  const problems = sordProblems(lines, balances);
  if (problems.length) throw new AppError('INVARIANT_VIOLATION', problems.join('. '));
}

export async function recordNoicSordInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'RecordNoicSord'>,
) {
  await lockNoicSords(tx, ctx);
  const lines = await tx.execute<{ status: string }>(sql`
    select m.status from app.noic_memo_lines l
    join app.noic_memos m on m.tenant_id = l.tenant_id and m.id = l.memo_id
    where l.tenant_id = ${ctx.tenantId} and m.legal_entity_id = ${ctx.legalEntityId}
      and l.id = ${input.memoLineId}
  `);
  if (!lines[0]) throw new AppError('NOT_FOUND', 'That memo line does not exist');
  if (lines[0].status === 'CANCELLED') {
    throw new AppError('CONFLICT', 'That memo was cancelled');
  }
  if (input.productId) {
    const known = await tx.execute(sql`
      select 1 from app.products where tenant_id = ${ctx.tenantId} and id = ${input.productId}
    `);
    if (known.length === 0) throw new AppError('VALIDATION_FAILED', 'That fuel does not exist');
  }
  const key = sordKey(input.sordNumber);
  const taken = await tx.execute(sql`
    select 1 from app.noic_sords
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId}
      and status = 'RECORDED' and number_key = ${key}
  `);
  if (taken.length > 0) throw new AppError('CONFLICT', 'That S-ORD number is already recorded');
  // Notes issued before the number was recorded already count against it.
  const drawn = await tx.execute<{ litres: string; over: boolean }>(sql`
    select d.litres::numeric(18, 3)::text as litres, d.litres > ${input.litres}::numeric as over
    from (select (${drawnByNumber(ctx, key)}) as litres) d
  `);
  if (drawn[0]?.over) {
    throw new AppError(
      'VALIDATION_FAILED',
      `Release notes already take ${litresText(drawn[0].litres)} litres from this number`,
    );
  }
  const sordId = randomUUID();
  await tx.execute(sql`
    insert into app.noic_sords (
      id, tenant_id, legal_entity_id, memo_line_id, sord_number, sord_date, depot_name,
      product_id, fuel_type, litres, external_doc_no, created_by
    ) values (
      ${sordId}, ${ctx.tenantId}, ${ctx.legalEntityId}, ${input.memoLineId}, ${input.sordNumber},
      ${input.sordDate}, ${input.depotName}, ${input.productId ?? null}, ${input.fuelType},
      ${input.litres}, ${input.externalDocNo ?? null}, ${actorId(ctx)}
    )
  `);
  return { sordId, sordNumber: input.sordNumber };
}

export async function cancelNoicSordInTransaction(
  tx: Tx,
  ctx: Ctx,
  input: ReleaseNoteCommandInput<'CancelNoicSord'>,
) {
  await lockNoicSords(tx, ctx);
  const rows = await tx.execute<{
    status: string;
    version: number;
    sord_number: string;
    number_key: string;
  }>(sql`
    select status, version, sord_number, number_key from app.noic_sords
    where tenant_id = ${ctx.tenantId} and legal_entity_id = ${ctx.legalEntityId}
      and id = ${input.sordId}
  `);
  const sord = rows[0];
  if (!sord) throw new AppError('NOT_FOUND', 'That S-ORD does not exist');
  if (Number(sord.version) !== input.expectedVersion) {
    throw new AppError('CONFLICT', 'The S-ORD changed since it was opened; reload and try again');
  }
  if (sord.status === 'CANCELLED') {
    throw new AppError('CONFLICT', 'That S-ORD is already cancelled');
  }
  const drawn = await tx.execute<{ used: boolean }>(
    sql`select (${drawnByNumber(ctx, sord.number_key)}) > 0 as used`,
  );
  if (drawn[0]?.used) {
    throw new AppError(
      'INVARIANT_VIOLATION',
      'Release notes already take fuel from this S-ORD. Cancel those notes first',
    );
  }
  await tx.execute(sql`
    update app.noic_sords set status = 'CANCELLED', cancelled_at = now(),
      cancelled_by = ${actorId(ctx)}, cancel_reason = ${input.reason}, version = version + 1
    where tenant_id = ${ctx.tenantId} and id = ${input.sordId}
  `);
  return { sordId: input.sordId, sordNumber: sord.sord_number };
}
