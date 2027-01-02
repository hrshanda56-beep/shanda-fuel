'use client';
import { useContextFetch } from '@/modules/context/client-context';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildContextHref,
  contextRoutePolicy,
  type ContextApiResponse,
  type ContextResolution,
  type ContextSelection,
} from '@/modules/context';
import {
  Button,
  Card,
  ContextRequiredState,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  StatusBadge,
  SuccessState,
} from '@/design-system/primitives';
import { useToast } from '@/design-system/feedback-provider';
import { FloatingMenuList } from '@/design-system/floating-menu-list';
import { Modal } from '@/design-system/modal';
import { AddSupplierWizard, roleFlags, type NewSupplierValue } from './add-supplier-wizard';
import { NotchedCard } from '@/design-system/notched-card';
import { Icon } from '@/design-system/icons';
import { formatTileMoney } from '@/modules/reporting/format';
import { creditLimitCells, isOverdue, overduePercent } from './supplier-format';

type SupplierSummary = {
  supplierId: string;
  code: string;
  legalName: string;
  current: string;
  overdue: string;
  total: string;
  asOf?: string;
  creditLimit?: { status: string; limit: string | null; available: string | null };
  providesTransport?: boolean;
};

type SupplierFilter = 'all' | 'overdue' | 'current';

const FILTERS: ReadonlyArray<{ value: SupplierFilter; label: string }> = [
  { value: 'all', label: 'All suppliers' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'current', label: 'Up to date' },
];

function matchesFilter(row: SupplierSummary, filter: SupplierFilter): boolean {
  if (filter === 'overdue') return isOverdue(row);
  if (filter === 'current') return !isOverdue(row);
  return true;
}

const SUPPLIER_ROUTE_POLICY = contextRoutePolicy('/suppliers');

function getErrorMessage(result: unknown, fallback: string): string {
  if (typeof result === 'object' && result !== null && 'message' in result) {
    const message = (result as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message;
  }
  return fallback;
}

function newIdempotencyKey(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
}

function contextRequestUrl(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.set('pathname', pathname);
  return `/api/context?${params.toString()}`;
}

function legalEntityName(
  resolution: ContextResolution,
  selection: ContextSelection,
): string | null {
  for (const organisation of resolution.available.organisations) {
    if (organisation.id !== selection.organisationId) continue;
    return (
      organisation.legalEntities.find((entity) => entity.id === selection.legalEntityId)?.name ??
      null
    );
  }
  return null;
}

/** Row actions. A sibling of the row link, not inside it, so a click never opens the supplier. */
function SupplierRowMenu({ row, href }: { row: SupplierSummary; href: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLElement | null>(null);
  const dismiss = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !listRef.current?.contains(target)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toast = useToast();

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(row.code);
      setCopied(true);
      window.setTimeout(() => {
        setCopied(false);
        setOpen(false);
      }, 900);
    } catch {
      toast.error('Could not copy the code. Copy it by hand instead.');
      setOpen(false);
    }
  }

  return (
    <div className="row-menu" ref={rootRef} data-open={open || undefined}>
      <button
        ref={triggerRef}
        type="button"
        className="row-menu-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Actions for ${row.legalName}`}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="more" />
      </button>
      {open ? (
        <FloatingMenuList
          anchorRef={triggerRef}
          onElement={(node) => {
            listRef.current = node;
          }}
          onDismiss={dismiss}
          className="row-menu-list"
          role="menu"
        >
          <Link
            role="menuitem"
            className="row-menu-item"
            href={href}
            onClick={(event) => {
              // Close the menu and go there explicitly, so the click can never be lost.
              event.preventDefault();
              setOpen(false);
              router.push(href);
            }}
          >
            <Icon name="arrow-right" />
            Open supplier
          </Link>
          <button
            type="button"
            role="menuitem"
            className="row-menu-item"
            onClick={() => void copyCode()}
          >
            <Icon name={copied ? 'check' : 'tag'} />
            {copied ? 'Copied' : 'Copy supplier code'}
          </button>
        </FloatingMenuList>
      ) : null}
    </div>
  );
}

export function SupplierWorkspace({
  initial,
  transportersOnly = false,
}: {
  initial?: { resolution: ContextResolution; rows: SupplierSummary[] };
  /** Show only companies that bring fuel to the station. */
  transportersOnly?: boolean;
}) {
  const contextFetch = useContextFetch();
  const searchParams = useSearchParams();
  const search = searchParams.toString();
  const [context, setContext] = useState<ContextResolution | null>(initial?.resolution ?? null);
  const [contextLoading, setContextLoading] = useState(!initial);
  const [contextError, setContextError] = useState<string | null>(null);
  const [allRows, setRows] = useState<SupplierSummary[]>(initial?.rows ?? []);
  const rows = useMemo(
    () => (transportersOnly ? allRows.filter((row) => row.providesTransport) : allRows),
    [allRows, transportersOnly],
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createSuccess, setCreateSuccess] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filter, setFilter] = useState<SupplierFilter>('all');

  const current = context?.current ?? null;
  const currentLegalEntityName = useMemo(
    () => (context && current ? legalEntityName(context, current) : null),
    [context, current],
  );
  const hasRequiredContext = Boolean(
    current?.organisationId &&
    current.legalEntityId &&
    (SUPPLIER_ROUTE_POLICY.allStationsAllowed || current.stationId),
  );

  async function loadContext(signal: AbortSignal) {
    setContextLoading(true);
    setContextError(null);
    try {
      const response = await contextFetch(contextRequestUrl('/suppliers', search), {
        cache: 'no-store',
        credentials: 'same-origin',
        signal,
      });
      const result = (await response.json()) as Partial<ContextApiResponse> & {
        message?: string;
      };
      if (!response.ok || !result.data) {
        throw new Error(getErrorMessage(result, 'Authorised supplier context could not be loaded'));
      }
      setContext(result.data);
    } catch (cause) {
      if (!signal.aborted) {
        setContext(null);
        setContextError(
          cause instanceof Error
            ? cause.message
            : 'Authorised supplier context could not be loaded',
        );
      }
    } finally {
      if (!signal.aborted) setContextLoading(false);
    }
  }

  async function loadSummary(selection: ContextSelection, signal?: AbortSignal) {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        tenantId: selection.organisationId,
        legalEntityId: selection.legalEntityId ?? '',
      });
      const response = await fetch(`/api/suppliers/summary?${params.toString()}`, {
        cache: 'no-store',
        credentials: 'same-origin',
        signal,
      });
      const result: unknown = await response.json();
      if (!response.ok || !Array.isArray(result)) {
        throw new Error(getErrorMessage(result, 'Supplier balances could not be loaded'));
      }
      setRows(result as SupplierSummary[]);
    } catch (cause) {
      if (!signal?.aborted) {
        setError(cause instanceof Error ? cause.message : 'Supplier balances could not be loaded');
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    if (initial) return;
    const controller = new AbortController();
    void Promise.resolve().then(() => loadContext(controller.signal));
    return () => controller.abort();
    // The URL is only a context refresh trigger. The server context endpoint
    // validates every requested dimension before returning current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, contextFetch]);

  useEffect(() => {
    if (initial || !hasRequiredContext || !current) return;
    const controller = new AbortController();
    void Promise.resolve().then(() => loadSummary(current, controller.signal));
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.organisationId, current?.legalEntityId, current?.stationId, current?.allStations]);

  function resetCreateForm() {
    setCreateError(null);
    setCreateSuccess(null);
  }

  async function submitCreate(value: NewSupplierValue) {
    if (!current?.legalEntityId) return;

    const code = value.code.trim();
    const legalName = value.legalName.trim();
    const registrationReference = value.registrationReference.trim();
    const creditDays = value.creditDays.trim();
    const creditLimit = value.creditLimit.trim().replace(/,/g, '');
    const createForm = value;

    setCreating(true);
    setCreateError(null);
    setCreateSuccess(null);
    try {
      const response = await fetch('/api/suppliers/commands', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': newIdempotencyKey(),
        },
        body: JSON.stringify({
          commandType: 'CreateSupplier',
          tenantId: current.organisationId,
          legalEntityId: current.legalEntityId,
          code,
          legalName,
          ...roleFlags(value.role),
          ...(registrationReference ? { registrationReference } : {}),
          ...(createForm.contactName.trim() ? { contactName: createForm.contactName.trim() } : {}),
          ...(createForm.contactPhone.trim()
            ? { contactPhone: createForm.contactPhone.trim() }
            : {}),
          ...(createForm.contactEmail.trim()
            ? { contactEmail: createForm.contactEmail.trim() }
            : {}),
          ...(creditDays ? { defaultCreditDays: Number(creditDays) } : {}),
          ...(creditLimit ? { creditLimit } : {}),
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(getErrorMessage(result, 'Supplier could not be created'));

      setCreateSuccess(
        transportersOnly ? `Transporter ${code} was created.` : `Supplier ${code} was created.`,
      );
      setCreateOpen(false);
      await loadSummary(current);
    } catch (cause) {
      setCreateError(cause instanceof Error ? cause.message : 'Supplier could not be created');
    } finally {
      setCreating(false);
    }
  }

  const supplierSelection = current;
  const filteredRows = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return rows.filter(
      (row) =>
        matchesFilter(row, filter) &&
        (!query || `${row.code} ${row.legalName}`.toLowerCase().includes(query)),
    );
  }, [rows, searchTerm, filter]);
  const listReady = !loading && !error;
  const filterCount = (value: SupplierFilter) =>
    listReady ? rows.filter((row) => matchesFilter(row, value)).length : '—';

  return (
    <div className="content-grid wide-workspace">
      {contextLoading ? <LoadingState label="Loading" /> : null}
      {contextError ? (
        <ErrorState
          message={contextError}
          action={<Button onClick={() => window.location.reload()}>Retry</Button>}
        />
      ) : null}
      {!contextLoading && !contextError && !hasRequiredContext ? (
        <ContextRequiredState
          title="Select a legal entity"
          message={
            transportersOnly
              ? 'Choose a company from the work context to see its transporters.'
              : 'Choose a company from the work context to see what it owes suppliers.'
          }
        />
      ) : null}

      {createSuccess ? (
        <SuccessState
          title={transportersOnly ? 'Transporter created' : 'Supplier created'}
          message={createSuccess}
        />
      ) : null}

      {hasRequiredContext && supplierSelection ? (
        <NotchedCard
          title={transportersOnly ? 'Transporters' : 'Supplier balances'}
          titleId="supplier-creditors-title"
          wrapperClassName="content-span"
          notchWidth={9}
          actions={
            <Button
              onClick={() => {
                resetCreateForm();
                setCreateOpen(true);
              }}
            >
              {transportersOnly ? 'Add transporter' : 'Add supplier'}
            </Button>
          }
        >
          <div className="list-toolbar">
            {rows.length > 0 ? (
              <>
                <label className="list-search">
                  <Icon name="search" />
                  <input
                    id="supplier-search"
                    type="search"
                    aria-label={transportersOnly ? 'Search transporters' : 'Search suppliers'}
                    value={searchTerm}
                    onChange={(event) => setSearchTerm(event.target.value)}
                    placeholder={transportersOnly ? 'Search transporters…' : 'Search suppliers…'}
                    autoComplete="off"
                  />
                </label>
                <div
                  className="list-filters"
                  role="group"
                  aria-label={transportersOnly ? 'Filter transporters' : 'Filter suppliers'}
                >
                  {FILTERS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className="list-filter"
                      aria-pressed={filter === item.value}
                      onClick={() => setFilter(item.value)}
                    >
                      {transportersOnly && item.value === 'all' ? 'All transporters' : item.label}
                      <span>{filterCount(item.value)}</span>
                    </button>
                  ))}
                </div>
              </>
            ) : null}
          </div>

          {loading ? (
            <LoadingState
              label={transportersOnly ? 'Loading transporters' : 'Loading supplier balances'}
            />
          ) : null}
          {error ? (
            <ErrorState
              message={error}
              action={<Button onClick={() => void loadSummary(supplierSelection)}>Retry</Button>}
            />
          ) : null}
          {listReady && rows.length === 0 ? (
            <EmptyState
              layout="block"
              icon="users"
              title={transportersOnly ? 'No transporters yet' : 'No suppliers yet'}
              message={
                transportersOnly
                  ? 'Use Add transporter to create the first one.'
                  : 'Use Add supplier to create the first one.'
              }
            />
          ) : null}
          {listReady && rows.length > 0 && filteredRows.length === 0 ? (
            <EmptyState
              layout="block"
              icon="search"
              title={transportersOnly ? 'No matching transporters' : 'No matching suppliers'}
              message="Try a different name or code."
            />
          ) : null}
          {listReady && filteredRows.length > 0 ? (
            <div className="list-table supplier-table">
              <div className="list-head" aria-hidden="true">
                <span>{transportersOnly ? 'Transporter' : 'Supplier'}</span>
                <span>Status</span>
                <span>Not yet due</span>
                <span>Overdue</span>
                <span>Total</span>
                <span>Credit</span>
                <span />
              </div>
              <ul
                className="list-rows"
                aria-label={transportersOnly ? 'Transporters' : 'Supplier balances'}
              >
                {filteredRows.map((row) => {
                  const href = buildContextHref(
                    `/suppliers/${encodeURIComponent(row.supplierId)}`,
                    search,
                    supplierSelection,
                  );
                  const late = isOverdue(row);
                  const credit = creditLimitCells(row.creditLimit);
                  return (
                    <li key={row.supplierId} className="list-item">
                      <Link className="list-row" href={href}>
                        <span className="list-name">
                          <span>
                            <strong>{row.legalName}</strong>
                            <small>{row.code}</small>
                          </span>
                        </span>
                        <span className="list-cell list-status" data-label="Status">
                          <span className="balance-bar" aria-hidden="true">
                            <span style={{ width: `${late ? overduePercent(row) : 0}%` }} />
                          </span>
                          <span data-tone={late ? 'warning' : undefined}>
                            {late ? `${overduePercent(row)}% overdue` : 'Up to date'}
                          </span>
                        </span>
                        <span className="list-cell list-amount" data-label="Not yet due">
                          {formatTileMoney(row.current)}
                        </span>
                        <span
                          className="list-cell list-amount"
                          data-label="Overdue"
                          data-tone={late ? 'warning' : undefined}
                        >
                          {formatTileMoney(row.overdue)}
                        </span>
                        <span className="list-cell list-amount" data-label="Total">
                          {formatTileMoney(row.total)}
                        </span>
                        <span
                          className="list-cell list-amount list-stack"
                          data-label="Credit"
                          data-tone={credit.over ? 'warning' : undefined}
                        >
                          {credit.over ? (
                            <StatusBadge tone="critical">Over limit</StatusBadge>
                          ) : null}
                          <span>{credit.limit}</span>
                          {credit.available !== '—' ? (
                            <small>{credit.available} available</small>
                          ) : null}
                        </span>
                      </Link>
                      <SupplierRowMenu row={row} href={href} />
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </NotchedCard>
      ) : null}

      <Modal
        open={createOpen}
        onClose={() => {
          if (!creating) setCreateOpen(false);
        }}
        title={transportersOnly ? 'Add transporter' : 'Add supplier'}
        presentation="page"
        backLabel={transportersOnly ? 'Transporters' : 'Suppliers'}
        dismissible={!creating}
        discardGuard
      >
        <AddSupplierWizard
          initialRole={transportersOnly ? 'TRANSPORT' : ''}
          fixedRole={transportersOnly}
          companyName={currentLegalEntityName ?? 'the selected company'}
          existing={allRows.map((row) => ({
            supplierId: row.supplierId,
            name: row.legalName,
            code: row.code,
          }))}
          busy={creating}
          error={createError}
          onCancel={() => setCreateOpen(false)}
          onSubmit={(value) => void submitCreate(value)}
        />
      </Modal>
    </div>
  );
}
