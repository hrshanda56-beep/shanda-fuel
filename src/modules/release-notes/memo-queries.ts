import 'server-only';

import { sql } from 'drizzle-orm';
import { withTenantTransaction } from '../../platform/db/transaction';
import { AppError } from '../../platform/errors';
import type { AuthenticatedActorContext } from '../identity';
import {
  readReleaseNoteContext,
  releaseNoteScopeQuerySchema,
  type ReleaseNoteLetterhead,
} from './queries';

export type NoicMemoLine = {
  id: string;
  lineDate: string;
  supplierId: string | null;
  supplierName: string;
  releaseRef: string;
  productId: string | null;
  fuelType: string;
  currentBalanceM3: string;
  quantityM3: string;
  location: string;
};

export type NoicMemo = {
  id: string;
  status: 'SAVED' | 'CANCELLED';
  docNumber: string;
  memoDate: string;
  attention: string;
  cancelReason: string | null;
  version: number;
  lines: NoicMemoLine[];
};

export type NoicMemoScreen = {
  memos: NoicMemo[];
  suppliers: { supplierId: string; name: string }[];
};

type MemoRow = {
  id: string;
  status: NoicMemo['status'];
  doc_number: string;
  memo_date: string;
  attention: string;
  cancel_reason: string | null;
  version: number;
  lines: NoicMemoLine[];
};

const toMemo = (row: MemoRow): NoicMemo => ({
  id: row.id,
  status: row.status,
  docNumber: row.doc_number,
  memoDate: row.memo_date,
  attention: row.attention,
  cancelReason: row.cancel_reason,
  version: Number(row.version),
  lines: row.lines,
});

/** One memo's lines as JSON; quantities are text so that nothing passes through a float. */
const LINES = sql`(
  select jsonb_agg(jsonb_build_object(
    'id', l.id, 'lineDate', l.line_date::text, 'supplierId', l.supplier_id, 'supplierName', l.supplier_name,
    'releaseRef', l.release_ref, 'productId', l.product_id, 'fuelType', l.fuel_type,
    'currentBalanceM3', l.current_balance_m3::text, 'quantityM3', l.quantity_m3::text,
    'location', l.location
  ) order by l.line_no)
  from app.noic_memo_lines l where l.tenant_id = m.tenant_id and l.memo_id = m.id
) as lines`;

const COLUMNS = sql`m.id, m.status, m.doc_number, m.memo_date::text as memo_date, m.attention,
  m.cancel_reason, m.version`;

/** The newest 200 memos of one company, and the suppliers to choose from. */
export async function getNoicMemoScreenFromRequest(
  request: Request,
  rawInput: unknown,
  actor?: AuthenticatedActorContext,
): Promise<NoicMemoScreen> {
  const input = releaseNoteScopeQuerySchema.parse(rawInput);
  const context = await readReleaseNoteContext(request, input, actor);
  return withTenantTransaction(context.authority.transaction, async (transaction) => {
    const memos = await transaction.execute<MemoRow>(sql`
      select ${COLUMNS}, ${LINES} from app.noic_memos m
      where m.tenant_id = ${context.tenantId} and m.legal_entity_id = ${context.legalEntityId}
      order by m.created_at desc limit 200
    `);
    const suppliers = await transaction.execute<{ id: string; legal_name: string }>(sql`
      select id, legal_name from app.suppliers
      where tenant_id = ${context.tenantId} and provides_fuel order by legal_name limit 500
    `);
    return {
      memos: memos.map(toMemo),
      suppliers: suppliers.map((row) => ({ supplierId: row.id, name: row.legal_name })),
    };
  });
}

/** One memo with the company details it was saved with, for the PDF. */
export async function getNoicMemoForPrintFromRequest(
  request: Request,
  input: { tenantId: string; legalEntityId: string; memoId: string },
  actor?: AuthenticatedActorContext,
): Promise<NoicMemo & { letterhead: ReleaseNoteLetterhead }> {
  const context = await readReleaseNoteContext(request, input, actor);
  return withTenantTransaction(context.authority.transaction, async (transaction) => {
    const rows = await transaction.execute<MemoRow & { letterhead: ReleaseNoteLetterhead }>(sql`
      select ${COLUMNS}, m.letterhead, ${LINES} from app.noic_memos m
      where m.tenant_id = ${context.tenantId} and m.legal_entity_id = ${context.legalEntityId}
        and m.id = ${input.memoId}
    `);
    const row = rows[0];
    if (!row) throw new AppError('NOT_FOUND', 'That memo does not exist');
    return { ...toMemo(row), letterhead: row.letterhead };
  });
}
