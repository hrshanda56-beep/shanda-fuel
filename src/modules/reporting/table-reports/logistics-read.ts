import 'server-only';

import { sql } from 'drizzle-orm';
import { TABLE_REPORT_ROW_LIMIT } from './definitions';
import { withTotals } from './logistics';
import type { TableReportReader } from './read';

const limit = sql.raw(String(TABLE_REPORT_ROW_LIMIT + 1));

export const readSordBalances: TableReportReader = async (transaction, filters) => {
  const rows = await transaction.execute<Record<string, string>>(sql`
    select s.sord_date::text as date, s.sord_number as sord, m.doc_number as memo,
      l.supplier_name as supplier, s.depot_name as depot, s.fuel_type as fuel,
      s.litres::text as released, coalesce(d.drawn, 0)::numeric(18, 3)::text as drawn,
      (s.litres - coalesce(d.drawn, 0))::numeric(18, 3)::text as left
    from app.noic_sords s
    join app.noic_memo_lines l on l.tenant_id = s.tenant_id and l.id = s.memo_line_id
    join app.noic_memos m on m.tenant_id = l.tenant_id and m.id = l.memo_id
    left join lateral (
      select sum(nl.quantity) as drawn
      from app.release_note_lines nl
      join app.release_notes n
        on n.tenant_id = nl.tenant_id and n.id = nl.document_id and n.revision = nl.revision
      where n.tenant_id = s.tenant_id and n.legal_entity_id = s.legal_entity_id
        and n.status = 'ISSUED' and upper(replace(nl.s_ord_number, ' ', '')) = s.number_key
    ) d on true
    where s.tenant_id = ${filters.tenantId} and s.status = 'RECORDED'
      and s.sord_date between ${filters.fromDate} and ${filters.toDate}
    order by s.sord_date desc, s.sord_number
    limit ${limit}
  `);
  return withTotals([...rows], 'fuel', { released: 3, drawn: 3, left: 3 });
};

export const readReleaseNoteRegister: TableReportReader = async (transaction, filters) => {
  const rows = await transaction.execute<Record<string, string | null>>(sql`
    select n.issue_date::text as date, n.doc_number as note, n.depot_name as depot,
      concat_ws(' + ', n.truck_reg, n.trailer_reg) as truck, n.transporter_name as transporter,
      n.driver_name as driver, l.s_ord_number as sord, l.description as fuel,
      l.quantity::text as quantity, l.unit_label as unit
    from app.release_notes n
    join app.release_note_lines l
      on l.tenant_id = n.tenant_id and l.document_id = n.id and l.revision = n.revision
    where n.tenant_id = ${filters.tenantId} and n.status = 'ISSUED'
      and n.issue_date between ${filters.fromDate} and ${filters.toDate}
    order by n.issue_date desc, n.doc_number desc, l.line_no
    limit ${limit}
  `);
  return [...rows];
};

export const readTransportCharges: TableReportReader = async (transaction, filters) => {
  const rows = await transaction.execute<{
    date: string;
    transporter: string | null;
    destination: string;
    delivery_note: string;
    loaded: string;
    received: string | null;
    rate: string | null;
    charge: string | null;
    shorts: string | null;
    payable: string | null;
  }>(sql`
    select x.date, x.transporter, x.destination, x.delivery_note, x.loaded::text as loaded,
      x.received::text as received, x.rate::text as rate,
      round(x.received * x.rate, 4)::text as charge, x.shorts::text as shorts,
      (round(x.received * x.rate, 4) - coalesce(x.shorts, 0))::text as payable
    from (
      select d.business_date::text as date,
        coalesce(t.legal_name, nullif(btrim(d.transporter), ''), p.transporter_name)
          as transporter,
        st.name as destination, d.delivery_note_number as delivery_note,
        d.note_quantity_litres as loaded, d.actual_quantity_litres as received,
        p.rate_per_litre as rate, p.shorts_amount as shorts
      from app.fuel_deliveries d
      join app.stations st on st.tenant_id = d.tenant_id and st.id = d.station_id
      left join app.suppliers t on t.tenant_id = d.tenant_id and t.id = d.transporter_supplier_id
      left join app.delivery_transport_prices p
        on p.tenant_id = d.tenant_id and p.delivery_id = d.id
      where d.tenant_id = ${filters.tenantId} and d.status <> 'CANCELLED'
        and d.business_date::text between ${filters.fromDate} and ${filters.toDate}
      union all
      select c.load_date::text, nullif(btrim(c.transporter_name), ''),
        c.customer_name || ', ' || c.destination, c.delivery_note_number,
        c.litres_loaded, c.litres_delivered, c.rate_per_litre, c.shorts_amount
      from app.customer_loads c
      where c.tenant_id = ${filters.tenantId} and c.status = 'RECORDED'
        and c.load_date between ${filters.fromDate} and ${filters.toDate}
    ) x
    where x.transporter is not null or x.rate is not null
    order by x.date desc, x.transporter, x.delivery_note
    limit ${limit}
  `);
  return withTotals(
    rows.map((row) => ({
      date: row.date,
      transporter: row.transporter ?? 'Not given',
      destination: row.destination,
      deliveryNote: row.delivery_note,
      loaded: row.loaded,
      received: row.received,
      rate: row.rate,
      charge: row.charge,
      shorts: row.shorts,
      payable: row.payable,
    })),
    'transporter',
    { loaded: 3, received: 3, charge: 4, shorts: 4, payable: 4 },
  );
};

export const readCustomerDeliveries: TableReportReader = async (transaction, filters) => {
  const rows = await transaction.execute<Record<string, string | null>>(sql`
    select c.load_date::text as date, c.delivery_note_number as "deliveryNote",
      c.customer_name as customer, c.destination, s.legal_name as supplier, c.depot_name as depot,
      c.sord_number as sord, p.name as fuel, c.litres_loaded::text as loaded,
      c.litres_delivered::text as delivered, c.transporter_name as transporter,
      c.truck_reg as truck, c.driver_name as driver
    from app.customer_loads c
    join app.products p on p.tenant_id = c.tenant_id and p.id = c.product_id
    left join app.suppliers s on s.tenant_id = c.tenant_id and s.id = c.supplier_id
    where c.tenant_id = ${filters.tenantId} and c.status = 'RECORDED'
      and c.load_date between ${filters.fromDate} and ${filters.toDate}
    order by c.load_date desc, c.delivery_note_number
    limit ${limit}
  `);
  return withTotals([...rows], 'fuel', { loaded: 3, delivered: 3 });
};
