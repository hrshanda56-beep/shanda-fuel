'use client';

import { useEffect, useMemo, useState, type CSSProperties } from 'react';

import { Icon } from '../../../design-system/icons';
import { formatQuantity, formatStatusLabel } from '../../../design-system/formatters';
import { LoadingState, type StatusTone } from '../../../design-system/primitives';
import { CashDonut, sumDecimals, type DonutSlice } from '../../cash/ui/cash-visuals';
import { formatTileMoney } from '../../reporting/format';
import {
  buildStatement,
  NOT_AVAILABLE,
  NOT_RECORDED,
  statementToCsv,
  type ReconciliationDetail,
  type Statement,
  type StatementSection,
} from './reconciliation-statement';
import { InfoTip } from '@/design-system/info-tip';
import { NoChartData } from '@/design-system/column-chart';
import { FilterPills } from '@/design-system/tabs';

export type QueueItem = Readonly<{
  id: string;
  shiftId: string | null;
  state: string;
  revision: number | null;
  revisionState: string | null;
  updatedAt: string | null;
  submittedAt: string | null;
  returnedAt: string | null;
  approvedAt: string | null;
  returnReason: string | null;
}>;

type Group = 'returned' | 'review' | 'draft' | 'approved';
type Filter = 'all' | Group;
type Action = { href: string; label: string; primary: boolean };

const CURRENCY = 'USD';

const FILTERS: ReadonlyArray<{ value: Filter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'returned', label: 'Returned' },
  { value: 'review', label: 'In review' },
  { value: 'draft', label: 'Draft' },
  { value: 'approved', label: 'Approved' },
];

export function groupOf(state: string): Group {
  if (state === 'RETURNED') return 'returned';
  if (state === 'SUBMITTED' || state === 'PENDING_APPROVAL') return 'review';
  if (state === 'DRAFT') return 'draft';
  return 'approved';
}

/** Exceptions first: returned, then waiting for review, then drafts, then the rest. */
const RANK: Record<Group, number> = { returned: 0, review: 1, draft: 2, approved: 3 };

const money = (value: string | null | undefined) => formatTileMoney(value, CURRENCY);

/** Reads the figures of one reconciliation through the existing read-only endpoint. */
function useDetails(items: readonly QueueItem[], tenantId: string, stationId: string) {
  const [details, setDetails] = useState<Record<string, ReconciliationDetail | null>>({});

  // Keyed on the ids, not the array: the parent hands over a fresh array on every refresh, which
  // used to cancel the fetches mid-flight and leave "Loading shift figures" on screen.
  const idKey = items.map((item) => item.id).join(',');

  useEffect(() => {
    let stopped = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 15000);
    for (const id of idKey ? idKey.split(',') : []) {
      void (async () => {
        let detail: ReconciliationDetail | null = null;
        try {
          const params = new URLSearchParams({ tenantId, stationId });
          const response = await fetch(`/api/forecourt/reconciliations/${id}?${params}`, {
            cache: 'no-store',
            signal: controller.signal,
          });
          if (response.ok) {
            const body = (await response.json()) as Partial<ReconciliationDetail>;
            const ready =
              typeof body.totals?.expectedSales === 'string' &&
              typeof body.totals.accountedSales === 'string' &&
              typeof body.totals.salesVariance === 'string' &&
              Array.isArray(body.readings) &&
              Array.isArray(body.payments) &&
              Array.isArray(body.expenses);
            if (ready) detail = body as ReconciliationDetail;
          }
        } catch {
          detail = null;
        }
        if (!stopped) setDetails((current) => ({ ...current, [id]: detail }));
      })();
    }
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [idKey, tenantId, stationId]);

  return { details, loaded: items.every((item) => item.id in details) };
}

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** Round axis: five equal steps of 1, 2, 2.5, 5 or 10 times a power of ten that cover the data. */
function axisScale(max: number): { top: number; ticks: number[] } {
  const intervals = 5;
  if (!(max > 0))
    return { top: intervals, ticks: Array.from({ length: intervals + 1 }, (_, i) => i) };
  const rough = max / intervals;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * magnitude >= rough) ?? 10) * magnitude;
  return {
    top: step * intervals,
    ticks: Array.from({ length: intervals + 1 }, (_, i) => step * i),
  };
}

/** Expected against accounted sales for each shift. Bar heights are presentation only. */
function SalesBars({
  rows,
}: {
  rows: ReadonlyArray<{ id: string; label: string; expected: string; accounted: string }>;
}) {
  const values = rows.flatMap((row) => [Number(row.expected), Number(row.accounted)]);
  const highest = Math.max(...values.filter(Number.isFinite), 0);
  if (!(highest > 0)) return <NoChartData label="Sales by shift" />;
  const { top, ticks } = axisScale(highest);
  const height = (value: string) => `${Math.max((Math.max(Number(value), 0) / top) * 100, 1)}%`;
  return (
    <figure
      className="recon-bars"
      style={{ '--recon-ticks': ticks.length - 1 } as CSSProperties}
      aria-label={`Sales by shift: ${rows.map((row) => `${row.label} expected ${money(row.expected)}, accounted ${money(row.accounted)}`).join('; ')}`}
    >
      <p className="recon-bars-unit" aria-hidden="true">
        Sales in {CURRENCY}
      </p>
      <div className="recon-bars-plot">
        <div className="recon-bars-axis" aria-hidden="true">
          {[...ticks].reverse().map((tick) => (
            <span key={tick}>{whole.format(tick)}</span>
          ))}
        </div>
        <div className="recon-bars-columns">
          {rows.map((row) => (
            <div key={row.id} className="recon-bars-col">
              <div className="recon-bars-pair">
                {(['expected', 'accounted'] as const).map((kind) => (
                  <div
                    key={kind}
                    className="recon-bar-slot"
                    style={{ height: height(row[kind]) }}
                    title={`${kind === 'expected' ? 'Expected' : 'Accounted'} ${money(row[kind])}`}
                  >
                    <span className="recon-bar-value">{whole.format(Number(row[kind]))}</span>
                    <span className="recon-bar" data-kind={kind} />
                  </div>
                ))}
              </div>
              <span className="recon-bars-label">{row.label}</span>
            </div>
          ))}
        </div>
      </div>
      <figcaption className="recon-bars-key">
        <span data-kind="expected">Expected from meters</span>
        <span data-kind="accounted">Accounted for</span>
      </figcaption>
    </figure>
  );
}

function download(contents: string, fileName: string) {
  const blob = new Blob(['﻿', contents], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function LedgerRow({
  label,
  value,
  strong,
  tone,
}: {
  label: string;
  value: string | null;
  strong?: boolean;
  tone?: 'critical';
}) {
  // An absent figure stays on the page and says so; it is never hidden or shown as 0.00.
  return (
    <tr data-strong={strong || undefined}>
      <th scope="row">{label}</th>
      {value === null ? (
        <td data-missing="true">{NOT_RECORDED}</td>
      ) : (
        <td data-tone={tone}>{money(value)}</td>
      )}
    </tr>
  );
}

const nonZero = (value: string | null) => value !== null && Number(value) !== 0;

const ACRONYMS: Record<string, string> = { POS: 'POS', ECOCASH: 'EcoCash', EFT: 'EFT' };
const methodName = (value: string) =>
  ACRONYMS[value.trim().toUpperCase()] ?? formatStatusLabel(value);

const signed = (value: string) => `${Number(value) > 0 ? '+' : ''}${money(value)}`;

function BreakdownRow({
  label,
  detail,
  value,
  strong,
  tone,
}: {
  label: string;
  detail?: string | null;
  value: string;
  strong?: boolean;
  tone?: 'critical';
}) {
  return (
    <div className="recon-break-row" data-strong={strong || undefined}>
      <span className="recon-break-label">
        {label}
        {detail ? <small>{detail}</small> : null}
      </span>
      <span className="recon-break-value" data-tone={tone}>
        {value}
      </span>
    </div>
  );
}

/** Every figure and every explanation for one day's sheet, in the order it was filled in. */
function Breakdown({ detail }: { detail: ReconciliationDetail }) {
  const approvalNote = detail.approvalNote;
  const unitOf = (productId?: string) =>
    (detail.tanks ?? []).find((tank) => tank.productId === productId)?.unit;
  const soldUnits = new Set(
    detail.readings.map((reading) => unitOf(reading.productId) ?? 'LITRES'),
  );
  // Litres and kilograms cannot be added together, so a mixed day lists only the nozzle count.
  const soldUnit = soldUnits.size === 1 ? [...soldUnits][0] : undefined;
  const litres = sumDecimals(detail.readings.map((reading) => reading.litresSold));
  const expenseTotal = sumDecimals(detail.expenses.map((expense) => expense.amount));
  const paymentTotal = sumDecimals(detail.payments.map((payment) => payment.amount));
  const join = (...parts: Array<string | null | undefined>) =>
    parts.filter((part) => part && part.trim()).join(' · ') || null;
  const cash = detail.cash;
  const tanks = (detail.tanks ?? []).flatMap((tank) => {
    const dip = detail.dips?.find((entry) => entry.tankId === tank.tankId);
    const variance = detail.totals.stockVariance?.[tank.tankId];
    return dip ? [{ tank, dip, variance }] : [];
  });
  const explanations = (detail.explanations ?? []).filter((entry) => entry.explanation.trim());
  return (
    <div className="recon-breakdown">
      <section>
        <h4>Sales</h4>
        <BreakdownRow
          label="Expected sales"
          detail={`${detail.readings.length} ${detail.readings.length === 1 ? 'nozzle' : 'nozzles'}, ${soldUnit ? `${formatQuantity(litres, soldUnit)} sold` : 'sold in more than one unit'}`}
          value={money(detail.totals.expectedSales)}
          strong
        />
      </section>

      <section>
        <h4>How it was paid</h4>
        {detail.payments.length === 0 ? (
          <p className="recon-break-none">No payments were entered.</p>
        ) : (
          detail.payments.map((payment) => (
            <BreakdownRow
              key={payment.id}
              label={methodName(payment.method)}
              detail={join(payment.beneficiaryName, payment.reference, payment.note)}
              value={money(payment.amount)}
            />
          ))
        )}
        <BreakdownRow label="Total paid" value={money(paymentTotal)} strong />
      </section>

      <section>
        <h4>Expenses</h4>
        {detail.expenses.length === 0 ? (
          <p className="recon-break-none">No expenses were entered.</p>
        ) : (
          detail.expenses.map((expense) => (
            <BreakdownRow
              key={expense.id}
              label={expense.description || formatStatusLabel(expense.category)}
              detail={join(
                expense.description ? formatStatusLabel(expense.category) : null,
                `Paid by ${methodName(expense.paymentMethod)}`,
                expense.personPaid,
                expense.reference,
              )}
              value={money(expense.amount)}
            />
          ))
        )}
        <BreakdownRow label="Total expenses" value={money(expenseTotal)} strong />
      </section>

      <section>
        <h4>Result for the sales</h4>
        <BreakdownRow label="Accounted for" value={money(detail.totals.accountedSales)} />
        <BreakdownRow
          label="Difference from expected sales"
          value={signed(detail.totals.salesVariance)}
          strong
          tone={nonZero(detail.totals.salesVariance) ? 'critical' : undefined}
        />
      </section>

      <section>
        <h4>Cash</h4>
        {cash ? (
          <>
            {cash.expectedPhysicalCash !== undefined ? (
              <BreakdownRow
                label="Cash that should have come in"
                value={money(cash.expectedPhysicalCash)}
              />
            ) : null}
            {cash.cashPaidExpenses !== undefined ? (
              <BreakdownRow
                label="Less cash paid out as expenses"
                value={money(cash.cashPaidExpenses)}
              />
            ) : null}
            <BreakdownRow label="Cash expected in the till" value={money(cash.netExpectedCash)} />
            <BreakdownRow label="Cash counted" value={money(cash.countedCash)} />
            <BreakdownRow
              label="Difference in cash"
              value={signed(detail.totals.cashVariance ?? cash.cashVariance)}
              strong
              tone={
                nonZero(detail.totals.cashVariance ?? cash.cashVariance) ? 'critical' : undefined
              }
            />
          </>
        ) : (
          <p className="recon-break-none">Cash has not been counted yet.</p>
        )}
      </section>

      {tanks.length > 0 || (detail.deliveries?.length ?? 0) > 0 ? (
        <section>
          <h4>Tanks and deliveries</h4>
          {tanks.map(({ tank, dip, variance }) => (
            <BreakdownRow
              key={tank.tankId}
              label={tank.productName}
              detail={
                variance === undefined
                  ? 'Dipped, nothing to compare with'
                  : `${Number(variance) > 0 ? '+' : ''}${formatQuantity(variance, tank.unit)} from what was expected`
              }
              value={formatQuantity(dip.physicalLitres, tank.unit)}
            />
          ))}
          {(detail.deliveries ?? []).map((delivery) => (
            <BreakdownRow
              key={delivery.deliveryNoteNumber}
              label={`Delivery ${delivery.deliveryNoteNumber}`}
              value={formatQuantity(delivery.actualQuantityLitres, unitOf(delivery.productId))}
            />
          ))}
        </section>
      ) : null}

      {explanations.length > 0 || approvalNote ? (
        <section className="recon-break-wide">
          <h4>Explanations</h4>
          {explanations.map((entry) => (
            <p key={entry.category} className="recon-break-note">
              <strong>{formatStatusLabel(entry.category)}</strong>
              {entry.explanation}
            </p>
          ))}
          {approvalNote ? (
            <p className="recon-break-note">
              <strong>Approver’s note</strong>
              {approvalNote}
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

function StatementShiftBlock({
  section,
  businessDate,
}: {
  section: StatementSection;
  businessDate: string;
}) {
  // A labelled group, not a region: shifts can share a time label, and repeated
  // landmarks with the same name are not distinguishable to assistive technology.
  const headingId = `recon-ledger-${section.id}`;
  return (
    <div className="recon-ledger" role="group" aria-labelledby={headingId}>
      <div className="recon-ledger-head">
        <div className="recon-ledger-title">
          <span className="recon-ledger-date">{businessDate}</span>
          <h3 id={headingId}>{section.label}</h3>
        </div>
        <span className="recon-ledger-state">{formatStatusLabel(section.state)}</span>
      </div>
      <table>
        <tbody>
          <LedgerRow
            label={`Expected sales · ${section.nozzles} ${section.nozzles === 1 ? 'nozzle' : 'nozzles'}${section.quantityUnit ? `, ${section.litres} ${section.quantityUnit === 'KILOGRAMS' ? 'kg' : 'L'}` : ''}`}
            value={section.expectedSales}
            strong
          />
          {section.paymentLines.map((line) => (
            <LedgerRow
              key={`pay-${line.description}`}
              label={`Accounted by ${line.description}`}
              value={line.amount}
            />
          ))}
          {section.expenseLines.map((line) => (
            <LedgerRow
              key={`exp-${line.description}`}
              label={`Expenses · ${line.description}`}
              value={line.amount}
            />
          ))}
          <LedgerRow label="Accounted sales" value={section.accountedSales} strong />
          <LedgerRow
            label="Sales variance"
            value={section.salesVariance}
            strong
            tone={nonZero(section.salesVariance) ? 'critical' : undefined}
          />
          <LedgerRow label="Expected cash" value={section.expectedCash} />
          <LedgerRow label="Counted cash" value={section.countedCash} />
          <LedgerRow
            label="Cash variance"
            value={section.cashVariance}
            strong
            tone={nonZero(section.cashVariance) ? 'critical' : undefined}
          />
        </tbody>
      </table>
    </div>
  );
}

function StatementView({
  organisation,
  station,
  businessDate,
  fileStem,
  statement,
  loaded,
  onBack,
}: {
  organisation: string;
  station: string;
  businessDate: string;
  fileStem: string;
  statement: Statement;
  loaded: boolean;
  onBack: () => void;
}) {
  const [preparedAt] = useState(() => new Date());
  const prepared = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(preparedAt);
  const { totals } = statement;
  return (
    <div className="recon-statement recon-statement-grid">
      <section className="card panel cash-panel" aria-labelledby="recon-statement-title">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Statement</p>
            <h2 id="recon-statement-title">Reconciliation statement</h2>
          </div>
          <div className="recon-statement-actions">
            <button type="button" className="button button-secondary" onClick={onBack}>
              Back to overview
            </button>
            <button
              type="button"
              className="button button-secondary"
              disabled={!loaded}
              onClick={() =>
                download(
                  statementToCsv({
                    organisation,
                    station,
                    businessDate,
                    currency: CURRENCY,
                    statement,
                  }),
                  `${fileStem}.csv`,
                )
              }
            >
              Download CSV
            </button>
            <button
              type="button"
              className="button button-primary"
              disabled={!loaded}
              onClick={() => window.print()}
            >
              Print or save as PDF
            </button>
          </div>
        </div>

        {!loaded ? (
          <LoadingState label="Loading statement figures" />
        ) : (
          <>
            <dl className="recon-statement-meta">
              <div>
                <dt>Organisation</dt>
                <dd>{organisation}</dd>
              </div>
              <div>
                <dt>Station</dt>
                <dd>{station}</dd>
              </div>
              <div>
                <dt>Business date</dt>
                <dd>{businessDate}</dd>
              </div>
              <div>
                <dt>Prepared</dt>
                <dd>{prepared}</dd>
              </div>
            </dl>

            <table className="recon-summary" aria-label="Statement summary">
              <thead>
                <tr>
                  <th scope="col">Shift</th>
                  <th scope="col">Expected</th>
                  <th scope="col">Accounted</th>
                  <th scope="col">Variance</th>
                </tr>
              </thead>
              <tbody>
                {statement.sections.map((section) => (
                  <tr key={section.id}>
                    <th scope="row">{section.label}</th>
                    <td data-label="Expected">
                      <span className="recon-figure">{money(section.expectedSales)}</span>
                    </td>
                    <td data-label="Accounted">
                      <span className="recon-figure">{money(section.accountedSales)}</span>
                    </td>
                    <td
                      data-label="Variance"
                      data-tone={nonZero(section.salesVariance) ? 'critical' : undefined}
                    >
                      <span className="recon-figure">{money(section.salesVariance)}</span>
                    </td>
                  </tr>
                ))}
                {statement.missing.map((shift) => (
                  <tr key={shift.id} data-missing="true">
                    <th scope="row">{shift.label}</th>
                    <td colSpan={3}>{NOT_AVAILABLE} · figures could not be loaded</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">{totals.complete ? 'Total' : 'Total of shifts shown'}</th>
                  {totals.expectedSales === null ? (
                    <td colSpan={3} data-missing="true">
                      {NOT_AVAILABLE}
                    </td>
                  ) : (
                    <>
                      <td data-label="Expected">
                        <span className="recon-figure">{money(totals.expectedSales)}</span>
                      </td>
                      <td data-label="Accounted">
                        <span className="recon-figure">{money(totals.accountedSales)}</span>
                      </td>
                      <td
                        data-label="Variance"
                        data-tone={nonZero(totals.salesVariance) ? 'critical' : undefined}
                      >
                        <span className="recon-figure">{money(totals.salesVariance)}</span>
                      </td>
                    </>
                  )}
                </tr>
              </tfoot>
            </table>
          </>
        )}
      </section>

      {loaded ? (
        <section className="card panel cash-panel" aria-labelledby="recon-shifts-title">
          <div className="panel-heading">
            <div>
              <h2 id="recon-shifts-title">Shift details</h2>
            </div>
          </div>
          <>
            {statement.sections.length === 0 ? (
              <p className="recon-empty">
                No shift figures to show yet. They appear once a reconciliation has meter readings.
              </p>
            ) : (
              <div className="recon-ledgers">
                {statement.sections.map((section) => (
                  <StatementShiftBlock
                    key={section.id}
                    section={section}
                    businessDate={businessDate}
                  />
                ))}
              </div>
            )}

            {statement.missing.length > 0 ? (
              <p className="recon-statement-note" data-missing="true" role="note">
                Figures could not be loaded for {statement.missing.map((s) => s.label).join(', ')}.
                They are left out of the totals above, not counted as zero, so the totals do not
                cover the whole day.
              </p>
            ) : null}
            {totals.shiftsWithoutCash > 0 ? (
              <p className="recon-statement-note" data-missing="true" role="note">
                {totals.shiftsWithoutCash}{' '}
                {totals.shiftsWithoutCash === 1 ? 'shift has' : 'shifts have'} no counted cash.
                Marked “{NOT_RECORDED}” above, not counted as zero.
              </p>
            ) : null}
            <InfoTip>
              Every figure is the one the system calculated for that shift. Totals add the shifts
              together; nothing here changes a record.
            </InfoTip>
          </>
        </section>
      ) : null}
    </div>
  );
}

export function ReconciliationBoard({
  tenantId,
  stationId,
  organisation,
  station,
  businessDate,
  fileStem,
  items,
  timezone,
  statementOpen,
  onToggleStatement,
  tone,
  shiftLabel,
  formatTimestamp,
  actionFor,
}: {
  tenantId: string;
  stationId: string;
  organisation: string;
  station: string;
  businessDate: string;
  fileStem: string;
  items: readonly QueueItem[];
  timezone: string;
  statementOpen: boolean;
  onToggleStatement: () => void;
  tone: (state: string) => StatusTone;
  shiftLabel: (shiftId: string | null) => string;
  formatTimestamp: (value: string | null, timeZone: string) => string;
  actionFor: (item: QueueItem) => Action | undefined;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [openId, setOpenId] = useState<string>();
  const { details, loaded } = useDetails(items, tenantId, stationId);

  const counts: Record<Filter, number> = {
    all: items.length,
    returned: 0,
    review: 0,
    draft: 0,
    approved: 0,
  };
  for (const item of items) counts[groupOf(item.state)] += 1;

  const ordered = useMemo(
    () => [...items].sort((a, b) => shiftLabel(a.shiftId).localeCompare(shiftLabel(b.shiftId))),
    [items, shiftLabel],
  );
  const statement = useMemo(
    () =>
      buildStatement(
        ordered.map((item) => ({
          id: item.id,
          label: shiftLabel(item.shiftId),
          state: item.state,
          detail: details[item.id] ?? null,
        })),
        formatStatusLabel,
      ),
    [ordered, details, shiftLabel],
  );

  if (statementOpen) {
    return (
      <StatementView
        organisation={organisation}
        station={station}
        businessDate={businessDate}
        fileStem={fileStem}
        statement={statement}
        loaded={loaded}
        onBack={onToggleStatement}
      />
    );
  }

  const slices: DonutSlice[] = [
    { key: 'approved', label: 'Approved', detail: 'Locked in', tone: 0, count: counts.approved },
    {
      key: 'review',
      label: 'In review',
      detail: 'Waiting for management approval',
      tone: 2,
      count: counts.review,
    },
    {
      key: 'returned',
      label: 'Returned',
      detail: 'Sent back for changes',
      tone: 4,
      count: counts.returned,
    },
    { key: 'draft', label: 'Draft', detail: 'Not submitted yet', tone: 1, count: counts.draft },
  ].map((slice) => ({ ...slice, total: String(slice.count), display: String(slice.count) }));

  const barRows = statement.sections.map((section) => ({
    id: section.id,
    label: section.label,
    expected: section.expectedSales,
    accounted: section.accountedSales,
  }));
  const visible = ordered
    .filter((item) => filter === 'all' || groupOf(item.state) === filter)
    .sort((a, b) => RANK[groupOf(a.state)] - RANK[groupOf(b.state)]);

  return (
    <>
      <div className="recon-charts">
        <section className="card panel cash-panel" aria-labelledby="recon-status-title">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">{businessDate}</p>
              <h2 id="recon-status-title">Reconciliation status</h2>
            </div>
            <button type="button" className="button button-primary" onClick={onToggleStatement}>
              View statement
            </button>
          </div>
          <CashDonut
            slices={slices}
            currency={CURRENCY}
            centreValue={String(items.length)}
            centreLabel={items.length === 1 ? 'reconciliation' : 'reconciliations'}
            selectOpensDialog={false}
            onSelect={(key) => {
              setFilter(key as Filter);
              document
                .getElementById('recon-queue-title')
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            emptyMessage="Reconciliations appear here once one is started for a shift."
          />
        </section>

        <section className="card panel cash-panel" aria-labelledby="recon-sales-title">
          <div className="panel-heading">
            <h2 id="recon-sales-title">Expected against accounted</h2>
          </div>
          {!loaded ? (
            <LoadingState label="Loading shift figures" />
          ) : barRows.length === 0 ? (
            <p className="recon-empty">
              Shift sales appear here once a reconciliation has meter readings.
            </p>
          ) : (
            <SalesBars rows={barRows} />
          )}
        </section>
      </div>

      <section className="card panel cash-panel recon-queue" aria-labelledby="recon-queue-title">
        <div className="panel-heading">
          <h2 id="recon-queue-title">Shift reconciliations</h2>
          <FilterPills
            label="Show reconciliations"
            value={filter}
            onChange={setFilter}
            options={FILTERS.map((item) => ({ ...item, count: counts[item.value] }))}
          />
        </div>

        {visible.length === 0 ? (
          <p className="recon-empty">
            {items.length === 0
              ? 'No reconciliations yet. One appears here once it is started for a shift.'
              : 'Nothing in this view. Choose another tab to see the rest.'}
          </p>
        ) : (
          <div className="recon-table" role="list" aria-label="Reconciliations">
            <div className="recon-table-head" aria-hidden="true">
              <span>Shift</span>
              <span>Status</span>
              <span>Expected</span>
              <span>Accounted</span>
              <span>Variance</span>
              <span>Action</span>
              <span />
            </div>
            {visible.map((item) => {
              const detail = details[item.id];
              const expanded = openId === item.id;
              const action = actionFor(item);
              const panelId = `recon-expand-${item.id}`;
              return (
                <div
                  key={item.id}
                  role="listitem"
                  className="recon-item"
                  data-group={groupOf(item.state)}
                  data-open={expanded || undefined}
                >
                  <div className="recon-row">
                    <button
                      type="button"
                      className="recon-row-toggle"
                      aria-expanded={expanded}
                      aria-controls={panelId}
                      aria-label={`${shiftLabel(item.shiftId)}, ${formatStatusLabel(item.state)}. Show details`}
                      onClick={() => setOpenId(expanded ? undefined : item.id)}
                    />
                    <span className="recon-cell recon-cell-shift" data-label="Shift">
                      <strong>{shiftLabel(item.shiftId)}</strong>
                      <small>
                        {item.state === 'RETURNED' && item.returnReason
                          ? item.returnReason
                          : `Updated ${formatTimestamp(item.updatedAt, timezone)}`}
                      </small>
                    </span>
                    <span className="recon-cell" data-label="Status">
                      <span className="recon-status" data-tone={tone(item.state)}>
                        <span className="recon-status-dot" aria-hidden="true" />
                        {formatStatusLabel(item.state)}
                      </span>
                    </span>
                    <span className="recon-cell recon-cell-num" data-label="Expected">
                      {detail ? money(detail.totals.expectedSales) : loaded ? '—' : '…'}
                    </span>
                    <span className="recon-cell recon-cell-num" data-label="Accounted">
                      {detail ? money(detail.totals.accountedSales) : loaded ? '—' : '…'}
                    </span>
                    <span
                      className="recon-cell recon-cell-num"
                      data-label="Variance"
                      data-tone={
                        detail && nonZero(detail.totals.salesVariance) ? 'critical' : undefined
                      }
                    >
                      {detail ? money(detail.totals.salesVariance) : loaded ? '—' : '…'}
                    </span>
                    <span className="recon-cell recon-cell-action">
                      {action ? (
                        <a
                          className={`button ${action.primary ? 'button-primary' : 'button-secondary'}`}
                          href={action.href}
                        >
                          {action.label}
                        </a>
                      ) : null}
                    </span>
                    <span className="recon-chevron" aria-hidden="true">
                      <Icon name="chevron-down" />
                    </span>
                  </div>

                  {expanded ? (
                    <div className="recon-expand" id={panelId}>
                      {item.state === 'RETURNED' && item.returnReason ? (
                        <p className="recon-callout" data-tone="critical">
                          <strong>Returned for changes</strong>
                          {item.returnReason}
                        </p>
                      ) : null}
                      <dl className="recon-facts">
                        <div>
                          <dt>Revision</dt>
                          <dd>{item.revision ?? '—'}</dd>
                        </div>
                        <div>
                          <dt>Revision state</dt>
                          <dd>
                            {item.revisionState ? formatStatusLabel(item.revisionState) : '—'}
                          </dd>
                        </div>
                        <div>
                          <dt>Submitted</dt>
                          <dd>{formatTimestamp(item.submittedAt, timezone)}</dd>
                        </div>
                        <div>
                          <dt>Returned</dt>
                          <dd>{formatTimestamp(item.returnedAt, timezone)}</dd>
                        </div>
                        <div>
                          <dt>Approved</dt>
                          <dd>{formatTimestamp(item.approvedAt, timezone)}</dd>
                        </div>
                        <div>
                          <dt>Last updated</dt>
                          <dd>{formatTimestamp(item.updatedAt, timezone)}</dd>
                        </div>
                      </dl>
                      {detail ? <Breakdown detail={detail} /> : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}
