'use client';
import { useContextFetch } from '@/modules/context/client-context';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import {
  buildContextHref,
  type ContextApiResponse,
  type ContextResolution,
  type ContextSelection,
} from '@/modules/context';
import { Icon } from '@/design-system/icons';
import { Pagination, usePagination } from '@/design-system/pagination';
import {
  Card,
  ContextRequiredState,
  EmptyState,
  ErrorState,
  LoadingState,
  StatusBadge,
} from '@/design-system/primitives';
import { formatQuantity, formatStatusLabel } from '@/design-system/formatters';
import { formatTileMoney } from '@/modules/reporting/format';
import { AddCustomer } from './add-customer';
import type {
  CustomerAccount,
  CustomerAccountsResponse,
  CustomerCapabilities,
  CustomerSummary,
} from './types';

function getErrorMessage(result: unknown, fallback: string): string {
  if (typeof result === 'object' && result !== null && 'message' in result) {
    const message = (result as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message;
  }
  return fallback;
}

function contextRequestUrl(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.set('pathname', pathname);
  return `/api/context?${params.toString()}`;
}

function accountTypeLabel(type: CustomerAccount['accountType']): string {
  switch (type) {
    case 'CREDIT':
      return 'Credit';
    case 'PREPAID_VALUE':
      return 'Prepaid value';
    case 'PREPAID_LITRES':
      return 'Prepaid fuel';
  }
}

/** Two-decimal money for display; a balance that is not recorded shows "—", never zero. */
function money(value: string | null, currency: string): string {
  return value === null ? '—' : formatTileMoney(value, currency);
}

function accountIndicator(account: CustomerAccount): string {
  if (account.accountType === 'CREDIT') {
    const outstanding =
      account.balance === null
        ? 'Balance not recorded'
        : account.balance.trim().startsWith('-')
          ? `${money(account.balance.replace('-', ''), account.currency)} paid ahead`
          : `${money(account.balance, account.currency)} outstanding`;
    return account.availableCredit === null
      ? `${outstanding} · limit not set`
      : `${outstanding} · ${money(account.availableCredit, account.currency)} available`;
  }
  if (account.accountType === 'PREPAID_VALUE') {
    return account.availableBalance === null
      ? 'Balance not recorded'
      : `${money(account.availableBalance, account.currency)} available`;
  }
  if (account.productBalances.length === 0) return 'No product balance';
  return account.productBalances
    .map(
      (product) =>
        `${product.productCode} ${formatQuantity(product.availableLitres, product.unit)}`,
    )
    .join(' · ');
}

/** The figures that matter for one account, in plain words. */
function accountFigures(account: CustomerAccount): Array<{ label: string; value: string }> {
  if (account.accountType === 'CREDIT') {
    return [
      { label: 'Owes us', value: money(account.balance, account.currency) },
      {
        label: 'Credit limit',
        value:
          account.creditLimit === null ? 'Not set' : money(account.creditLimit, account.currency),
      },
      {
        label: 'Can still take on credit',
        value:
          account.availableCredit === null
            ? 'Not set'
            : money(account.availableCredit, account.currency),
      },
    ];
  }
  if (account.accountType === 'PREPAID_VALUE') {
    return [
      { label: 'Balance', value: money(account.balance, account.currency) },
      { label: 'Available to spend', value: money(account.availableBalance, account.currency) },
      { label: 'Held for pending fuel', value: money(account.reservedAmount, account.currency) },
    ];
  }
  return account.productBalances.length === 0
    ? [{ label: 'Fuel prepaid', value: 'No product balance' }]
    : account.productBalances.map((product) => ({
        label: `${product.productName} prepaid`,
        value: `${formatQuantity(product.availableLitres, product.unit)} available`,
      }));
}

function DetailList({
  id,
  items,
}: {
  id: string;
  items: Array<{ label: string; value: ReactNode; wide?: boolean }>;
}) {
  return (
    <dl className="customer-details" id={id}>
      {items.map((item) => (
        <div key={item.label} data-wide={item.wide || undefined}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

type CustomerFilter = 'all' | 'active' | 'suspended' | 'credit';

const FILTERS: ReadonlyArray<{ value: CustomerFilter; label: string }> = [
  { value: 'all', label: 'All customers' },
  { value: 'active', label: 'Active' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'credit', label: 'Credit accounts' },
];

function matchesFilter(customer: CustomerSummary, filter: CustomerFilter): boolean {
  if (filter === 'active') return customer.status === 'ACTIVE';
  if (filter === 'suspended') return customer.status === 'SUSPENDED';
  if (filter === 'credit') return customer.accounts.some((a) => a.accountType === 'CREDIT');
  return true;
}

export function CustomerWorkspace({
  initial,
}: {
  initial?: {
    resolution: ContextResolution;
    customers: CustomerSummary[];
    capabilities?: CustomerCapabilities;
  };
}) {
  const contextFetch = useContextFetch();
  const router = useRouter();
  const searchParams = useSearchParams();
  const search = searchParams.toString();
  const [context, setContext] = useState<ContextResolution | null>(initial?.resolution ?? null);
  const [contextLoading, setContextLoading] = useState(!initial);
  const [contextError, setContextError] = useState<string | null>(null);
  const [customers, setCustomers] = useState<CustomerSummary[]>(initial?.customers ?? []);
  const [capabilities, setCapabilities] = useState<CustomerCapabilities | null>(
    initial?.capabilities ?? null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [filter, setFilter] = useState<CustomerFilter>('all');
  const [hasLoaded, setHasLoaded] = useState(Boolean(initial));
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggleRow = (id: string) =>
    setExpanded((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const current = context?.current ?? null;
  const hasRequiredContext = Boolean(current?.organisationId);

  async function loadContext(signal: AbortSignal) {
    setContextLoading(true);
    setContextError(null);
    try {
      const response = await contextFetch(contextRequestUrl('/customers', search), {
        cache: 'no-store',
        credentials: 'same-origin',
        signal,
      });
      const result = (await response.json()) as Partial<ContextApiResponse> & { message?: string };
      if (!response.ok || !result.data) {
        throw new Error(getErrorMessage(result, 'Authorised customer context could not be loaded'));
      }
      setContext(result.data);
    } catch (cause) {
      if (!signal.aborted) {
        setContext(null);
        setContextError(
          cause instanceof Error
            ? cause.message
            : 'Authorised customer context could not be loaded',
        );
      }
    } finally {
      if (!signal.aborted) setContextLoading(false);
    }
  }

  async function loadCustomers(selection: ContextSelection, signal?: AbortSignal) {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ tenantId: selection.organisationId });
      const response = await fetch(`/api/customers/summary?${params.toString()}`, {
        cache: 'no-store',
        credentials: 'same-origin',
        signal,
      });
      const result: unknown = await response.json();
      if (
        !response.ok ||
        !result ||
        typeof result !== 'object' ||
        !('customers' in result) ||
        !Array.isArray((result as { customers?: unknown }).customers)
      ) {
        throw new Error(getErrorMessage(result, 'Customer accounts could not be loaded'));
      }
      setCustomers((result as CustomerAccountsResponse).customers);
      setCapabilities((result as CustomerAccountsResponse).capabilities ?? null);
      setHasLoaded(true);
    } catch (cause) {
      if (!signal?.aborted) {
        setError(cause instanceof Error ? cause.message : 'Customer accounts could not be loaded');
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
    // The URL is the server-validated context refresh trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, contextFetch]);

  useEffect(() => {
    if (initial || !hasRequiredContext || !current) return;
    const controller = new AbortController();
    void Promise.resolve().then(() => loadCustomers(current, controller.signal));
    return () => controller.abort();
    // Customer accounts are tenant-scoped; legal entity/station changes only
    // refresh the displayed shared context and revalidate the tenant read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.organisationId, current?.legalEntityId, current?.stationId, current?.allStations]);

  const filteredCustomers = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return customers.filter((customer) => {
      if (!matchesFilter(customer, filter)) return false;
      if (!query) return true;
      const accountTypes = customer.accounts.map((account) =>
        accountTypeLabel(account.accountType),
      );
      return [customer.displayName, customer.accountReference, customer.status, ...accountTypes]
        .join(' ')
        .toLowerCase()
        .includes(query);
    });
  }, [customers, searchTerm, filter]);
  const customerPage = usePagination(filteredCustomers);

  const counts = useMemo(
    () => ({
      active: customers.filter((customer) => customer.status === 'ACTIVE').length,
      suspended: customers.filter((customer) => customer.status === 'SUSPENDED').length,
      credit: customers.filter((customer) =>
        customer.accounts.some((account) => account.accountType === 'CREDIT'),
      ).length,
    }),
    [customers],
  );

  // Counts only once the list has loaded; a failed load is not "0 customers".
  const countsReady = !loading && !error && hasLoaded;

  const customerHref = (customer: CustomerSummary) =>
    current
      ? buildContextHref(`/customers/${encodeURIComponent(customer.customerId)}`, search, current)
      : `/customers/${encodeURIComponent(customer.customerId)}`;

  const filterCount = (value: CustomerFilter) =>
    !countsReady ? '—' : customers.filter((customer) => matchesFilter(customer, value)).length;

  const links =
    hasRequiredContext && current ? (
      <nav className="profit-links" aria-label="Customer actions">
        <AddCustomer
          tenantId={current.organisationId}
          legalEntityId={
            current.legalEntityId ??
            // With one company in this organisation there is nothing to choose.
            (() => {
              const companies =
                context?.available?.organisations.find((o) => o.id === current.organisationId)
                  ?.legalEntities ?? [];
              return companies.length === 1 ? (companies[0]?.id ?? null) : null;
            })()
          }
          companies={
            context?.available?.organisations
              .find((o) => o.id === current.organisationId)
              ?.legalEntities.map((entity) => ({ id: entity.id, name: entity.name })) ?? []
          }
          canAdd={capabilities?.manageCustomer ?? false}
          canOpenAccount={capabilities?.openAccount ?? false}
          existing={customers.map((customer) => ({
            name: customer.displayName,
            href: customerHref(customer),
          }))}
        />
        <Link
          className="button button-secondary"
          href={buildContextHref('/customers/account-controls', search, current)}
        >
          Customer controls
        </Link>
      </nav>
    ) : null;

  return (
    <div className="content-grid wide-workspace customer-workspace">
      {contextLoading ? <LoadingState label="Loading authorised context" /> : null}
      {contextError ? <ErrorState message={contextError} /> : null}
      {!contextLoading && !contextError && !hasRequiredContext ? (
        <ContextRequiredState
          title="Select an organisation"
          message="Use the work context selector above to choose an organisation."
        />
      ) : null}

      {hasRequiredContext ? (
        <div
          className="profit-fuel-wrap content-span"
          data-narrow-notch={capabilities?.manageCustomer ? undefined : ''}
          style={
            { '--notch-w': capabilities?.manageCustomer ? '20.5rem' : '11rem' } as CSSProperties
          }
        >
          <Card
            as="section"
            className="panel profit-panel profit-fuel-card"
            aria-labelledby="customer-list-title"
          >
            <h2 id="customer-list-title" className="profit-title">
              Customer accounts
            </h2>

            {customers.length > 0 ? (
              <div className="list-toolbar">
                <label className="list-search">
                  <Icon name="search" />
                  <input
                    id="customer-search"
                    type="search"
                    aria-label="Search customers"
                    value={searchTerm}
                    onChange={(event) => setSearchTerm(event.target.value)}
                    placeholder="Search customers…"
                    autoComplete="off"
                  />
                </label>
                <div className="list-filters" role="group" aria-label="Filter customers">
                  {FILTERS.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className="list-filter"
                      aria-pressed={filter === item.value}
                      onClick={() => setFilter(item.value)}
                    >
                      {item.label}
                      <span>{filterCount(item.value)}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {loading ? <LoadingState label="Loading customer accounts" /> : null}
            {error ? (
              <ErrorState
                message={error}
                action={
                  <button
                    className="button button-secondary"
                    onClick={() => current && void loadCustomers(current)}
                  >
                    Retry
                  </button>
                }
              />
            ) : null}
            {!loading && !error && customers.length === 0 ? (
              <EmptyState
                layout="block"
                icon="users"
                title="No customers yet"
                message="Use Add customer above to set up the first one."
              />
            ) : null}
            {!loading && !error && customers.length > 0 && filteredCustomers.length === 0 ? (
              <EmptyState
                layout="block"
                icon="search"
                title="No matching customers"
                message="Try a different name or reference."
              />
            ) : null}
            {!loading && !error && filteredCustomers.length > 0 ? (
              <div className="list-table customer-table">
                <div className="list-head" aria-hidden="true">
                  <span>Customer</span>
                  <span>Account type</span>
                  <span>Status</span>
                  <span>Balance</span>
                </div>
                <ul className="list-rows" aria-label="Customer accounts">
                  {customerPage.rows.map((customer) => {
                    const open = expanded.has(customer.customerId);
                    const detailsId = `customer-details-${customer.customerId}`;
                    const contacts = Object.entries(customer.contactMetadata);
                    return (
                      <li
                        key={customer.customerId}
                        className="customer-item"
                        data-open={open || undefined}
                      >
                        <div
                          className="list-row customer-row"
                          onClick={() => toggleRow(customer.customerId)}
                        >
                          <span className="list-name">
                            <span>
                              <strong>{customer.displayName}</strong>
                              <small>{customer.accountReference}</small>
                            </span>
                          </span>
                          <span className="list-cell" data-label="Account type">
                            {customer.accounts.length > 0
                              ? customer.accounts.map((account) => (
                                  <span key={account.accountId}>
                                    {accountTypeLabel(account.accountType)}
                                  </span>
                                ))
                              : 'No account opened'}
                          </span>
                          <span className="list-cell" data-label="Status">
                            <StatusBadge
                              tone={customer.status === 'ACTIVE' ? 'positive' : 'neutral'}
                            >
                              {formatStatusLabel(customer.status)}
                            </StatusBadge>
                          </span>
                          <span className="list-cell" data-label="Balance">
                            {customer.accounts.length > 0
                              ? customer.accounts.map((account) => (
                                  <span key={account.accountId}>{accountIndicator(account)}</span>
                                ))
                              : 'No account yet'}
                          </span>
                          <button
                            type="button"
                            className="customer-toggle"
                            aria-expanded={open}
                            aria-controls={detailsId}
                            aria-label={`${open ? 'Hide' : 'Show'} details for ${customer.displayName}`}
                          >
                            <Icon name="chevron-down" />
                          </button>
                        </div>
                        {open ? (
                          <div className="customer-expanded" id={detailsId}>
                            {customer.accounts.map((account) => (
                              <section
                                key={account.accountId}
                                className="customer-account"
                                aria-label={`${accountTypeLabel(account.accountType)} account`}
                              >
                                {customer.accounts.length > 1 ? (
                                  <h3>{accountTypeLabel(account.accountType)} account</h3>
                                ) : null}
                                <DetailList
                                  id={`${detailsId}-${account.accountId}`}
                                  items={accountFigures(account)}
                                />
                                {account.ready ? null : (
                                  <p className="customer-activity-empty">
                                    Not ready for fuel sales yet.
                                  </p>
                                )}
                              </section>
                            ))}
                            {contacts.length > 0 ? (
                              <DetailList
                                id={`${detailsId}-about`}
                                items={contacts.map(([key, value]) => ({
                                  label: formatStatusLabel(key),
                                  value,
                                }))}
                              />
                            ) : null}
                            <Link
                              className="button button-primary customer-open"
                              href={customerHref(customer)}
                              onClick={(event) => {
                                // Go there explicitly, so the row's own click can never swallow it.
                                event.preventDefault();
                                router.push(customerHref(customer));
                              }}
                            >
                              Open full account
                              <Icon name="arrow-right" />
                            </Link>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
                <Pagination slice={customerPage} label="Customers pages" noun="customers" />
              </div>
            ) : null}
          </Card>
          {links}
        </div>
      ) : null}
    </div>
  );
}
