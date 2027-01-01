'use client';
import { FALLBACK_TIME_ZONE } from '@/platform/time/station-time';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  AccessDeniedState,
  Button,
  Card,
  DialogFrame,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  StatusBadge,
  SuccessState,
} from '@/design-system/primitives';
import { TableScrollRegion } from '@/design-system/table';
import {
  formatMoney,
  formatQuantity,
  quantityUnitShort,
  type QuantityUnit,
} from '@/design-system/formatters';
import { TankOverview, type InventoryReport } from '@/modules/inventory/ui/tank-overview';
import {
  InventoryOperationalActions,
  type InventoryContext,
  type MissingCostSource,
} from '@/modules/inventory/ui/inventory-workspace';
import { InfoTip } from '@/design-system/info-tip';
import type { DepotFuel } from '@/modules/release-notes/sord';
import { DepotFuelCard } from '@/modules/release-notes/ui/depot-fuel';
import { TabbedCard } from '@/design-system/tabbed-card';
import { ShellBack } from '@/design-system/shell-back';
import { MetricCard, PageHeader } from '@/design-system/layout';

type Capabilities = {
  request: boolean;
  recordReceiptCost?: boolean;
  approve: boolean;
  post: boolean;
  addTank?: boolean;
};
type SourceMovement = MissingCostSource & { id: string };
type Stream = {
  station: { id: string; code: string; name: string };
  tank: { id: string; code: string };
  product: { id: string; code: string; name: string; unit?: QuantityUnit };
  quantityLitres: string;
  valuationStatus: 'VALUED' | 'UNVALUED';
  inventoryValue: string | null;
  weightedAverageCost: string | null;
  currency: string | null;
  lastValuationOrCostEventAt: string | null;
  lastCostEventId: string | null;
  projectionVersion: number;
  blockingReason: string | null;
  sourceMovementRequiringCost: SourceMovement | null;
  activeRevaluation: { id: string; status: string; requestedAt: string | null } | null;
  hasActiveRevaluation: boolean;
};
type Revaluation = {
  id: string;
  status: string;
  reason: string;
  station: { id: string; code: string; name: string };
  tank: { id: string; code: string };
  product: { id: string; code: string; name: string; unit?: QuantityUnit };
  source: { type: string; id: string } | null;
  amount: string | null;
  currency: string | null;
  effectiveAt: string | null;
  businessDate: string;
  requestedBy: { id: string; name: string };
  requestedAt: string | null;
  approvedBy: { id: string; name: string } | null;
  approvedAt: string | null;
  postedBy: { id: string; name: string } | null;
  postedAt: string | null;
  replayFingerprint: string | null;
  affectedSales: number;
  costAllocation: {
    lateCostAmount: string | null;
    cogsDeltaTotal: string;
    impliedEndingInventoryIncrease: string | null;
  } | null;
};

type ValuationResponse = {
  tankReport?: InventoryReport;
  capabilities: Capabilities;
  streams: Stream[];
  revaluations: Revaluation[];
};
type RevaluationResponse = {
  capabilities: Capabilities;
  revaluation: Revaluation & {
    sourceMovement: SourceMovement | null;
    currentStreamProjection: {
      quantityLitres: string | null;
      inventoryValue: string | null;
      weightedAverageCost: string | null;
      currency: string | null;
      valuationStatus: string | null;
      projectionVersion: number;
    };
    lines: Array<{
      id: string;
      saleMovementId: string;
      saleAttributionId: string;
      meterSegmentId: string;
      saleQuantityLitres: string;
      originalPreSaleWac: string;
      recomputedPreSaleWac: string;
      originalCogs: string;
      priorRestatedCogs: string;
      recomputedCogs: string;
      cogsDelta: string;
      currency: string;
      saleEffectiveAt: string | null;
      cogsRevaluationEventId: string;
      replayFingerprint: string;
    }>;
    timeline: Array<{
      label: string;
      at: string | null;
      actor: { id: string; name: string } | null;
      detail: string;
    }>;
  };
};

function date(value: string | null) {
  if (!value) return 'Not recorded';
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: FALLBACK_TIME_ZONE,
  }).format(new Date(value));
}

function tone(status: string): 'positive' | 'warning' | 'pending' | 'neutral' | 'critical' {
  if (status === 'VALUED' || status === 'POSTED') return 'positive';
  if (status === 'UNVALUED') return 'critical';
  if (status === 'REQUESTED' || status === 'APPROVED') return 'pending';
  return 'neutral';
}

function knownError(error: string, message: string) {
  if (message.includes('UNVALUED')) {
    return {
      title: 'Valuation is blocking this operation',
      message:
        'This stock has no usable cost yet. Open it in Valuation, add the missing cost, then try again.',
    };
  }
  if (message.includes('already has a revaluation workflow')) {
    return {
      title: 'A revaluation already exists',
      message: 'This stock is already being revalued. Refresh the page before trying again.',
    };
  }
  if (message.includes('Only a requested')) {
    return {
      title: 'The request is no longer awaiting approval',
      message: 'Another operator changed this workflow. Refresh to review the current state.',
    };
  }
  if (message.includes('Only an approved')) {
    return {
      title: 'The revaluation is not ready to post',
      message: 'Approval is required before posting. Refresh to review the current workflow state.',
    };
  }
  if (error === 'IDEMPOTENCY_CONFLICT' || error === 'CONFLICT') {
    return {
      title: 'The record changed elsewhere',
      message: message || 'Refresh before trying this action again.',
    };
  }
  if (error === 'FORBIDDEN')
    return {
      title: 'Action not permitted',
      message: message || 'Your permission or authentication level does not allow this action.',
    };
  if (error === 'VALIDATION_FAILED')
    return {
      title: 'Check the revaluation details',
      message: message || 'Review the amount, currency, and reason before retrying.',
    };
  if (message.includes('CLERK_SECRET_KEY'))
    return {
      title: 'Authentication is unavailable',
      message:
        'The station session could not be verified in this environment. Retry after authentication configuration is available.',
    };
  return {
    title: 'Action failed',
    message: message || 'The action could not be completed. Retry after checking the latest state.',
  };
}

function apiUrl(path: string, context: InventoryContext) {
  const params = new URLSearchParams({
    tenantId: context.tenantId,
    stationId: context.stationId,
  });
  return `${path}?${params.toString()}`;
}

function hrefWithContext(path: string, contextHref: string) {
  const query = contextHref.split('?')[1];
  return query ? `${path}?${query}` : path;
}

function Status({ status }: { status: string }) {
  return (
    <StatusBadge tone={tone(status)}>{status === 'VALUED' ? 'Has a cost' : status}</StatusBadge>
  );
}

export function ValuationOverview({
  context,
  contextHref,
  initialData,
  depotFuel,
}: {
  context: InventoryContext;
  contextHref: string;
  initialData?: ValuationResponse;
  /** Fuel NOIC has released that is still at depots; left out for people without release notes. */
  depotFuel?: DepotFuel[] | null;
}) {
  const [data, setData] = useState<ValuationResponse | null>(initialData ?? null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [loading, setLoading] = useState(!initialData);
  const [refreshing, setRefreshing] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await fetch(apiUrl('/api/inventory/valuation', context), {
        cache: 'no-store',
      });
      const body = await response.json();
      if (!response.ok) throw { code: body.error ?? 'INTERNAL_ERROR', message: body.message ?? '' };
      setData(body);
      setError(null);
    } catch (caught) {
      const failure = caught as { code?: string; message?: string };
      setError({ code: failure.code ?? 'INTERNAL_ERROR', message: failure.message ?? '' });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [context]);

  useEffect(() => {
    if (initialData) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load, initialData]);
  if (loading) return <LoadingState label="Loading stock costs" />;
  if (error?.code === 'FORBIDDEN')
    return <AccessDeniedState message="You don’t have access to stock value for this station." />;
  if (error) {
    const mapped = knownError(error.code, error.message);
    return (
      <ErrorState
        title={mapped.title}
        message={mapped.message}
        action={
          <Button variant="secondary" onClick={load}>
            Retry
          </Button>
        }
      />
    );
  }
  if (!data) return null;

  return (
    <div className="valuation-workspace valuation-overview">
      {data.tankReport ? (
        <TankOverview
          tenantId={context.tenantId}
          stationId={context.stationId}
          contextHref={contextHref}
          report={data.tankReport}
          canAddTank={data.capabilities.addTank === true}
          onRefresh={() => void load()}
          refreshing={refreshing}
        />
      ) : null}
      {depotFuel ? (
        <DepotFuelCard
          fuel={depotFuel}
          href={hrefWithContext('/release-notes?tab=sord', contextHref)}
        />
      ) : null}
      {success ? <SuccessState title="Workflow updated" message={success} /> : null}
      <TabbedCard
        title="Stock value"
        className="table-card"
        tabs={[
          {
            id: 'tanks',
            label: 'By tank',
            aside: (
              <InfoTip>Average cost per litre (or kilogram) is worked out from deliveries.</InfoTip>
            ),
            content:
              data.streams.length === 0 ? (
                <EmptyState
                  layout="block"
                  title="No stock costs yet"
                  message="A cost appears for each tank once this station has fuel movements."
                />
              ) : (
                <TableScrollRegion label="Stock cost by tank">
                  <table className="data-table">
                    <caption className="visually-hidden">Stock cost by tank</caption>
                    <thead>
                      <tr>
                        <th scope="col">Tank / product</th>
                        <th scope="col">Quantity</th>
                        <th scope="col">Status</th>
                        <th scope="col">Inventory value</th>
                        <th scope="col">Average cost</th>
                        <th scope="col">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.streams.map((stream) => (
                        <tr key={`${stream.tank.id}-${stream.product.id}`}>
                          <th scope="row">
                            <Link
                              className="row-link"
                              href={hrefWithContext(
                                `/inventory/valuation/streams/${stream.tank.id}/${stream.product.id}`,
                                contextHref,
                              )}
                            >
                              {stream.tank.code} · {stream.product.name}
                            </Link>
                            <span className="table-secondary">{stream.product.code}</span>
                          </th>
                          <td data-label="Quantity">
                            {formatQuantity(stream.quantityLitres, stream.product.unit)}
                          </td>
                          <td data-label="Status">
                            <Status status={stream.valuationStatus} />
                            {stream.hasActiveRevaluation ? (
                              <span className="table-secondary">
                                Revaluation {stream.activeRevaluation?.status}
                              </span>
                            ) : null}
                          </td>
                          <td data-label="Inventory value">
                            {stream.inventoryValue === null
                              ? '—'
                              : formatMoney(stream.inventoryValue, stream.currency ?? 'USD')}
                          </td>
                          <td data-label="Average cost">
                            {stream.weightedAverageCost === null
                              ? '—'
                              : `${formatMoney(stream.weightedAverageCost, stream.currency ?? 'USD')}/${quantityUnitShort(stream.product.unit)}`}
                          </td>
                          <td className="cell-action">
                            <Link
                              className="button button-secondary button-small"
                              href={hrefWithContext(
                                `/inventory/valuation/streams/${stream.tank.id}/${stream.product.id}`,
                                contextHref,
                              )}
                              tabIndex={-1}
                              aria-hidden="true"
                            >
                              View details
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableScrollRegion>
              ),
          },
          {
            id: 'revaluations',
            label: 'Revaluations',
            aside: <InfoTip>Every change keeps who made it and when.</InfoTip>,
            content: (
              <>
                {data.revaluations.length === 0 ? (
                  <EmptyState
                    layout="block"
                    title="No revaluations"
                    message="Nothing has been requested yet. Stock with no cost is fixed from its own page."
                  />
                ) : (
                  <TableScrollRegion label="Revaluation workflow history">
                    <table className="data-table">
                      <caption className="visually-hidden">Revaluation workflow history</caption>
                      <thead>
                        <tr>
                          <th scope="col">Source</th>
                          <th scope="col">Status</th>
                          <th scope="col">Amount</th>
                          <th scope="col">Requested</th>
                          <th scope="col">Affected sales</th>
                          <th scope="col">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.revaluations.map((item) => (
                          <tr key={item.id}>
                            <th scope="row">
                              <Link
                                className="row-link"
                                href={hrefWithContext(
                                  `/inventory/valuation/revaluations/${item.id}`,
                                  contextHref,
                                )}
                              >
                                {item.tank.code} · {item.product.name}
                              </Link>
                              <span className="table-secondary">
                                {item.source?.type ?? 'Source unavailable'}
                              </span>
                            </th>
                            <td data-label="Status">
                              <Status status={item.status} />
                            </td>
                            <td data-label="Amount">
                              {item.amount === null ? '—' : formatMoney(item.amount, item.currency)}
                            </td>
                            <td data-label="Requested">
                              {date(item.requestedAt)}
                              <span className="table-secondary">{item.requestedBy.name}</span>
                            </td>
                            <td data-label="Affected sales">{item.affectedSales}</td>
                            <td className="cell-action">
                              <Link
                                className="button button-secondary button-small"
                                href={hrefWithContext(
                                  `/inventory/valuation/revaluations/${item.id}`,
                                  contextHref,
                                )}
                                tabIndex={-1}
                                aria-hidden="true"
                              >
                                Open history
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableScrollRegion>
                )}
              </>
            ),
          },
        ]}
      />
    </div>
  );
}

function RequestRevaluationDialog({
  context,
  stream,
  capability,
  onSuccess,
}: {
  context: InventoryContext;
  stream: Stream;
  capability: boolean;
  onSuccess: () => void;
}) {
  const source = stream.sourceMovementRequiringCost;
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [reason, setReason] = useState('Late authoritative source cost');
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [openSuccess, setOpenSuccess] = useState(false);
  if (!source || !capability) return null;
  const mapped = error ? knownError(error.code, error.message) : null;
  return (
    <DialogFrame
      trigger={<Button>Request revaluation</Button>}
      title="Request late-cost revaluation"
      description="This creates a REQUESTED workflow. It does not post cost or change the projection until approved and posted."
    >
      <form
        className="dialog-form"
        onSubmit={async (event) => {
          event.preventDefault();
          setSaving(true);
          setError(null);
          try {
            const response = await fetch('/api/inventory/commands', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Idempotency-Key': crypto.randomUUID(),
              },
              body: JSON.stringify({
                commandType: 'RequestInventoryCostRevaluation',
                tenantId: context.tenantId,
                stationId: context.stationId,
                tankId: stream.tank.id,
                productId: stream.product.id,
                sourceType: source.sourceType,
                sourceId: source.sourceId,
                amount,
                currency,
                reason,
              }),
            });
            const body = await response.json();
            if (!response.ok)
              throw { code: body.error ?? 'INTERNAL_ERROR', message: body.message ?? '' };
            setOpenSuccess(true);
            onSuccess();
          } catch (caught) {
            const failure = caught as { code?: string; message?: string };
            setError({ code: failure.code ?? 'INTERNAL_ERROR', message: failure.message ?? '' });
          } finally {
            setSaving(false);
          }
        }}
      >
        <div className="callout callout-warning">
          <strong>Source requiring cost</strong>
          <p>
            {source.movementType === 'OPENING_BALANCE' ? 'Opening stock' : 'Delivery'} ·{' '}
            {formatQuantity(source.quantityLitres, stream.product.unit)} ·{' '}
            {date(source.effectiveAt)}
          </p>
        </div>
        <InfoTip>
          Revaluation always covers the whole history. This request has no editable restatement
          bounds, and reporting filters do not change its scope.
        </InfoTip>
        <Field
          id="revaluation-amount"
          label="Confirmed cost"
          hint="Missing cost must never be entered as zero."
          required
        >
          <input
            id="revaluation-amount"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            inputMode="decimal"
            placeholder="For example 1250.00"
          />
        </Field>
        <Field id="revaluation-currency" label="Currency" required>
          <input
            id="revaluation-currency"
            value={currency}
            onChange={(event) => setCurrency(event.target.value.toUpperCase())}
            maxLength={3}
          />
        </Field>
        <Field id="revaluation-reason" label="Reason" required>
          <textarea
            id="revaluation-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
          />
        </Field>
        {mapped ? <ErrorState title={mapped.title} message={mapped.message} /> : null}
        {openSuccess ? (
          <SuccessState
            title="Request recorded"
            message="The revaluation is now awaiting approval."
          />
        ) : null}
        <div className="dialog-actions">
          <Button
            type="submit"
            loading={saving}
            disabled={openSuccess || !amount || !reason.trim()}
          >
            Create request
          </Button>
        </div>
      </form>
    </DialogFrame>
  );
}

export function ValuationStreamDetail({
  context,
  contextHref,
  initialData,
  tankId,
  productId,
  returnHref,
}: {
  context: InventoryContext;
  contextHref: string;
  initialData?: ValuationResponse;
  tankId: string;
  productId: string;
  /** Where the person came from, when they were sent here to finish something. */
  returnHref?: string;
}) {
  const [data, setData] = useState<ValuationResponse | null>(initialData ?? null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [loading, setLoading] = useState(!initialData);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const url = apiUrl('/api/inventory/valuation', { ...context });
      const response = await fetch(`${url}&tankId=${tankId}&productId=${productId}`, {
        cache: 'no-store',
      });
      const body = await response.json();
      if (!response.ok) throw { code: body.error ?? 'INTERNAL_ERROR', message: body.message ?? '' };
      setData(body);
      setError(null);
    } catch (caught) {
      const failure = caught as { code?: string; message?: string };
      setError({ code: failure.code ?? 'INTERNAL_ERROR', message: failure.message ?? '' });
    } finally {
      setLoading(false);
    }
  }, [context, productId, tankId]);
  useEffect(() => {
    if (initialData) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load, initialData]);
  if (loading) return <LoadingState label="Loading stock cost" />;
  if (error?.code === 'FORBIDDEN') return <AccessDeniedState />;
  if (error) {
    const mapped = knownError(error.code, error.message);
    return (
      <ErrorState
        title={mapped.title}
        message={mapped.message}
        action={
          <Button variant="secondary" onClick={load}>
            Retry
          </Button>
        }
      />
    );
  }
  const stream = data?.streams[0];
  if (!data || !stream)
    return (
      <EmptyState
        title="Stock cost not found"
        message="This tank may belong to another station, or it has no stock movements yet. Check the station selected at the top, then try again."
      />
    );
  const unvalued = stream.valuationStatus === 'UNVALUED';
  const source = stream.sourceMovementRequiringCost;
  const money = (value: string | null, suffix = '') =>
    value === null ? '—' : `${formatMoney(value, stream.currency ?? 'USD')}${suffix}`;
  return (
    <div className="content-grid valuation-workspace">
      <PageHeader
        back={{
          label: returnHref ? 'Back to the reconciliation' : 'Stock value',
          href: returnHref ?? contextHref,
        }}
        title={`${stream.tank.code} · ${stream.product.name}`}
        headingLevel="h2"
        titleId="valuation-stream-title"
        description={`Last cost update ${date(stream.lastValuationOrCostEventAt)}`}
        actions={
          <RequestRevaluationDialog
            context={context}
            stream={stream}
            capability={data.capabilities.request}
            onSuccess={load}
          />
        }
      />
      <section
        className={`metric-grid content-span valuation-summary${unvalued ? ' has-warning' : ''}`}
        aria-label="Stock and cost"
      >
        <MetricCard
          label="Fuel in tank"
          value={formatQuantity(stream.quantityLitres, stream.product.unit)}
        />
        <MetricCard label="Stock value" value={money(stream.inventoryValue)} />
        <MetricCard
          label="Average cost"
          value={money(stream.weightedAverageCost, `/${quantityUnitShort(stream.product.unit)}`)}
          meta={<Status status={stream.valuationStatus} />}
        />
        {returnHref && !unvalued ? (
          <div className="callout callout-success" role="status">
            <strong>The cost is saved</strong>
            <p>This fuel now has a cost. You can go back and carry on where you left off.</p>
            <Link className="button button-primary" href={returnHref}>
              Back to the reconciliation
            </Link>
          </div>
        ) : null}
        {unvalued ? (
          <div className="callout callout-warning" role="status">
            <strong>This stock has no cost yet</strong>
            <p>
              {source
                ? `Add the cost of the ${source.movementType.toLowerCase().replace(/_/g, ' ')} of ${formatQuantity(source.quantityLitres, stream.product.unit)} on ${date(source.effectiveAt)}.`
                : 'Add the missing cost so sale costs can be worked out.'}
            </p>
          </div>
        ) : null}
      </section>

      <InventoryOperationalActions
        context={context}
        tankId={stream.tank.id}
        productId={stream.product.id}
        unit={stream.product.unit}
        sourceMovementRequiringCost={stream.sourceMovementRequiringCost}
        canRecordReceiptCost={data.capabilities.recordReceiptCost === true}
        onRefresh={load}
      />
      <Card as="section" className="panel table-card" aria-labelledby="valuation-changes-title">
        <div className="panel-heading">
          <h3 id="valuation-changes-title">Cost changes</h3>
          <InfoTip>
            A shift report that sells from this tank cannot be approved while the tank has no cost.
            Record the cost, then approve the report again.
          </InfoTip>
        </div>
        {data.revaluations.length === 0 ? (
          <p className="valuation-empty">
            <strong>No cost changes yet.</strong> None have been requested for this tank.
          </p>
        ) : (
          <TableScrollRegion label="Cost changes for this tank">
            <table className="data-table">
              <caption className="visually-hidden">Cost changes for this tank</caption>
              <thead>
                <tr>
                  <th scope="col">Status</th>
                  <th scope="col">Source</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Sales affected</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {data.revaluations.map((item) => (
                  <tr key={item.id}>
                    <td data-label="Status">
                      <Status status={item.status} />
                    </td>
                    <td data-label="Source">{item.source?.type ?? '—'}</td>
                    <td data-label="Amount">
                      {item.amount === null
                        ? '—'
                        : formatMoney(item.amount, item.currency ?? 'USD')}
                    </td>
                    <td data-label="Sales affected">{item.affectedSales}</td>
                    <td className="cell-action">
                      <Link
                        className="button button-secondary button-small row-link"
                        href={hrefWithContext(
                          `/inventory/valuation/revaluations/${item.id}`,
                          contextHref,
                        )}
                      >
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScrollRegion>
        )}
      </Card>
    </div>
  );
}

export function RevaluationDetail({
  context,
  contextHref,
  initialData,
  revaluationId,
}: {
  context: InventoryContext;
  contextHref: string;
  initialData?: RevaluationResponse;
  revaluationId: string;
}) {
  const [data, setData] = useState<RevaluationResponse | null>(initialData ?? null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [loading, setLoading] = useState(!initialData);
  const [action, setAction] = useState<'approve' | 'post' | null>(null);
  const [confirmPost, setConfirmPost] = useState(false);
  const [actionError, setActionError] = useState<{ code: string; message: string } | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(
        apiUrl(`/api/inventory/valuation/revaluations/${revaluationId}`, context),
        { cache: 'no-store' },
      );
      const body = await response.json();
      if (!response.ok) throw { code: body.error ?? 'INTERNAL_ERROR', message: body.message ?? '' };
      setData(body);
      setError(null);
    } catch (caught) {
      const failure = caught as { code?: string; message?: string };
      setError({ code: failure.code ?? 'INTERNAL_ERROR', message: failure.message ?? '' });
    } finally {
      setLoading(false);
    }
  }, [context, revaluationId]);
  useEffect(() => {
    if (initialData) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load, initialData]);
  const execute = async (
    commandType: 'ApproveInventoryCostRevaluation' | 'PostInventoryCostRevaluation',
  ) => {
    setAction(commandType.startsWith('Approve') ? 'approve' : 'post');
    setActionError(null);
    setSuccess(null);
    try {
      const response = await fetch('/api/inventory/commands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          commandType,
          tenantId: context.tenantId,
          stationId: context.stationId,
          revaluationId,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw { code: body.error ?? 'INTERNAL_ERROR', message: body.message ?? '' };
      setSuccess(
        commandType.startsWith('Approve')
          ? 'Revaluation approved. It is ready for posting.'
          : 'Revaluation posted. Refreshing the persisted valuation and historical COGS evidence.',
      );
      setConfirmPost(false);
      await load();
    } catch (caught) {
      const failure = caught as { code?: string; message?: string };
      setActionError({ code: failure.code ?? 'INTERNAL_ERROR', message: failure.message ?? '' });
    } finally {
      setAction(null);
    }
  };
  if (loading) return <LoadingState label="Loading revaluation history" />;
  if (error?.code === 'FORBIDDEN') return <AccessDeniedState />;
  if (error) {
    const mapped = knownError(error.code, error.message);
    return (
      <ErrorState
        title={mapped.title}
        message={mapped.message}
        action={
          <Button variant="secondary" onClick={load}>
            Retry
          </Button>
        }
      />
    );
  }
  if (!data) return null;
  const item = data.revaluation;
  const mapped = actionError ? knownError(actionError.code, actionError.message) : null;
  return (
    <div className="valuation-workspace">
      <div className="page-heading">
        <div>
          <span className="eyebrow">Revaluation evidence</span>
          <ShellBack label="Inventory valuation" href={contextHref} />
          <h1>
            {item.tank.code} · {item.product.name}
          </h1>
          <p>
            Envelope <code>{item.id}</code>
          </p>
        </div>
        <div className="action-row">
          {item.status === 'REQUESTED' && data.capabilities.approve ? (
            <Button
              onClick={() => void execute('ApproveInventoryCostRevaluation')}
              loading={action === 'approve'}
            >
              Approve revaluation
            </Button>
          ) : null}
          {item.status === 'APPROVED' && data.capabilities.post ? (
            <Button
              variant="danger"
              onClick={() => setConfirmPost(true)}
              disabled={Boolean(action)}
            >
              Post revaluation
            </Button>
          ) : null}
        </div>
      </div>
      {success ? <SuccessState title="Workflow updated" message={success} /> : null}
      {mapped ? (
        <ErrorState
          title={mapped.title}
          message={mapped.message}
          action={
            <Button variant="secondary" onClick={() => void load()}>
              Refresh
            </Button>
          }
        />
      ) : null}
      {confirmPost ? (
        <Card className="panel confirmation-card">
          <StatusBadge tone="warning">Irreversible accounting action</StatusBadge>
          <h2>Post this revaluation?</h2>
          <p>
            Posting records the ordinary source cost and persisted COGS_REVALUATION evidence for{' '}
            {item.affectedSales} affected historical sale{item.affectedSales === 1 ? '' : 's'}.
            Review the source, amount, and actor history before continuing.
          </p>
          <div className="action-row">
            <Button variant="secondary" onClick={() => setConfirmPost(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={action === 'post'}
              onClick={() => void execute('PostInventoryCostRevaluation')}
            >
              Confirm post
            </Button>
          </div>
        </Card>
      ) : null}
      <Card className="panel revaluation-header-card">
        <div>
          <Status status={item.status} />
          <h2>{item.reason}</h2>
          <p>
            {item.source?.type ?? 'Source unavailable'} · {item.source?.id ?? '—'} ·{' '}
            {item.currency ?? 'Currency pending'} {item.amount ?? 'amount pending'}
          </p>
        </div>
        <dl className="detail-list">
          <dt>Effective date</dt>
          <dd>{date(item.effectiveAt)}</dd>
          <dt>Business date</dt>
          <dd>{item.businessDate}</dd>
          <dt>Affected sales</dt>
          <dd>{item.affectedSales}</dd>
        </dl>
      </Card>
      <div className="valuation-detail-grid">
        <Card className="panel">
          <h2>Current stock cost</h2>
          <InfoTip>
            Read from the tank’s stock cost as it is now. Later movements or revaluations may have
            changed it; no historical post-revaluation snapshot is kept.
          </InfoTip>
          <dl className="detail-list">
            <dt>Status</dt>
            <dd>
              {data.revaluation.currentStreamProjection.valuationStatus ? (
                <Status status={data.revaluation.currentStreamProjection.valuationStatus} />
              ) : (
                'Not available'
              )}
            </dd>
            <dt>Quantity</dt>
            <dd>
              {data.revaluation.currentStreamProjection.quantityLitres === null ||
              data.revaluation.currentStreamProjection.quantityLitres === undefined
                ? 'Not available'
                : formatQuantity(
                    data.revaluation.currentStreamProjection.quantityLitres,
                    item.product.unit,
                  )}
            </dd>
            <dt>Inventory value</dt>
            <dd>
              {data.revaluation.currentStreamProjection.inventoryValue === null
                ? 'Not available'
                : formatMoney(
                    data.revaluation.currentStreamProjection.inventoryValue,
                    data.revaluation.currentStreamProjection.currency,
                  )}
            </dd>
            <dt>Average cost</dt>
            <dd>
              {data.revaluation.currentStreamProjection.weightedAverageCost === null
                ? 'Not available'
                : `${formatMoney(data.revaluation.currentStreamProjection.weightedAverageCost, data.revaluation.currentStreamProjection.currency)}/${quantityUnitShort(item.product.unit)}`}
            </dd>
          </dl>
        </Card>
        <Card className="panel">
          <h2>Cost allocation summary</h2>
          <InfoTip>
            Derived from the persisted envelope amount and posted COGS revaluation lines. The
            ending-inventory figure is implied; independent pre/post evidence to verify conservation
            is not stored.
          </InfoTip>
          {item.costAllocation ? (
            <dl className="detail-list">
              <dt>Late source cost</dt>
              <dd>{formatMoney(item.costAllocation.lateCostAmount, item.currency)}</dd>
              <dt>Historical COGS delta</dt>
              <dd>{formatMoney(item.costAllocation.cogsDeltaTotal, item.currency)}</dd>
              <dt>Implied residual retained in ending inventory</dt>
              <dd>
                {formatMoney(item.costAllocation.impliedEndingInventoryIncrease, item.currency)}
              </dd>
            </dl>
          ) : (
            <p>Available after posting the revaluation evidence.</p>
          )}
        </Card>
      </div>
      <Card className="panel">
        <h2>Operator timeline</h2>
        <ol className="timeline">
          {item.timeline.map((event, index) => (
            <li key={`${event.label}-${index}`}>
              <span className="timeline-dot" aria-hidden="true" />
              <div>
                <strong>{event.label}</strong>
                <span>
                  {date(event.at)}
                  {event.actor ? ` · ${event.actor.name}` : ''}
                </span>
                <p>{event.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      </Card>
      <Card className="panel table-card">
        <h2>Affected historical sales and COGS</h2>
        {item.lines.length === 0 ? (
          <EmptyState
            title="No sale adjustments persisted yet"
            message="Pending workflows have no posted COGS_REVALUATION lines."
          />
        ) : (
          <TableScrollRegion label="Affected historical sales">
            <table className="data-table">
              <caption className="visually-hidden">Affected historical sales</caption>
              <thead>
                <tr>
                  <th scope="col">Sale</th>
                  <th scope="col">Original COGS</th>
                  <th scope="col">Prior restated COGS</th>
                  <th scope="col">Recomputed COGS</th>
                  <th scope="col">Signed delta</th>
                  <th scope="col">Event</th>
                </tr>
              </thead>
              <tbody>
                {item.lines.map((line) => (
                  <tr key={line.id}>
                    <th scope="row">
                      {date(line.saleEffectiveAt)}
                      <span className="table-secondary">
                        {formatQuantity(line.saleQuantityLitres, item.product.unit)} · meter{' '}
                        {line.meterSegmentId.slice(0, 8)}…
                      </span>
                    </th>
                    <td data-label="Original COGS">
                      {formatMoney(line.originalCogs, line.currency)}
                    </td>
                    <td data-label="Prior restated COGS">
                      {formatMoney(line.priorRestatedCogs, line.currency)}
                    </td>
                    <td data-label="Recomputed COGS">
                      {formatMoney(line.recomputedCogs, line.currency)}
                    </td>
                    <td data-label="Signed delta">{formatMoney(line.cogsDelta, line.currency)}</td>
                    <td data-label="Event">
                      <span className="table-secondary">COGS_REVALUATION</span>
                      <code>{line.cogsRevaluationEventId}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScrollRegion>
        )}
      </Card>
      <Card className="panel">
        <h2>Audit identity</h2>
        <dl className="detail-list">
          <dt>Requested by</dt>
          <dd>
            {item.requestedBy.name} · {date(item.requestedAt)}
          </dd>
          <dt>Approved by</dt>
          <dd>
            {item.approvedBy
              ? `${item.approvedBy.name} · ${date(item.approvedAt)}`
              : 'Not approved'}
          </dd>
          <dt>Posted by</dt>
          <dd>{item.postedBy ? `${item.postedBy.name} · ${date(item.postedAt)}` : 'Not posted'}</dd>
          <dt>Replay fingerprint</dt>
          <dd>
            <code>{item.replayFingerprint ?? 'Not assigned until posting'}</code>
          </dd>
        </dl>
      </Card>
    </div>
  );
}
