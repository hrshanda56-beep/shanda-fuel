import 'server-only';

import { sql } from 'drizzle-orm';
import { withTenantTransaction } from '../../platform/db/transaction';
import { isAccessRefusal } from '../../platform/errors';
import { observeError } from '../../platform/observability';
import type { AuthenticatedActorContext } from '../identity';
import { readReleaseNoteContext, releaseNoteScopeQuerySchema } from './queries';
import { depotFuel, type DepotFuel } from './sord';

export type NoicSord = {
  id: string;
  status: 'RECORDED' | 'CANCELLED';
  sordNumber: string;
  sordDate: string;
  depotName: string;
  productId: string | null;
  fuelType: string;
  litres: string;
  leftLitres: string;
  externalDocNo: string | null;
  cancelReason: string | null;
  version: number;
  memoLineId: string;
  memoId: string;
  memoNumber: string;
  supplierName: string;
  releaseRef: string;
  /** Issued release notes taking fuel from it. */
  notes: { id: string; docNumber: string; issueDate: string; litres: string }[];
};

/** A memo line NOIC has not yet answered in full. */
export type WaitingMemoLine = {
  memoLineId: string;
  memoNumber: string;
  supplierName: string;
  releaseRef: string;
  productId: string | null;
  fuelType: string;
  location: string;
  /** Litres asked for, less litres already recorded against the line. */
  waitingLitres: string;
};

export type NoicSordScreen = { sords: NoicSord[]; waiting: WaitingMemoLine[] };

/** The newest 500 S-ORDs of one company, and the memo lines still waiting for NOIC. */
export async function getNoicSordScreenFromRequest(
  request: Request,
  rawInput: unknown,
  actor?: AuthenticatedActorContext,
): Promise<NoicSordScreen> {
  const input = releaseNoteScopeQuerySchema.parse(rawInput);
  const context = await readReleaseNoteContext(request, input, actor);
  return withTenantTransaction(context.authority.transaction, async (transaction) => {
    const sords = await transaction.execute<NoicSord>(sql`
      select s.id, s.status, s.sord_number as "sordNumber", s.sord_date::text as "sordDate",
        s.depot_name as "depotName", s.product_id as "productId", s.fuel_type as "fuelType",
        s.litres::text as litres,
        (s.litres - coalesce(d.drawn, 0))::numeric(18, 3)::text as "leftLitres",
        s.external_doc_no as "externalDocNo", s.cancel_reason as "cancelReason", s.version,
        s.memo_line_id as "memoLineId", m.id as "memoId", m.doc_number as "memoNumber",
        l.supplier_name as "supplierName", l.release_ref as "releaseRef",
        coalesce(d.notes, '[]'::jsonb) as notes
      from app.noic_sords s
      join app.noic_memo_lines l on l.tenant_id = s.tenant_id and l.id = s.memo_line_id
      join app.noic_memos m on m.tenant_id = l.tenant_id and m.id = l.memo_id
      left join lateral (
        select sum(x.litres) as drawn,
               jsonb_agg(jsonb_build_object(
                 'id', x.id, 'docNumber', x.doc_number, 'issueDate', x.issue_date::text,
                 'litres', x.litres::text
               ) order by x.issue_date, x.doc_number) as notes
        from (
          select n.id, n.doc_number, n.issue_date, sum(nl.quantity) as litres
          from app.release_note_lines nl
          join app.release_notes n
            on n.tenant_id = nl.tenant_id and n.id = nl.document_id and n.revision = nl.revision
          where n.tenant_id = s.tenant_id and n.legal_entity_id = s.legal_entity_id
            and n.status = 'ISSUED' and upper(replace(nl.s_ord_number, ' ', '')) = s.number_key
            and s.status = 'RECORDED'
          group by n.id, n.doc_number, n.issue_date
        ) x
      ) d on true
      where s.tenant_id = ${context.tenantId} and s.legal_entity_id = ${context.legalEntityId}
      order by s.created_at desc limit 500
    `);
    const waiting = await transaction.execute<WaitingMemoLine>(sql`
      select l.id as "memoLineId", m.doc_number as "memoNumber",
        l.supplier_name as "supplierName", l.release_ref as "releaseRef",
        l.product_id as "productId", l.fuel_type as "fuelType", l.location,
        (l.quantity_m3 * 1000 - coalesce(a.litres, 0))::numeric(18, 3)::text as "waitingLitres"
      from app.noic_memo_lines l
      join app.noic_memos m on m.tenant_id = l.tenant_id and m.id = l.memo_id
      left join lateral (
        select sum(s.litres) as litres from app.noic_sords s
        where s.tenant_id = l.tenant_id and s.memo_line_id = l.id and s.status = 'RECORDED'
      ) a on true
      where m.tenant_id = ${context.tenantId} and m.legal_entity_id = ${context.legalEntityId}
        and m.status = 'SAVED' and l.quantity_m3 * 1000 > coalesce(a.litres, 0)
      order by m.created_at, l.line_no limit 500
    `);
    return {
      sords: sords.map((row) => ({ ...row, version: Number(row.version) })),
      waiting: [...waiting],
    };
  });
}

/**
 * Litres still to collect at each depot, for the stock screens. `null` leaves the card out: for
 * people who may not see release notes, and when the read fails, which must not take the station's
 * stock page down with it.
 */
export async function getNoicDepotFuelFromRequest(
  request: Request,
  input: { tenantId: string; legalEntityId: string },
): Promise<DepotFuel[] | null> {
  try {
    const screen = await getNoicSordScreenFromRequest(request, input);
    return depotFuel(screen.sords);
  } catch (error) {
    if (!isAccessRefusal(error)) observeError(request, error, 'noic.depot-fuel.read');
    return null;
  }
}
