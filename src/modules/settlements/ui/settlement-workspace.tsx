'use client';
import Link from 'next/link';
import { useContextFetch } from '@/modules/context/client-context';

import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  buildContextHref,
  contextRoutePolicy,
  type ContextResolution,
  type ContextSelection,
} from '@/modules/context';
import { formatStatusLabel } from '../../../design-system/formatters';
import { formatTileMoney } from '@/modules/reporting/format';
import {
  AccessDeniedState,
  Button,
  Card,
  ConflictState,
  ContextRequiredState,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  StatusBadge,
} from '../../../design-system/primitives';
import { TableScrollRegion } from '../../../design-system/table';
import { EcoCashMark, MastercardMark, VisaMark } from './provider-logos';
import { Modal } from '../../../design-system/modal';
import { Select } from '../../../design-system/forms';
import { Icon } from '../../../design-system/icons';
import { Pagination, usePagination } from '../../../design-system/pagination';
import { CashDonut, type DonutSlice } from '@/modules/cash/ui/cash-visuals';
import { payoutAmounts } from '../status';
import type { ProviderSettlementSummaryRow, UnmatchedProviderPaymentRow } from '../contracts';
import { ProviderDonut } from './provider-donut';
import {
  allocatedPercent,
  methodLabel,
  methodTotals,
  providerShares,
  settlementCounts,
  settlementStateLabel,
} from './settlement-summary';
import { InfoTip } from '@/design-system/info-tip';
import { TabbedCard } from '@/design-system/tabbed-card';
import { MatchPaymentWizard } from './match-wizard';

function money(value: string, currency = 'USD'): string {
  return formatTileMoney(value, currency);
}

type SettlementContext = ContextSelection & {
  canonicalHref: string;
};

type WorkspaceState = 'loading' | 'ready' | 'required' | 'error';
type ErrorKind = 'error' | 'conflict' | 'access';
type AttemptKeys = { idempotencyKey: string; allocationKey: string };
type ApiError = Error & { code?: string; contextFailure?: boolean };

function apiError(message: string, code?: string, contextFailure = false): ApiError {
  const error = new Error(message) as ApiError;
  error.code = code;
  error.contextFailure = contextFailure;
  return error;
}

function isZeroAmount(value: string): boolean {
  return /^0(?:\.0+)?$/.test(value.trim());
}

function isPositiveDecimal(value: string): boolean {
  const trimmed = value.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return false;
  return trimmed
    .replaceAll('.', '')
    .split('')
    .some((digit) => digit !== '0');
}

function displaySettlementReference(
  row: Pick<
    ProviderSettlementSummaryRow,
    'settlementReference' | 'providerName' | 'settlementDate'
  >,
): string {
  const reference = row.settlementReference.trim();
  return reference && !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(reference)
    ? reference
    : `${row.providerName} · ${row.settlementDate}`;
}

function toScaled(value: string): bigint {
  const [whole = '0', fraction = ''] = value.trim().split('.');
  return BigInt(whole + fraction.padEnd(4, '0').slice(0, 4));
}

/** The most one allocation can be: the smaller of the two amounts still left. */
function suggestedAmount(paymentLeft: string, settlementLeft: string): string {
  const smaller = toScaled(paymentLeft) < toScaled(settlementLeft) ? paymentLeft : settlementLeft;
  return isPositiveDecimal(smaller) ? smaller : '';
}

function settlementTone(state: ProviderSettlementSummaryRow['state']) {
  switch (state) {
    case 'RECONCILED':
      return 'positive' as const;
    case 'EXCEPTION':
      return 'critical' as const;
    case 'PARTIALLY_MATCHED':
      return 'warning' as const;
    default:
      return 'informational' as const;
  }
}

function isApiError(value: unknown): value is ApiError {
  return value instanceof Error;
}

function commandFailureKind(error: ApiError): ErrorKind {
  if (error.code === 'CONFLICT' || error.code === 'IDEMPOTENCY_CONFLICT') return 'conflict';
  if (error.code === 'FORBIDDEN' || error.code === 'UNAUTHENTICATED') return 'access';
  return 'error';
}

export function SettlementWorkspace({
  stationId,
  initial,
}: {
  stationId: string;
  initial?: {
    context: SettlementContext;
    settlements: ProviderSettlementSummaryRow[];
    unmatched: UnmatchedProviderPaymentRow[];
    /** False when no payment provider account can be used at this station. */
    hasProviderAccount?: boolean;
  };
}) {
  const contextFetch = useContextFetch();
  const pathname = usePathname() ?? `/stations/${encodeURIComponent(stationId)}/settlements`;
  const routePolicy = contextRoutePolicy(pathname);
  const [workspaceState, setWorkspaceState] = useState<WorkspaceState>(
    initial ? 'ready' : 'loading',
  );
  const [contextMessage, setContextMessage] = useState('');
  const [context, setContext] = useState<SettlementContext | null>(initial?.context ?? null);
  const [settlements, setSettlements] = useState<ProviderSettlementSummaryRow[]>(
    initial?.settlements ?? [],
  );
  const [unmatched, setUnmatched] = useState<UnmatchedProviderPaymentRow[]>(
    initial?.unmatched ?? [],
  );
  // Unknown counts as "yes", so the notice only appears when the server said there is none.
  const [hasProviderAccount, setHasProviderAccount] = useState(initial?.hasProviderAccount ?? true);
  const [settlementId, setSettlementId] = useState(initial?.settlements[0]?.settlementId ?? '');
  const [paymentId, setPaymentId] = useState(initial?.unmatched[0]?.paymentId ?? '');
  const [amount, setAmount] = useState('');
  const [amountError, setAmountError] = useState<string | undefined>();
  const [loading, setLoading] = useState(!initial);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<ErrorKind>('error');
  const [message, setMessage] = useState<string | null>(null);
  const [matchOpen, setMatchOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [cardNote, setCardNote] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'exceptions'>('all');
  const visibleSettlements = settlements.filter((row) =>
    statusFilter === 'open'
      ? row.state !== 'RECONCILED'
      : statusFilter === 'exceptions'
        ? row.state === 'EXCEPTION'
        : true,
  );
  const payoutPage = usePagination(visibleSettlements, { resetKey: statusFilter });
  const waitingPage = usePagination(unmatched);
  const [pendingReconciliationId, setPendingReconciliationId] = useState('');
  const [reconciliationReason, setReconciliationReason] = useState('');
  const attemptKeys = useRef(new Map<string, AttemptKeys>());

  const selectedSettlement = useMemo(
    () => settlements.find((row) => row.settlementId === settlementId),
    [settlements, settlementId],
  );
  const selectedPayment = useMemo(
    () => unmatched.find((row) => row.paymentId === paymentId),
    [unmatched, paymentId],
  );

  function chooseMatch(nextSettlementId: string, nextPaymentId: string) {
    const settlement = settlements.find((row) => row.settlementId === nextSettlementId);
    const payment = unmatched.find((row) => row.paymentId === nextPaymentId);
    setSettlementId(nextSettlementId);
    setPaymentId(nextPaymentId);
    setAmount(
      settlement && payment
        ? suggestedAmount(payment.unallocatedAmount, settlement.unallocatedProviderAmount)
        : '',
    );
    setAmountError(undefined);
  }

  function openMatch(forPaymentId?: string) {
    chooseMatch(settlementId, forPaymentId ?? paymentId);
    setMatchOpen(true);
  }

  const applySettlementData = useCallback(
    (data: {
      settlements: ProviderSettlementSummaryRow[];
      unmatched: UnmatchedProviderPaymentRow[];
      hasProviderAccount?: boolean;
    }) => {
      setSettlements(data.settlements);
      setUnmatched(data.unmatched);
      if (data.hasProviderAccount !== undefined) setHasProviderAccount(data.hasProviderAccount);
      setSettlementId((current) =>
        data.settlements.some((row) => row.settlementId === current)
          ? current
          : ((data.settlements.find((row) => row.state !== 'RECONCILED') ?? data.settlements[0])
              ?.settlementId ?? ''),
      );
      setPaymentId((current) =>
        data.unmatched.some((row) => row.paymentId === current)
          ? current
          : (data.unmatched[0]?.paymentId ?? ''),
      );
    },
    [],
  );

  const resolveContext = useCallback(
    async (signal: AbortSignal): Promise<SettlementContext> => {
      const params = new URLSearchParams(window.location.search);
      params.set('pathname', pathname);
      const response = await contextFetch(`/api/context?${params.toString()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal,
      });
      const body = (await response.json().catch(() => null)) as {
        data?: ContextResolution;
        error?: string;
        message?: string;
      } | null;
      if (!response.ok || !body?.data) {
        throw apiError(body?.message ?? 'The station could not be loaded.', body?.error, true);
      }

      const current = body.data.current;
      if (
        !current ||
        routePolicy.station !== 'required' ||
        current.allStations ||
        !current.stationId ||
        current.stationId !== stationId
      ) {
        throw apiError('Use the station selector above to choose a station.', 'FORBIDDEN', true);
      }
      const canonicalHref = buildContextHref(pathname, window.location.search, current);
      return { ...current, canonicalHref };
    },
    [pathname, routePolicy.station, stationId, contextFetch],
  );

  const loadSettlementData = useCallback(
    async (activeContext: SettlementContext, signal?: AbortSignal) => {
      const canonicalUrl = new URL(activeContext.canonicalHref, window.location.origin);
      const params = new URLSearchParams({
        tenantId: canonicalUrl.searchParams.get('tenantId') ?? activeContext.organisationId,
        stationId: activeContext.stationId ?? '',
      });
      const response = await fetch(`/api/settlements/overview?${params.toString()}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        signal,
      });
      const body = (await response.json().catch(() => null)) as {
        settlements: ProviderSettlementSummaryRow[];
        unmatched: UnmatchedProviderPaymentRow[];
        hasProviderAccount?: boolean;
        message?: string;
        error?: string;
      } | null;
      if (!response.ok || !body)
        throw apiError(body?.message ?? 'Provider settlements could not be loaded', body?.error);
      return {
        settlements: body.settlements,
        unmatched: body.unmatched,
        hasProviderAccount: body.hasProviderAccount,
      };
    },
    [],
  );

  const refresh = useCallback(
    async (activeContext = context, signal?: AbortSignal): Promise<boolean> => {
      if (!activeContext) return false;
      setLoading(true);
      setError(null);
      setMessage(null);
      try {
        const data = await loadSettlementData(activeContext, signal);
        if (!signal?.aborted) applySettlementData(data);
        return true;
      } catch (cause) {
        if (!signal?.aborted) {
          const failure = isApiError(cause)
            ? cause
            : apiError(
                cause instanceof Error ? cause.message : 'Settlement data could not be loaded',
              );
          setErrorKind(commandFailureKind(failure));
          setError(failure.message);
        }
        return false;
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [applySettlementData, context, loadSettlementData],
  );

  useEffect(() => {
    if (initial) return;
    const controller = new AbortController();
    void (async () => {
      setWorkspaceState('loading');
      setContextMessage('');
      setContext(null);
      setSettlements([]);
      setUnmatched([]);
      setSettlementId('');
      setPaymentId('');
      setLoading(true);
      setError(null);
      setMessage(null);
      try {
        const activeContext = await resolveContext(controller.signal);
        if (controller.signal.aborted) return;
        setContext(activeContext);
        setWorkspaceState('ready');
        const data = await loadSettlementData(activeContext, controller.signal);
        if (controller.signal.aborted) return;
        applySettlementData(data);
      } catch (cause) {
        if (controller.signal.aborted) return;
        const failure = isApiError(cause)
          ? cause
          : apiError(
              cause instanceof Error ? cause.message : 'Settlement data could not be loaded',
            );
        if (failure.contextFailure) {
          setWorkspaceState(failure.code === 'FORBIDDEN' ? 'required' : 'error');
          setContextMessage(failure.message);
        } else {
          setWorkspaceState('ready');
          setErrorKind(commandFailureKind(failure));
          setError(failure.message);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [applySettlementData, loadSettlementData, resolveContext, initial]);

  function stableAttempt(logicalKey: string): AttemptKeys {
    const existing = attemptKeys.current.get(logicalKey);
    if (existing) return existing;
    const created = {
      idempotencyKey: `settlement-ui-${crypto.randomUUID()}`,
      allocationKey: `settlement-allocation-${crypto.randomUUID()}`,
    };
    attemptKeys.current.set(logicalKey, created);
    return created;
  }

  function forgetAttempt(logicalKey: string) {
    attemptKeys.current.delete(logicalKey);
  }

  async function postCommand(input: Record<string, unknown>, logicalKey: string) {
    const keys = stableAttempt(logicalKey);
    const response = await fetch('/api/settlements/commands', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': keys.idempotencyKey,
      },
      body: JSON.stringify(input),
    });
    const body = (await response.json().catch(() => null)) as
      { message?: string; error?: string } | Record<string, unknown> | null;
    if (!response.ok) {
      const failure = body as { message?: string; error?: string } | null;
      throw apiError(
        failure?.message ?? 'The settlement command could not be saved',
        failure?.error,
      );
    }
    return { body, keys };
  }

  function handleCommandError(cause: unknown, fallback: string) {
    const failure = isApiError(cause)
      ? cause
      : apiError(cause instanceof Error ? cause.message : fallback);
    setErrorKind(commandFailureKind(failure));
    setError(failure.message || fallback);
  }

  async function allocate() {
    if (!context || !selectedSettlement || !paymentId) return;
    if (!isPositiveDecimal(amount)) {
      setAmountError('Enter a positive amount using exact decimal notation.');
      return;
    }
    setAmountError(undefined);
    const logicalKey = `allocate:${selectedSettlement.settlementId}:${paymentId}:${amount}:${selectedSettlement.version}`;
    const keys = stableAttempt(logicalKey);
    setWorking(true);
    setError(null);
    setMessage(null);
    try {
      await postCommand(
        {
          commandType: 'AllocateProviderSettlement',
          tenantId: context.organisationId,
          stationId: context.stationId,
          settlementId: selectedSettlement.settlementId,
          reconciliationPaymentId: paymentId,
          amount,
          allocationKey: keys.allocationKey,
          expectedVersion: selectedSettlement.version,
        },
        logicalKey,
      );
      const refreshed = await refresh(context);
      if (!refreshed) {
        throw new Error(
          'The allocation was saved, but the latest settlement view could not be loaded.',
        );
      }
      forgetAttempt(logicalKey);
      setAmount('');
      setMatchOpen(false);
      setMessage('Allocation saved and the settlement view was refreshed from the server.');
    } catch (cause) {
      const failure = isApiError(cause)
        ? cause
        : apiError(cause instanceof Error ? cause.message : 'Allocation could not be saved');
      handleCommandError(failure, 'Allocation could not be saved');
      if (failure.code === 'CONFLICT' || failure.code === 'IDEMPOTENCY_CONFLICT') {
        await refresh(context);
        setErrorKind('conflict');
        setError(failure.message);
      }
    } finally {
      setWorking(false);
    }
  }

  async function reconcile(row: ProviderSettlementSummaryRow) {
    const hasVariance = !isZeroAmount(row.varianceAmount);
    if (hasVariance && pendingReconciliationId !== row.settlementId) {
      setPendingReconciliationId(row.settlementId);
      setReconciliationReason('');
      setError(null);
      setMessage('Enter and confirm a reason before recording this settlement variance.');
      return;
    }
    const reason = hasVariance ? reconciliationReason.trim() : null;
    if (hasVariance && !reason) {
      setErrorKind('error');
      setError('A reason is required before reconciling a variance.');
      return;
    }
    if (!context) return;
    const logicalKey = `reconcile:${row.settlementId}:${row.version}:${reason ?? ''}`;
    setWorking(true);
    setError(null);
    setMessage(null);
    try {
      await postCommand(
        {
          commandType: 'ReconcileProviderSettlement',
          tenantId: context.organisationId,
          stationId: context.stationId,
          settlementId: row.settlementId,
          expectedVersion: row.version,
          reason,
        },
        logicalKey,
      );
      const refreshed = await refresh(context);
      if (!refreshed) {
        throw new Error(
          'The reconciliation was saved, but the latest settlement view could not be loaded.',
        );
      }
      forgetAttempt(logicalKey);
      setPendingReconciliationId('');
      setReconciliationReason('');
      setMessage(
        hasVariance
          ? 'Variance exception recorded and the settlement view was refreshed from the server.'
          : 'Settlement reconciled and the view was refreshed from the server.',
      );
    } catch (cause) {
      const failure = isApiError(cause)
        ? cause
        : apiError(cause instanceof Error ? cause.message : 'Settlement could not be reconciled');
      handleCommandError(failure, 'Settlement could not be reconciled');
      if (failure.code === 'CONFLICT' || failure.code === 'IDEMPOTENCY_CONFLICT') {
        await refresh(context);
        setErrorKind('conflict');
        setError(failure.message);
      }
    } finally {
      setWorking(false);
    }
  }

  if (workspaceState !== 'ready') {
    return (
      <div className="content-grid cash-workspace settlement-workspace">
        <Card as="section" className="panel content-span" aria-label="Provider payouts">
          <p>Payouts are shown for one station at a time.</p>
          {workspaceState === 'loading' ? (
            <LoadingState label="Loading" />
          ) : workspaceState === 'required' ? (
            <ContextRequiredState
              title="Choose a station"
              message={contextMessage || 'Use the station selector above to choose a station.'}
            />
          ) : (
            <ErrorState message={contextMessage || 'The station could not be loaded.'} />
          )}
        </Card>
      </div>
    );
  }

  const canShowSettlementRows =
    !loading && settlements.length > 0 && (!error || errorKind === 'conflict');
  const canShowUnmatchedRows =
    !loading && unmatched.length > 0 && (!error || errorKind === 'conflict');

  const methods = methodTotals(unmatched);
  const counts = settlementCounts(settlements);
  const shares = providerShares(settlements);
  const dataReady = !loading && !error;
  const canMatch = dataReady && unmatched.length > 0 && settlements.length > 0 && Boolean(context);
  const matchBlockedReason = !dataReady
    ? null
    : settlements.length === 0
      ? 'No provider statement has been received yet, so there is nothing to match payments against.'
      : unmatched.length === 0
        ? 'Every payment is already matched.'
        : null;

  const shareCurrencies = new Set(shares.map((share) => share.currency));
  const providerSlices: DonutSlice[] = shares.map((share, index) => {
    const count = settlements.filter(
      (row) => `${row.providerName}|${row.currency}` === share.key,
    ).length;
    return {
      key: share.key,
      label: share.name,
      total: share.gross,
      count,
      detail: `${count} ${count === 1 ? 'payout' : 'payouts'}`,
      tone: index % 6,
    };
  });

  const stateNotice = (
    <>
      {loading ? <LoadingState label="Loading provider payouts" /> : null}
      {error && errorKind === 'conflict' ? <ConflictState message={error} /> : null}
      {error && errorKind === 'access' ? <AccessDeniedState message={error} /> : null}
      {error && errorKind === 'error' ? <ErrorState message={error} /> : null}
    </>
  );

  return (
    <div className="content-grid cash-workspace settlement-workspace">
      <Card as="section" className="panel cash-panel" aria-labelledby="settlement-actions-title">
        <div className="panel-heading">
          <div>
            <h2 id="settlement-actions-title">Match payments</h2>
          </div>
        </div>
        {dataReady && unmatched.length > 0 && !hasProviderAccount ? (
          <div className="state" role="status">
            <div>
              <p>
                Payments are waiting, but no payment provider is set up for this station. Add a
                provider and a provider account in Settings.
              </p>
            </div>
            <div className="state-actions">
              <Link className="button button-primary" href="/settings?tab=payments">
                Go to payment settings
              </Link>
            </div>
          </div>
        ) : null}
        {dataReady ? (
          <div className="settlement-overview">
            <ul className="channel-cards" aria-label="Payments waiting to match">
              {(['ECOCASH', 'POS'] as const).map((method) => {
                const total = methods.find((row) => row.method === method);
                const target = unmatched.find((row) => row.method === method);
                const actionable = canMatch && Boolean(total) && Boolean(target);
                const label = method === 'ECOCASH' ? 'EcoCash' : 'card';
                const content = (
                  <>
                    <div className="channel-logos">
                      {/* Brand marks only where this channel has payments; a business that never
                          took EcoCash or card payments sees the plain name, not a logo. */}
                      {!total && !target ? (
                        <strong>{method === 'ECOCASH' ? 'EcoCash' : 'Card'}</strong>
                      ) : method === 'ECOCASH' ? (
                        <EcoCashMark />
                      ) : (
                        <>
                          <VisaMark />
                          <MastercardMark />
                        </>
                      )}
                    </div>
                    <p className="channel-label">Waiting</p>
                    <p className="channel-amount">{total ? money(total.remaining) : money('0')}</p>
                    <span className="channel-pill">
                      {total
                        ? `${total.count} ${total.count === 1 ? 'payment' : 'payments'}${
                            total.overdueCount > 0 ? `, ${total.overdueCount} overdue` : ''
                          }`
                        : 'Cleared'}
                    </span>
                  </>
                );
                return (
                  <li key={method}>
                    <button
                      type="button"
                      className="channel-card channel-card-action"
                      data-waiting={total ? 'true' : undefined}
                      aria-haspopup={actionable ? 'dialog' : undefined}
                      onClick={() => {
                        if (actionable) {
                          setCardNote(null);
                          openMatch(target?.paymentId);
                        } else {
                          setCardNote(
                            total
                              ? 'Add a provider payout before these payments can be matched.'
                              : `All ${label} payments are matched.`,
                          );
                        }
                      }}
                    >
                      {content}
                    </button>
                  </li>
                );
              })}
            </ul>
            <ul className="settlement-status-strip" aria-label="Payout summary">
              {(
                [
                  { key: 'open', label: 'Not yet paid out', count: counts.open },
                  { key: 'exceptions', label: 'Variance', count: counts.exceptions },
                ] as const
              ).map((tile) => {
                const tone =
                  tile.key === 'exceptions'
                    ? counts.exceptions > 0
                      ? 'warning'
                      : 'ok'
                    : counts.open > 0
                      ? 'info'
                      : undefined;
                const inner = (
                  <>
                    <span className="status-label">{tile.label}</span>
                    <span className="status-count">{tile.count}</span>
                  </>
                );
                return (
                  <li key={tile.key}>
                    <button
                      type="button"
                      className="status-tile status-tile-action"
                      data-tone={tone}
                      aria-pressed={statusFilter === tile.key}
                      onClick={() => {
                        setCardNote(null);
                        setStatusFilter(tile.key);
                        setExpandedId(null);
                        document
                          .getElementById('settlements-title')
                          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                    >
                      {inner}
                    </button>
                  </li>
                );
              })}
            </ul>
            {cardNote ? (
              <p className="field-hint" role="status">
                {cardNote}
              </p>
            ) : null}
          </div>
        ) : (
          <LoadingState label="Loading payout summary" />
        )}
        <div className="cash-action-bar">
          <Button aria-haspopup="dialog" onClick={() => openMatch()} disabled={!canMatch}>
            Match
          </Button>
          <Button
            variant="secondary"
            type="button"
            onClick={() => void refresh()}
            disabled={loading || working}
          >
            Refresh
          </Button>
        </div>
        {matchBlockedReason ? <p className="field-hint">{matchBlockedReason}</p> : null}

        <Modal
          open={matchOpen}
          onClose={() => setMatchOpen(false)}
          title="Match a payment"
          presentation="page"
          discardGuard
          backLabel="Provider payouts"
          size="sm"
          dismissible={!working}
        >
          {matchOpen ? (
            <MatchPaymentWizard
              payouts={settlements.map((row) => ({
                value: row.settlementId,
                label: `${row.providerName} · ${row.settlementReference} · ${money(row.unallocatedProviderAmount, row.currency)} left`,
              }))}
              payments={unmatched.map((row) => ({
                value: row.paymentId,
                label: `${methodLabel(row.method)} · ${row.businessDate} · ${money(row.unallocatedAmount)} · ${row.reference ?? row.paymentId.slice(0, 8)}`,
              }))}
              settlementId={settlementId}
              paymentId={paymentId}
              amount={amount}
              maxAmount={
                selectedPayment && selectedSettlement
                  ? suggestedAmount(
                      selectedPayment.unallocatedAmount,
                      selectedSettlement.unallocatedProviderAmount,
                    ) || '0'
                  : null
              }
              maxLabel={
                selectedPayment && selectedSettlement
                  ? money(
                      suggestedAmount(
                        selectedPayment.unallocatedAmount,
                        selectedSettlement.unallocatedProviderAmount,
                      ) || '0',
                      selectedSettlement.currency,
                    )
                  : null
              }
              busy={working}
              error={error}
              onPickPayout={(id) => chooseMatch(id, paymentId)}
              onPickPayment={(id) => chooseMatch(settlementId, id)}
              onAmount={(value) => {
                setAmount(value);
                setAmountError(undefined);
              }}
              onCancel={() => setMatchOpen(false)}
              onSubmit={() => void allocate()}
            />
          ) : null}
        </Modal>
      </Card>

      <Card as="section" className="panel cash-panel" aria-labelledby="settled-by-provider-title">
        <div className="panel-heading">
          <div>
            <h2 id="settled-by-provider-title">Settled by provider</h2>
          </div>
        </div>
        {!dataReady ? (
          <LoadingState label="Loading payouts" />
        ) : shares.length === 0 ? (
          <CashDonut
            slices={[]}
            currency="USD"
            centreValue="0"
            centreLabel="settlements"
            emptyMessage="Paid-out amounts appear here once a provider statement is recorded."
          />
        ) : shareCurrencies.size === 1 ? (
          <CashDonut
            slices={providerSlices}
            currency={shares[0]?.currency ?? 'USD'}
            centreValue={String(settlements.length)}
            centreLabel={settlements.length === 1 ? 'payout' : 'payouts'}
          />
        ) : (
          <ProviderDonut shares={shares} />
        )}
      </Card>

      <TabbedCard
        title="Payouts"
        className="content-span"
        tabs={[
          {
            id: 'payouts',
            label: 'Provider payouts',
            aside: <InfoTip>Provider statements</InfoTip>,
            content: (
              <>
                {statusFilter !== 'all' ? (
                  <p className="filter-chip" role="status">
                    {visibleSettlements.length === 0
                      ? `Nothing ${statusFilter === 'open' ? 'not yet paid out' : 'variance'} right now.`
                      : `Showing ${statusFilter === 'open' ? 'not yet paid out' : 'variance'} (${visibleSettlements.length})`}
                    <button type="button" onClick={() => setStatusFilter('all')}>
                      Show all
                    </button>
                  </p>
                ) : null}
                {matchOpen ? null : stateNotice}
                {message && !matchOpen ? (
                  <p role="status" aria-live="polite">
                    {message}
                  </p>
                ) : null}
                {!loading && !error && settlements.length === 0 ? (
                  <EmptyState
                    title="No provider payouts yet"
                    message="They show here once a provider statement is recorded."
                  />
                ) : null}
                {canShowSettlementRows && visibleSettlements.length > 0 ? (
                  <div className="list-table settlement-list">
                    <div className="list-head" aria-hidden="true">
                      <span>Provider</span>
                      <span>Settled</span>
                      <span>Gross</span>
                      <span>Charges</span>
                      <span>Net settled</span>
                      <span>Allocated</span>
                      <span>Status</span>
                      <span>Action</span>
                      <span />
                    </div>
                    <ul className="list-rows" aria-label="Provider payouts">
                      {payoutPage.rows.map((row) => {
                        const isPendingReason = pendingReconciliationId === row.settlementId;
                        const open = expandedId === row.settlementId;
                        const hasVariance = !isZeroAmount(row.varianceAmount);
                        // Nothing matched yet: the gap is just the amount still to match.
                        const notMatchedYet =
                          isZeroAmount(row.allocatedAmount) && row.state !== 'EXCEPTION';
                        const detailsId = `settlement-details-${row.settlementId}`;
                        const amounts = payoutAmounts({
                          gross: row.grossAmount,
                          fee: row.providerFeeAmount,
                          deduction: row.providerDeductionAmount,
                          reportedNet: row.reportedNetAmount,
                          declared: row.allocatedAmount,
                        });
                        return (
                          <li
                            key={row.settlementId}
                            className="settlement-item"
                            data-open={open || undefined}
                          >
                            <div
                              className="list-row settlement-row"
                              onClick={() => setExpandedId(open ? null : row.settlementId)}
                            >
                              <span className="list-name">
                                <span>
                                  <strong>{row.providerName}</strong>
                                  <small>{displaySettlementReference(row)}</small>
                                </span>
                              </span>
                              <span className="list-cell" data-label="Settled">
                                {row.settlementDate}
                              </span>
                              <span className="list-cell list-amount" data-label="Gross">
                                {money(row.grossAmount, row.currency)}
                              </span>
                              <span className="list-cell list-amount" data-label="Charges">
                                {money(amounts.charges, row.currency)}
                              </span>
                              <span className="list-cell list-amount" data-label="Net settled">
                                {money(amounts.netSettled, row.currency)}
                              </span>
                              <span className="list-cell list-status" data-label="Allocated">
                                <span
                                  className="balance-bar"
                                  data-kind="progress"
                                  aria-hidden="true"
                                >
                                  <span style={{ width: `${allocatedPercent(row)}%` }} />
                                </span>
                                <span>
                                  {money(row.unallocatedProviderAmount, row.currency)} left
                                </span>
                              </span>
                              <span className="list-cell" data-label="Status">
                                <StatusBadge tone={settlementTone(row.state)}>
                                  {settlementStateLabel(row.state)}
                                </StatusBadge>
                              </span>
                              <span className="list-cell" data-label="Action">
                                {row.state !== 'RECONCILED' ? (
                                  <Button
                                    variant="quiet"
                                    type="button"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      void reconcile(row);
                                    }}
                                    disabled={working}
                                  >
                                    {isPendingReason ? 'Confirm now' : 'Confirm'}
                                  </Button>
                                ) : (
                                  <span>Done</span>
                                )}
                              </span>
                              <button
                                type="button"
                                className="settlement-toggle"
                                aria-expanded={open}
                                aria-controls={detailsId}
                                aria-label={`${open ? 'Hide' : 'Show'} details for ${displaySettlementReference(row)}`}
                              >
                                <Icon name="chevron-down" />
                              </button>
                            </div>
                            {open ? (
                              <dl className="settlement-details" id={detailsId}>
                                <div>
                                  <dt>Account</dt>
                                  <dd>{row.accountReference}</dd>
                                </div>
                                {row.batchReference ? (
                                  <div>
                                    <dt>Batch reference</dt>
                                    <dd>{row.batchReference}</dd>
                                  </div>
                                ) : null}
                                <div>
                                  <dt>Transaction date</dt>
                                  <dd>{row.transactionDate}</dd>
                                </div>
                                <div>
                                  <dt>Allocated</dt>
                                  <dd>{money(row.allocatedAmount, row.currency)}</dd>
                                </div>
                                <div>
                                  <dt>Provider fee</dt>
                                  <dd>
                                    {row.providerFeeAmount
                                      ? money(row.providerFeeAmount, row.currency)
                                      : '—'}
                                  </dd>
                                </div>
                                {row.expectedFeeAmount ? (
                                  <div>
                                    <dt>Charge it should have taken</dt>
                                    <dd>{money(row.expectedFeeAmount, row.currency)}</dd>
                                  </div>
                                ) : null}
                                {row.feeDifferenceAmount ? (
                                  <div
                                    data-tone={
                                      Number(row.feeDifferenceAmount) !== 0 ? 'warning' : undefined
                                    }
                                  >
                                    <dt>Charge difference</dt>
                                    <dd>
                                      {Number(row.feeDifferenceAmount) === 0
                                        ? 'None: it took what it should'
                                        : Number(row.feeDifferenceAmount) > 0
                                          ? `${money(row.feeDifferenceAmount, row.currency)} more than it should`
                                          : `${money(row.feeDifferenceAmount.replace(/^-/, ''), row.currency)} less than it should`}
                                    </dd>
                                  </div>
                                ) : null}
                                <div>
                                  <dt>Deduction</dt>
                                  <dd>
                                    {row.providerDeductionAmount
                                      ? money(row.providerDeductionAmount, row.currency)
                                      : '—'}
                                  </dd>
                                </div>
                                <div>
                                  <dt>Reported net</dt>
                                  <dd>
                                    {row.reportedNetAmount
                                      ? money(row.reportedNetAmount, row.currency)
                                      : '—'}
                                  </dd>
                                </div>
                                <div
                                  data-tone={
                                    !notMatchedYet && Number(amounts.difference) !== 0
                                      ? 'warning'
                                      : undefined
                                  }
                                >
                                  <dt>Difference</dt>
                                  <dd>
                                    {notMatchedYet
                                      ? 'Not matched to sales yet'
                                      : `${money(amounts.difference, row.currency)} (sales matched, less what was paid out and kept)`}
                                  </dd>
                                </div>
                                <div
                                  data-tone={hasVariance && !notMatchedYet ? 'warning' : undefined}
                                >
                                  <dt>Variance</dt>
                                  <dd>
                                    {notMatchedYet
                                      ? 'Not matched to sales yet'
                                      : money(row.varianceAmount, row.currency)}
                                  </dd>
                                </div>
                              </dl>
                            ) : null}
                            {isPendingReason ? (
                              <div className="settlement-reason">
                                <Field
                                  id={`reconcile-reason-${row.settlementId}`}
                                  label="Variance reason"
                                  hint="Required because allocated evidence differs from the settlement gross amount."
                                  required
                                >
                                  <input
                                    id={`reconcile-reason-${row.settlementId}`}
                                    value={reconciliationReason}
                                    onChange={(event) =>
                                      setReconciliationReason(event.target.value)
                                    }
                                    maxLength={500}
                                    required
                                  />
                                </Field>
                                <Button
                                  variant="quiet"
                                  type="button"
                                  onClick={() => {
                                    setPendingReconciliationId('');
                                    setReconciliationReason('');
                                  }}
                                  disabled={working}
                                >
                                  Cancel
                                </Button>
                              </div>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                    <Pagination slice={payoutPage} label="Payouts pages" noun="payouts" />
                  </div>
                ) : null}
              </>
            ),
          },
          {
            id: 'waiting',
            label: 'Payments waiting',
            aside: <InfoTip>Waiting for a payout</InfoTip>,
            content: (
              <>
                {!loading && !error && unmatched.length === 0 ? (
                  <EmptyState
                    title="No EcoCash or card payments waiting"
                    message="Approved EcoCash and card payments show here until matched."
                  />
                ) : null}
                {canShowUnmatchedRows ? (
                  <TableScrollRegion label="Card and mobile payments not yet matched to a payout">
                    <table className="data-table">
                      <caption className="sr-only">
                        Card and mobile payments not yet matched to a payout
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Method / reference</th>
                          <th scope="col">Business date</th>
                          <th scope="col">Amount</th>
                          <th scope="col">Remaining</th>
                        </tr>
                      </thead>
                      <tbody>
                        {waitingPage.rows.map((row) => (
                          <tr
                            key={row.paymentId}
                            className={canMatch ? 'row-action' : undefined}
                            onClick={canMatch ? () => openMatch(row.paymentId) : undefined}
                            onKeyDown={
                              canMatch
                                ? (event) => {
                                    if (event.target !== event.currentTarget) return;
                                    if (event.key === 'Enter' || event.key === ' ') {
                                      event.preventDefault();
                                      openMatch(row.paymentId);
                                    }
                                  }
                                : undefined
                            }
                            tabIndex={canMatch ? 0 : undefined}
                          >
                            <th scope="row" data-label="Method / reference">
                              <strong>{methodLabel(row.method)}</strong>
                              <br />
                              {row.reference ?? row.paymentId.slice(0, 12)}
                            </th>
                            <td data-label="Business date" className="numeric">
                              <span className="numeric">{row.businessDate}</span>
                            </td>
                            <td data-label="Amount" className="numeric">
                              {money(row.amount)}
                            </td>
                            <td data-label="Remaining" className="numeric">
                              {money(row.unallocatedAmount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableScrollRegion>
                ) : null}
                {canShowUnmatchedRows ? (
                  <Pagination slice={waitingPage} label="Waiting payments pages" noun="payments" />
                ) : null}
                {loading ? <LoadingState label="Loading unmatched payment evidence" /> : null}
                {error ? (
                  <p className="field-hint">
                    Matching is unavailable until the latest figures load.
                  </p>
                ) : null}
              </>
            ),
          },
        ]}
      />
    </div>
  );
}
