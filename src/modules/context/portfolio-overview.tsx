import 'server-only';
import { Suspense } from 'react';
import Link from 'next/link';
import {
  Card,
  EmptyState,
  ErrorState,
  AccessDeniedState,
  LoadingState,
} from '@/design-system/primitives';
import { withRequestAuthority } from '@/modules/tenancy/request-authority';
import { AppError, isAccessRefusal } from '@/platform/errors';
import { observeError } from '@/platform/observability';
import { formatDecimal, formatMoney } from '@/design-system/formatters';
import { buildContextHref } from './routes';
import type { ContextResolution } from './contracts';
import { portfolioStations, readLimiter, type PortfolioArea } from './portfolio';
import { getSupplierSummaryFromRequest } from '@/modules/creditors/queries';
import { getNoicDepotFuelFromRequest } from '@/modules/release-notes/sord-queries';
import { DepotFuelCard } from '@/modules/release-notes/ui/depot-fuel';
import { PortfolioOperationsTable, PortfolioStationRow } from './portfolio-table';
import { loadPortfolioStation, type PortfolioFact } from './portfolio-data';
const paths: Record<PortfolioArea, string> = {
  operations: '/operations/daily',
  reconciliations: '/operations/reconciliations',
  finance: '/finance',
  cash: '/cash',
  settlements: '/settlements',
  valuation: '/inventory/valuation',
};
export function PortfolioOverview({
  request,
  resolution,
  area,
}: {
  request: Request;
  resolution: ContextResolution;
  area: PortfolioArea;
}) {
  const rows = portfolioStations(resolution);
  const run = readLimiter();
  if (!rows.length)
    return (
      <EmptyState
        title="No stations available"
        message="No authorized stations are available in this organisation."
      />
    );
  if (area === 'operations' || area === 'reconciliations')
    return (
      <section className="portfolio-overview" aria-label="All stations overview">
        <PortfolioOperationsTable count={rows.length}>
          {rows.map((row) => (
            <Suspense
              key={row.station.id}
              fallback={
                <PortfolioStationRow
                  name={row.station.name}
                  entity={row.entityName}
                  href={buildContextHref('/operations/daily', '', row.selection)}
                  message="Loading station…"
                />
              }
            >
              <StationFacts request={request} row={row} area={area} run={run} table />
            </Suspense>
          ))}
        </PortfolioOperationsTable>
      </section>
    );
  return (
    <section className="portfolio-overview" aria-label="All stations overview">
      <p className="portfolio-note portfolio-note-lead">
        {rows.length} stations · Open a station to view its records.
      </p>
      {area === 'finance' ? (
        <p className="portfolio-note">
          Payables and credit warnings belong to a legal entity and may appear at more than one
          station. They are not added together.
        </p>
      ) : null}
      <div className="portfolio-grid">
        {rows.map((row) => {
          const path =
            area === 'cash' || area === 'settlements'
              ? `/stations/${row.station.id}/${area}`
              : paths[area];
          return (
            <Card as="section" className="panel portfolio-station-card" key={row.station.id}>
              <div className="portfolio-card-head">
                <div>
                  <h2>
                    <Link href={buildContextHref(path, '', row.selection)}>{row.station.name}</Link>
                  </h2>
                  <p className="portfolio-card-entity">{row.entityName}</p>
                </div>
              </div>
              <Suspense fallback={<LoadingState label={`Loading ${row.station.name}…`} />}>
                <StationFacts request={request} row={row} area={area} run={run} />
              </Suspense>
            </Card>
          );
        })}
      </div>
      {area === 'valuation'
        ? [
            ...new Map(rows.map((row) => [row.selection.legalEntityId, row.selection])).values(),
          ].map((selection) => (
            <Suspense key={selection.legalEntityId} fallback={null}>
              <CompanyDepotFuel request={request} selection={selection} />
            </Suspense>
          ))
        : null}
    </section>
  );
}
/** Fuel still at NOIC depots belongs to the company, so it shows without opening a station. */
async function CompanyDepotFuel({
  request,
  selection,
}: {
  request: Request;
  selection: ReturnType<typeof portfolioStations>[number]['selection'];
}) {
  const { organisationId, legalEntityId } = selection;
  if (!legalEntityId) return null;
  const fuel = await withRequestAuthority(() =>
    getNoicDepotFuelFromRequest(request, { tenantId: organisationId, legalEntityId }),
  );
  return fuel ? (
    <DepotFuelCard fuel={fuel} href={buildContextHref('/release-notes', 'tab=sord', selection)} />
  ) : null;
}
async function StationFacts({
  request,
  row,
  area,
  run,
  table = false,
}: {
  table?: boolean;
  request: Request;
  row: ReturnType<typeof portfolioStations>[number];
  area: PortfolioArea;
  run: ReturnType<typeof readLimiter>;
}) {
  const stationHref = buildContextHref(
    area === 'reconciliations'
      ? `/stations/${row.station.id}/reconciliations`
      : '/operations/daily',
    '',
    row.selection,
  );
  const rowProps = { name: row.station.name, entity: row.entityName, href: stationHref };
  let facts: Awaited<ReturnType<typeof loadPortfolioStation>>;
  try {
    facts = await run(() =>
      withRequestAuthority(() => loadPortfolioStation(request, row.selection, area)),
    );
  } catch (error) {
    if (isAccessRefusal(error))
      return table ? (
        <PortfolioStationRow {...rowProps} message="Access restricted" />
      ) : (
        <AccessDeniedState />
      );
    observeError(request, error, 'portfolio.station.read');
    if (table)
      return (
        <PortfolioStationRow
          {...rowProps}
          message="Station data unavailable. Reload to try again."
        />
      );
    return (
      <ErrorState
        title="Station data unavailable"
        message="Reload to try again. Other stations are shown independently."
      />
    );
  }
  if (table) return <PortfolioStationRow {...rowProps} facts={facts} />;
  if (!facts.length) return <p>No records available.</p>;
  const shown = facts.slice(0, VISIBLE_FACTS);
  const more = facts.slice(VISIBLE_FACTS);
  return (
    <>
      <dl className="portfolio-facts">
        {shown.map((fact, index) => (
          <PortfolioFactRow key={index} fact={fact} />
        ))}
      </dl>
      {more.length > 0 ? (
        <details className="portfolio-more">
          <summary>Show {more.length} more</summary>
          <dl className="portfolio-facts">
            {more.map((fact, index) => (
              <PortfolioFactRow key={index} fact={fact} />
            ))}
          </dl>
        </details>
      ) : null}
    </>
  );
}

/** A card shows the first few items; the rest stay one tap away. */
const VISIBLE_FACTS = 4;

/** "Headline — explanation": the headline is the link, the explanation sits quietly beneath. */
function PortfolioFactRow({ fact }: { fact: PortfolioFact }) {
  const [headline = '', ...rest] = fact.value.split(' — ');
  const detail = rest.join(' — ');
  return (
    <div>
      <dt>{fact.label}</dt>
      <dd>
        <span className="portfolio-fact-headline">
          {fact.href ? <Link href={fact.href}>{headline}</Link> : headline}
        </span>
        {detail ? <small className="portfolio-fact-detail">{detail}</small> : null}
      </dd>
    </div>
  );
}

export function SupplierPortfolio({
  request,
  resolution,
}: {
  request: Request;
  resolution: ContextResolution;
}) {
  const run = readLimiter();
  const current = resolution.current;
  const organisation = resolution.available.organisations.find(
    (row) => row.id === current?.organisationId,
  );
  const entities =
    organisation?.legalEntities.filter(
      (row) => !current?.legalEntityId || row.id === current.legalEntityId,
    ) ?? [];
  return (
    <section aria-label="All legal entities">
      <p>All stations · supplier balances are shown once per legal entity.</p>
      {entities.map((entity) => (
        <Card as="section" className="panel" key={entity.id}>
          <h2>{entity.name}</h2>
          <Suspense fallback={<LoadingState label="Loading suppliers…" />}>
            <EntitySuppliers
              request={request}
              tenantId={organisation!.id}
              entityId={entity.id}
              run={run}
            />
          </Suspense>
        </Card>
      ))}
    </section>
  );
}
async function EntitySuppliers({
  request,
  tenantId,
  entityId,
  run,
}: {
  request: Request;
  tenantId: string;
  entityId: string;
  run: ReturnType<typeof readLimiter>;
}) {
  let rows: Awaited<ReturnType<typeof getSupplierSummaryFromRequest>>;
  try {
    rows = await run(() =>
      withRequestAuthority(() =>
        getSupplierSummaryFromRequest(request, { tenantId, legalEntityId: entityId }),
      ),
    );
  } catch (error) {
    if (isAccessRefusal(error)) return <AccessDeniedState />;
    observeError(request, error, 'portfolio.suppliers.read');
    return <ErrorState title="Supplier data unavailable" message="Reload to try again." />;
  }
  if (!rows.length) return <p>No suppliers available.</p>;
  return (
    <div className="list-table supplier-portfolio-table">
      <div className="list-head" aria-hidden="true">
        <span>Supplier</span>
        <span>Balance</span>
      </div>
      <ul className="list-rows" aria-label="Suppliers">
        {rows.map((row) => (
          <li key={row.supplierId}>
            <Link
              className="list-row"
              href={`/suppliers/${row.supplierId}?${new URLSearchParams({ tenantId, legalEntityId: entityId, allStations: 'true' })}`}
            >
              <span className="list-name">
                <span>
                  <strong>{row.legalName}</strong>
                </span>
              </span>
              <span className="list-cell">{formatMoney(row.total, row.currency)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
