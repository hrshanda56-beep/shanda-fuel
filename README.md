# Shanda Fuel..

Shanda Fuel is a commercial, multi-tenant SaaS for fuel-station operations and financial control: forecourt readings, shifts, reconciliation, inventory, cash custody, electronic settlements, suppliers, customers, expenses, profitability, approvals, evidence, audit, and reporting.

Status: See [`docs/CURRENT_STATUS.md`](docs/CURRENT_STATUS.md) for the
canonical implementation and release snapshot. This README is orientation
material, not a source of truth.

The initial operating context is TEI Oils / Triumph Energy Investments in Zimbabwe, while the product is designed as reusable SaaS for multiple fuel businesses. Product domain: `fuel.shandahr.com`. Tenant isolation and traceable source-of-truth ledgers are foundational requirements.

## Start here

1. Read [`AGENTS.md`](AGENTS.md).
2. Read the canonical [`docs/PRODUCT_SPEC.md`](docs/PRODUCT_SPEC.md), [`docs/DECISIONS.md`](docs/DECISIONS.md), [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md), and [`docs/CURRENT_STATUS.md`](docs/CURRENT_STATUS.md).
3. Read [`docs/PARALLEL_EXECUTION.md`](docs/PARALLEL_EXECUTION.md), the relevant workstream, and shared contracts.
4. Work in an isolated branch/worktree; do not work directly on `main`.

## Documentation map

- [`docs/`](docs/) — canonical knowledge base plus supporting documentation.
- [`docs/onboarding/`](docs/onboarding/) — setup and cutover support material.
- [`docs/contracts/`](docs/contracts/) — shared vocabulary and module/platform boundaries.
- [`docs/workstreams/`](docs/workstreams/) — ownership, dependencies, and handoffs.
- [`docs/decisions/`](docs/decisions/) — ADRs for material deviations or refinements.
- [`docs/spec/`](docs/spec/) — supporting detailed product and UX references.

The onboarding workbook contains real-world configuration placeholders. Blank or unknown station, bank, tank, supplier, customer, threshold, tax-policy, or opening-balance values are not software-development blockers and must not be fabricated into code. Tax treatment remains tax-ready but externally confirmed.

The current repository state, implementation baseline, and remaining work are
defined by [`docs/CURRENT_STATUS.md`](docs/CURRENT_STATUS.md) and
[`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md).

## Development foundation

The A0 foundation is a Node-runtime Next.js App Router application with strict TypeScript, pnpm, Vitest, Playwright/axe, Drizzle ORM, and PostgreSQL seams. Product modules are intentionally scaffolds until their owning workstreams begin.

```sh
pnpm install
pnpm dev
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test:unit
pnpm test:integration
pnpm test:e2e
pnpm build
```

Database commands use `DATABASE_DIRECT_URL` for direct migration connections where available. Never point local commands at production. The canonical migration history is owned by A0/integration; feature agents propose reviewed migration-ready changes rather than creating competing histories.

`pnpm test:integration` is a fail-closed PostgreSQL gate: it requires `DATABASE_URL`, applies/uses a dedicated test database, and does not silently skip when configuration is absent. `pnpm test:unit` remains PostgreSQL-independent.

Health endpoints are available at `/api/health` (liveness only) and `/api/readiness` (reports database readiness without exposing secrets). Database access is server-only.
