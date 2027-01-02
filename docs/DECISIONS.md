# Shanda Fuel — Decision Log

## DEC-057 — Owners never wait on anyone to approve (ACCEPTED, 2026-11-22)

The project lead asked that owners need no approval from anyone, including another owner. Before this, one owner could approve their own work only while they were the only active owner; with two owners each needed the other.

1. **An active owner at the station may approve their own request, however many owners there are.** This covers prices (DEC-049), expenses, purchase orders, cost revaluations, reconciliations, delivery loss claims and settlements (DEC-055) and receiving cash they recorded. One shared rule (`src/platform/security/separation-of-duties.ts`) decides it.
2. **Everyone else is unchanged.** Finance and administrators still need another approver or an owner; supervisors and attendants never approve their own and are never counted as the second approver.
3. **The "confirm it's you" password re-check stays.** It is the owner proving who they are, not a second person approving.
4. **Delivery loss claims (migration 0121).** The table check that stopped the recorder approving a claim is dropped, because a check cannot see the approver's role. The approve command refuses a non-owner recorder.
5. Supersedes the "sole owner only" wording in DEC-049 and the earlier separation-of-duties rule. The audit trail still records who requested and who approved, so an owner approving their own work remains visible.

## DEC-055 — Recovering a delivery loss with approval (ACCEPTED, 2026-11-20)

**Status:** ACCEPTED on the explicit instruction of the project lead ("lets go with your recommendations", 2026-11-20). The
approval workflow is built (migration 0116). The accounting rules below are accepted, but Finance must
still review them before production, and no ledger posting is built yet.

**Accounting rules (accepted):**
1. While a claim is open it is a memo beside the stock loss; no asset is booked. A claim agreed in writing may be booked as a receivable by Finance, with its own approval.
2. On payback the credit goes to one separate "fuel loss recovered" report line for all three methods (cash received; less owed to the transporter; less owed to the supplier), so reports show gross loss, recovered and net loss. It does not change the stock cost history. Today a recovery lowers what is owed (supplier account) but does not yet reach profit; the report line is not built.
3. A write-off is NOT posted as a new expense (changed 2026-11-20 after reading the code). The shortage is already in cost of sales: stock is received at the full invoiced cost spread over the litres actually received, so a shortage raises the cost per litre and reaches profit as the fuel is sold. A separate "Fuel loss" expense would count it twice. A write-off only closes the claim; Finance may show the loss as its own report line, as a split of cost of sales.
4. A claim keeps its own currency and is converted at the settlement or write-off date rate. The expected amount is a memo and is never converted.
5. A part payment settles only what was received; the rest stays open until an approver writes it off or keeps waiting.
- Finance notes: a recovery after a closed period posts in the period it is received; a deduction from a taxed bill reduces the net amount, not the tax.

- **The company bears the loss first, until it is repaid.** The project lead wants a special
  treatment, because the fuel is gone now but is expected to be paid back.
- **Who is repaid, and how, is decided case by case** and must be customisable. It is not a fixed rule.
- **A write-off is a loss (an expense).**
- **Permissions and checks.** Recording a settlement needs the fresh identity check. A supervisor and
  above may record it; the administrator and the owner approve it.
- **Money.** USD for now, but other currencies may come, so the currency stays on each claim. The
  amount is typed by the person, never calculated.
- **Confirmed by the project lead (2026-11-20):** the expected amount is recorded when the claim is
  raised; both the raised claim and its settlement need an administrator or owner to approve; a
  settlement is paid back in cash, taken off the transport company's bill, or taken off what is owed to
  the supplier, chosen per case; Finance is to confirm the accounting treatment.
- **Built (migration 0116, no ledger posting).** `delivery.loss.record` (supervisor, area manager,
  finance, administrator, owner) and `delivery.loss.approve` (administrator, owner), both needing the
  fresh identity check. Every change goes to "waiting for approval"; the person who recorded it cannot
  approve it; a claim can be sent back with a reason; an approved settlement or write-off is closed.
  `supplier.delivery.link` no longer governs claims.
- **Posting built (USD only, project lead 2026-11-20).** When an administrator or owner approves a settlement taken off the transport bill or off the supplier balance, a credit note movement (source `DELIVERY_LOSS_CLAIM`) is added to the transport company's or supplier's account, once per claim. A transport-bill settlement on a delivery with no transport company is refused. Claims in another currency cannot be taken off an account for now.
- **Not built:** cash paid back is only recorded on the claim (no cash movement), the "fuel loss recovered" report line (gross loss, recovered, net), and the open-claim memo beside the loss. The "Fuel loss" write-off expense is withdrawn because it would double-count the stock loss.

## DEC-054 — A delivery loss is worked out by the system and explained by the person (ACCEPTED, 2026-11-20)

**Status:** ACCEPTED on the explicit instruction of the project lead ("accept DEC-054", 2026-11-20), from their answers in chat on 2026-11-19.

- **The tank is credited with the litres that actually arrived**, never the litres on the delivery note (unchanged).
- **The gap is calculated, not typed.** Note against received, and, when both tank dips are given, what the dips say went into the tank against received. The allowance comes from the existing purchasing policy (shortage and over-receipt tolerances); the dip check reuses the shortage allowance until the project lead sets a separate one.
- **A cause is mandatory above the allowance.** The person receiving picks a cause (fuel may have been taken, weather or temperature, measuring error, spill or leak, depot loaded less, something else) and "something else" needs words. The delivery is still recorded and the fuel is still in the tank: this is an explanation, not a block. Anyone who may record a delivery can accept it; it is flagged for the supervisor or owner.
- **Temperature is evidence only.** The load temperature is stored; it never changes litres and the system does not adjust for expansion.
- **Who pays is the owner's decision.** A shortage can be charged back to the driver, the transport company or the fuel supplier. The system records who was held responsible, whether a claim was raised, settled (with the amount) or written off, and a note. It never decides, and nothing is posted to any ledger. Recording a claim needs `supplier.delivery.link`.
- **Schema (migration 0115).** Three columns on `fuel_deliveries` (cause, note, temperature) written when the delivery is recorded, so the existing "confirmed deliveries are immutable" guard keeps them frozen; and `fuel_delivery_loss_claims`, one mutable row per delivery, because claims are followed up after confirmation. The confirmed-delivery guard is not changed.
- **Ordered, note, received.** The delivery shows the purchase order litres beside the note and the litres received. The order gap is shown, never a reason to explain.
- **Repeat shortages.** The deliveries page lists confirmed short deliveries by supplier, transport company, driver and truck, with litres short and open claims.
- **Not built yet:** a delivery-note photo as evidence (needs the file-storage design reviewed first), an owner switch for "require a cause" (today the owner controls it through the allowance; with none set, any gap needs a cause), a separate dip allowance, and posting a recovered amount to the ledger or the transport bill.

## DEC-052 — Setup items can be changed after they are entered; a supervisor can start a price change

Date: 2026-11-13. **Status:** ACCEPTED, on the explicit instruction of the project lead (answers to
three questions asked in the working session).

- **Changing setup (Settings > Stations).** Fuel tanks (name, size, reorder level, yellow and red limits),
  pumps (number, name), nozzles (number) and shifts (name, start time and end time; an end before the start means the next day) can be changed from the
  guided setup after they were first entered. Who: the people who may add them today — owner and
  administrator (`station.manage`, `inventory.tank.manage`, `shift.template.manage`). Supervisors do not
  change the station layout. Each change needs the fresh identity check and writes an audit event
  (`INVENTORY.TANK_UPDATED`, `SETUP.PUMP_UPDATED`, `SETUP.NOZZLE_UPDATED`; shifts keep their existing audit).
- **Not changeable:** the fuel in a tank or on a nozzle, and a nozzle's meter. Past dips, deliveries and
  sales are recorded against them; a different fuel means a new tank or nozzle. A shift schedule on an
  already-activated station with start times was refused by this rule; **superseded by DEC-067**.
- **Prices.** A supervisor holds `price.change.request` (migration 0090), so they can start a change for
  their own station (an area manager, which holds the supervisor's permissions, can do the same over its stations) and, as before, prepare it and take the meter readings. Approving and activating
  remain with the owner/administrator, and DEC-049 (the requester may not approve unless nobody else
  could) is unchanged. Prices in use link to the existing Change a price screen (DEC-050).
- **Supervisors on the setup screen.** The supervisor card adds, moves or removes people only through the
  existing Staff commands (same permission and fresh identity check). The person in charge of a station
  cannot be moved or removed until someone else is chosen. Removing a person from their only station is
  done by deactivating them in Staff.

## DEC-051 — A delivery needs a purchase order or a reason

Date: 2026-10-26. **Status:** ACCEPTED, on the explicit instruction of the project lead (reason
required "for audit purposes"). A fuel delivery cannot be confirmed unless it is linked to a purchase
order or carries a recorded no-PO reason (emergency purchase, bought for cash, supplier delivered
without an order, order not raised in time, or another reason with a note).

## DEC-050 — A price change takes effect at the first pump-meter reading

Date: 2026-10-26. **Status:** ACCEPTED, on the explicit instruction of the project lead
("go", with the earliest-reading rule stated). A new price starts, and the price it replaces ends, at
the earliest `PRICE_CHANGE` meter reading recorded for that change. All pumps are read for the old
price first, then for the new one; activation is refused if any pump was read after that instant.
Per-pump meter segments keep each pump's litres exact. Finance at TEI Oils has not yet confirmed this.

## DEC-050 — Local development signs in without Clerk (PROPOSED, project lead chose this in chat, 2026-10-29)

Local development uses a disposable local database and never contacts Clerk. A
local-only switch (`DEV_AUTH_BYPASS=1`) lets a developer pick an already-provisioned
identity at `/dev-login`. It is not a second auth provider: the identity is still
resolved through `app.resolve_auth_identity`, and DEC-043 (Clerk alone in every
deployed environment) is unchanged. The switch is off unless `APP_ENV` is local,
`NODE_ENV` is not production, no Vercel/CI variable is set, and the database URLs
are loopback. Unit tests cover every refusal case. Production and preview builds
ignore it.

## DEC-049 — A price's requester may approve it when no one else could

Date: 2026-10-26. **Status:** ACCEPTED, on the explicit instruction of the project lead.
The person who asks for a price change may not approve it, unless nobody else at the station could:
no other active member holds `price.change.approve` there. Attendants do not hold that permission,
so a station with an owner and one attendant counts as a one-person station and the owner may
approve their own price. The moment a second approver exists the block applies again. This is the
same solo-operator rule already used for purchase orders, expenses, revaluations and reconciliations
(`src/platform/security/separation-of-duties.ts`). Step-up is still required.

## DEC-048 — Go-live housekeeping answers (ACCEPTED by the project lead in chat, 2026-10-24)

**Date:** 2026-10-24. **Status:** accepted. Recorded from the project lead's chat answers (24 Oct, 14:23 and later).

- **Byline:** keep "by ShandaHR".
- **Owner sign-off name and date:** not important for v1. The signature line in
  `docs/v1-owner-decisions-proposed.md` stays blank. The one fact to record is that the company is
  Triumph Energy, trading as T.E.I Oils (a customer of the platform, not its owner).
- **Alert emails:** leave for now. They stay switched off at go-live (ADR-020 still proposed).
- **Backup credential location:** a dedicated Cloudflare R2 bucket, separate from the app's file
  bucket. The backup job gets a write-only API key. The restore key is kept offline by the owner of
  the credential, not in Vercel. A stolen app key must not be able to read or delete backups.
- **Staff credit balance:** keep the rule already recorded under "Staff fuel benefit accounts": a
  monthly USD cap per staff member, no carry-over, and the month's cost entered as one expense.
- **Unused secrets:** may be deleted. Each one is listed and confirmed with the project lead before
  it is removed.

**Not decided:** the rates for the estimate.

## DEC-053 — Organisation slug in page addresses; offline queue not widened yet (slug ACCEPTED by the project lead in chat, 2026-11-02; offline note PROPOSED)

- **Slug addresses.** Page addresses can carry `?org=<slug>` (the organisation's existing
  `tenants.slug`) instead of `?tenantId=<id>`. The slug is looked up only among the organisations
  the signed-in person may already select, so it cannot reveal or choose anything outside their list;
  an unknown slug is refused like a bad id. The proxy turns it into the id for the page, so pages
  and APIs still work on the id. Old `?tenantId=` links keep working unchanged. The work-context
  selector now writes the slug form; other links still write the id form until they are moved.
  Stations keep their ids in addresses (no station slug, no migration). The slug is not served
  while `CONSOLIDATED_CONTEXT_READS=1` uses migration 0034's snapshot, which does not carry it.
  (2026-12-10: migration 0135's snapshot carries it; with the variable unset the app uses that
  snapshot only once 0135 is present, so the slug is always served.)
- **Offline queue.** Not widened. Daily-report saves stay the only queued action (DEC-045). An
  expense or cash count needs the person's identity on the device (the queue is kept per person so
  a shared phone cannot replay one person's entry under another's sign-in); those screens do not
  have it yet, and what to do when a replayed entry needs a fresh identity check is not decided.

## DEC-052 — Report exports use the current sign-in; downloads are real documents (ACCEPTED by the project lead in chat, 2026-11-02)

**Date:** 2026-11-02. **Status:** accepted on the project lead's instruction after manual QA. It
refines DEC-047 and does not replace it.

**Decision (project lead, in chat):** a person who is already signed in should not be asked to prove
who they are again just to download a report. Excel and PDF downloads had a separate confirmation
dialog even straight after sign-in.

**What changes:**
- When an export is refused for a missing step-up, the browser first asks the server to accept the
  current sign-in (`POST /api/auth/step-up` with `silent: true`). The server accepts it only when a
  check is still active or the sign-in is inside the existing reuse window
  (`STEP_UP_REUSE_MINUTES`, default 15, maximum 60). Silent mode never starts a challenge.
- If the sign-in is older than that window, the existing confirmation dialog still appears. Nothing
  is weakened for staff deactivation, closing a business day or payment setup, and the audit event
  for each accepted check is unchanged.
- The window itself is not changed here. If a longer window is wanted for exports, raise
  `STEP_UP_REUSE_MINUTES` (a human decision, since it also covers the other privileged actions).
- PDF and Excel downloads are now formatted documents (title and period, aligned columns, repeated
  header row, page numbers; Excel has a frozen header and number formats). Values are written exactly
  as the CSV carries them. The Print button on report pages is removed; Download PDF replaces it.

**Affected:** `src/modules/identity/step-up.ts`, `src/app/api/auth/step-up/route.ts`,
`src/modules/reporting/ui/use-report-actions.ts`, `src/modules/reporting/export-documents.ts`.

## DEC-047 — Run v1 without paid multi-factor sign-in (ACCEPTED by the project lead in chat, 2026-10-24)

**Date:** 2026-10-24. **Status:** accepted, including the export fix below (approved in chat 2026-10-24). The fix is built on its own branch and is not merged.

**Decision (project lead, in chat):** Clerk charges for multi-factor sign-in. Do not pay for it for
now, and do not add a second sign-in provider. Switch MFA off (`REQUIRE_LOGIN_MFA=false`).

**What this changes:** DEC-043 and the earlier security plan assumed MFA for privileged actions. With
the switch off, sign-in is password only. The Owner's password re-check covers closing a business day
and deactivating staff (existing behaviour). Report exports and report-table runs still require a
second factor today, so they would be refused for everyone; the proposed fix is a small tested code
change letting the Owner's password re-check satisfy that check while the switch is off.

**Risk accepted:** a stolen password is enough to sign in. Mitigations: strong unique passwords,
Clerk password-breach check and rate limits, short sessions, the signed audit trail, few Owner and
Administrator accounts. Turning MFA on later needs only `REQUIRE_LOGIN_MFA=true` and a paid Clerk plan.

**Affected:** `docs/runbooks/v1-migration-and-release.md` section 3a, the skipped step-up browser
tests (they stay skipped until MFA or a test phone number exists), `src/modules/identity/step-up.ts`
(only if the export fix is approved).

## DEC-046 — The approved screens are locked (proposed as DEC-045 wording)

Date: 2026-10-23. **Status:** ACCEPTED on the owner's behalf, on the explicit instruction of the
project lead; owner sign-off reported by the project lead on 2026-10-23 (signed copy not yet filed; see `docs/v1-owner-decisions-proposed.md`). The screens
owner-approved on 2026-10-22 are locked. A file listed in `docs/ui-lock/manifest.json` may change
only with the owner's approval, recorded in the same change by regenerating the manifest. New
screens must be written for non-technical users. Guard: `src/platform/ui-lock/ui-lock.test.ts`.

## DEC-045 — Implementation choices made while building the v1 scope (for review)

Date: 2026-10-21. Made by the implementing agent inside DEC-044, without a separate human
answer. **Status:** PROPOSED. Each is small, reversible, and easy to change; confirm or correct.

- **Cash handover rules.** The person receiving cash must be a different person from the one who
  handed it over (nobody accepts their own handover). A count that differs from the expected
  amount needs a written reason and goes to review; only a person who can resolve handovers
  (administrator or owner) settles it, with a note. Accepting or settling moves the *counted*
  amount between the two cash locations. Anyone who can accept a handover may also withdraw one
  that is still open; otherwise only the sender may.
- **Tank charts.** A dipstick chart is versioned and insert-only. A new chart applies to new dips;
  old dips keep the litres they were recorded with. A reading outside the chart is refused, never
  extrapolated. Litres between two chart rows are worked out in a straight line.
- **Landed cost.** Fuel cost plus freight plus other direct costs, divided by the litres that
  actually arrived (not the delivery-note litres). Each tank receives its share of the litres.
- **Supplier credit limit.** A supplier may have a limit. 80% or more used is "near", above it is
  "over". It warns (supplier page and Action Center); it never blocks a purchase.
- **Reminder thresholds.** Stored per organisation, changeable by the owner or an administrator
  (Settings > Reminders). Starting values until the client chooses: invoices due soon 7 days,
  card/mobile payments late after 3 days, daily report late after 1 day, ignore cash shortages
  under 0.01. Supplier ageing buckets are 1-7, 8-14, 15-30 and over 30 days.
- **Stock signal.** A tank dip within its acceptable difference is green ("matches books"), up to
  twice that is yellow, beyond is red; a tank without a dip or a tolerance shows "not checked",
  never green.
- **Offline queue.** Only a daily-report save that fails for lack of connection is queued, per
  person, on the device (7 days). It is replayed with the same idempotency keys; if the record has
  changed meanwhile it is shown as a conflict and never overwrites anything. Cash counts and
  handovers are not queued until the client says they need it.
- **Activity log.** Readable only with the audit permission held at organisation level.
  Secret-looking fields are never displayed.
- **Documents.** Files (photo, PDF, DOCX; 10 MB) attach to a delivery, bank deposit, cash
  handover, daily report or expense at one station; stored privately under a random key; append
  only. Uploading needs the document-upload permission (supervisor, finance, administrator,
  owner); attendants cannot upload.
- **Offline drafts, stage 1.** Unsent entries on the daily operations screen are copied to the
  device (24 hours, tied to the saved record version, cleared after a successful save) and offered
  back, never applied silently. They are per station and shift, not per person, so on a shared
  device the next person could be offered them.
  Update 2026-11-03: other screens now use a page-level keeper that is also per signed-in person (see CURRENT_STATUS).

## DEC-044 — Deliver the client's full v1 on the Clerk-only integration branch

Date: 2026-10-21. Explicit human instruction. **Status:** ACCEPTED.

- **Scope.** The finish line is the client's full v1 list, not Phase 0 alone. This
  promotes the items listed in PRODUCT_SPEC §16.2 (cash custody and banking
  workflow, approved-fuel accounting, alerts, offline drafts, editable settings,
  richer exports and reports) into scope. **Deferred:** the ShandaHR link.
- **Branch.** All work lands on `codex/clerk-only-auth-20261017` (Clerk is the
  only authentication provider, DEC-043). Other branches are mined for finished
  work only. Nothing merges to `main` or deploys without a separate instruction.
- **Offline drafts.** In scope, staged: (1) local autosave and restore of unsent
  form input; (2) queued entry and sync with conflict handling, scoped after
  stage 1 is proven.
- **Alerts.** Email only for now (Resend). In-app feed and dashboard tiles are
  also in scope; SMS/WhatsApp/push are not.
- **Supervisor.** The person responsible for a station. A station has a
  responsible-supervisor assignment used for sign-off and cash handover. This
  extends, and does not replace, the approver meaning in PRODUCT_SPEC §8.1.
- **Account sale reference.** The customer. An account sale must carry a
  customer account and is checked against that account's limit at entry.
- **Approved fuel.** Accounted exactly like fuel sold: litres leave stock, cost
  of fuel sold is recognised, a named beneficiary is recorded, and it is
  included in expected-versus-accounted totals and in profit reporting as a
  benefit cost.
- **Cash handover.** No minimum amounts. The attendant surrenders cash to the
  supervisor; an administrator or owner collects it from the supervisor. Every
  hand-off records who held the cash, and the held, in-transit and banked states
  are visible. A bank deposit still requires a bank/deposit reference
  (PRODUCT_SPEC §8.4).
- **Setup screens.** Designed for non-technical users: guided, plain language,
  one task per screen, no identifiers shown, phone-friendly.

Still open: default tank-variance tolerances and reminder windows (the client
brief suggests 7, 14 and 30 days). Until decided they are configurable settings
with no hard-coded production default beyond the brief.

## Activation security clarification — 2026-10-18

Explicit human instruction: after five incorrect activation codes the code is
permanently invalid, not temporarily locked. A manager must generate a new code.
The database persists failure counts, serializes concurrent attempts and burns
the old hash. Replacement resets the budget; time alone does not. Keep one-time
acceptance, 72-hour expiry and independent client throttling.

## DEC-043 — Use Clerk alone; simplify the development authentication cutover

Date: 2026-10-18. Explicit human instruction supersedes historical provider choices.
Clerk owns credentials, recovery, MFA and authentication sessions. Shanda Fuel
owns internal UUIDs, tenant memberships, scoped permissions and audit. Remove
provider switching and Better Auth runtime/dependencies. The target development
authentication data is disposable: drop obsolete credential/session tables and
legacy mappings rather than archive them. Preserve business foreign keys and do
not reset financial/operational data. Remove the hard-coded production Owner CLI;
provide a configurable development seed with preview and explicit apply. Review
the exact migration and test evidence before applying to the confirmed Neon dev
database. This is not production migration or deployment authorization.

This file records meaningful product, architecture, security, and delivery decisions that have already been made. It exists so future agents do not casually reverse established choices without understanding the context.

Status values:

- **ACCEPTED** — current decision.
- **SUPERSEDED** — retained for history; replaced by a later decision.
- **TEMPORARY EXCEPTION** — explicitly accepted short-term constraint, not a permanent architecture choice.
- **PENDING REVIEW** — direction is known but not yet approved as final.

---

## DEC-001 — Use a tenant → legal entity → station organisational model

**Status:** ACCEPTED

**Context:** The product must support a fuel-station business with organisation-level separation and station-specific operations.

**Chosen approach:** Model authorised operational scope around tenant/organisation, legal entity, and station.

**Rationale:** This matches the business hierarchy used by Daily Operations, Customers, and access-control flows and provides a clear basis for tenant/station isolation.

**Alternatives discussed:** No confirmed competing hierarchy was selected.

**Consequences:** APIs, RLS, scope selection, tests, and UI context must preserve these boundaries. Scope IDs must not be guessed.

---

## DEC-002 — Treat PostgreSQL RLS as part of the security boundary

**Status:** ACCEPTED

**Context:** UI filtering alone is insufficient for multi-tenant data protection.

**Chosen approach:** Use PostgreSQL Row-Level Security, including Force RLS where required, alongside application authorisation.

**Rationale:** Tenant isolation remains enforced even when identifiers are manipulated outside normal UI flows.

**Consequences:** RLS/policy changes are security-sensitive. Integration tests must verify positive and cross-tenant negative cases.

---

## DEC-003 — Host the web application on Vercel and production PostgreSQL on Neon

**Status:** ACCEPTED

**Context:** The project established a production deployment platform and database provider.

**Chosen approach:** Vercel for the web application, Neon PostgreSQL for the production database, and Cloudflare R2 for private/recovery object storage.

**Rationale:** This is the deployed architecture already in use and hardened by current release work.

**Consequences:** Provider-specific PostgreSQL role behavior and hosting-plan limits must be treated as real operational constraints.

---

## DEC-004 — Production migrations are explicit release operations

**Status:** ACCEPTED

**Context:** A web deployment does not guarantee that a database migration has run safely or under the correct owner.

**Chosen approach:** Run/verify production migrations as a separate controlled operation rather than assuming automatic execution during Vercel deploy.

**Rationale:** Security-critical migrations require exact ownership, hash, and state evidence.

**Consequences:** Release procedures must separately verify deployment SHA and migration state. Already-applied migrations must not be casually re-run.

---

## DEC-005 — First-user production provisioning uses a dedicated one-time bootstrap path

**Status:** ACCEPTED

**Context:** Production initially has no normal application user, but bootstrap must not require broad permanent privileges.

**Chosen approach:** Migration 0021 provides a dedicated `first_user_provisioner`, security-definer functions, a one-time sentinel, fixed permission behavior, legitimate scope discovery, dry-run, and real provision operation.

**Rationale:** It separates bootstrap authority from normal runtime authority and makes the release evidence explicit.

**Consequences:** The real provision step must remain outside the dry-run scripts and requires explicit human approval.

---

## DEC-006 — First-user dry run is read-only and must prove zero writes

**Status:** ACCEPTED

**Context:** A production dry run should verify scope and permissions without consuming the one-time bootstrap or creating a user.

**Chosen approach:** Run dry-run inside read-only semantics, assert the exact 12 reviewed read-only permissions, verify zero writes, and verify the bootstrap sentinel remains unchanged.

**Rationale:** It makes approval evidence meaningful and prevents accidental provisioning while validating the path.

**Consequences:** Any dry-run code that can provision, mutate the sentinel, or weaken the fixed permission assertion is a release blocker.

---

## DEC-007 — No application role assignment during first-user bootstrap dry run

**Status:** ACCEPTED

**Context:** Bootstrap access needs the smallest possible permission surface.

**Chosen approach:** The reviewed bootstrap expects exactly 12 read-only permission grants and zero application role assignments.

**Rationale:** Least privilege and easier evidence review.

**Consequences:** Future role assignment behavior must not be smuggled into the bootstrap without an explicit product/security decision.

---

## DEC-008 — Accept only the exact Neon/PostgreSQL 18 provider membership shape

**Status:** ACCEPTED

**Context:** PostgreSQL 18/Neon provider behavior produced an unavoidable membership relationship between `first_user_provisioner` and `migration_owner`. Attempts to self-revoke or avoid it were unsafe or operationally unavailable.

**Chosen approach:** Fail closed unless the exact reviewed provider membership/options are present. Do not attempt to remove the provider-managed relationship in production.

**Rationale:** The exact relationship was reproduced locally and preflighted; workarounds would require unsupported/provider-admin behavior or new risk.

**Alternatives discussed:** Self-revoke, provider-admin revoke, delegated helper repair, role recreation, elevated-provider shortcuts.

**Consequences:** Drift from the reviewed membership shape is a hard stop. The relationship itself is not treated as an error.

---

## DEC-009 — Use an ephemeral provisioner password rather than a persistent credential

**Status:** ACCEPTED

**Context:** The SQL-created provisioner role is LOGIN-capable but has no usable password by default, and Neon did not provide a managed credential for it.

**Chosen approach:** `migration_owner` temporarily assigns a generated password, the operator connects directly as `first_user_provisioner`, then cleanup restores `PASSWORD NULL`.

**Rationale:** It enables the required direct session without creating a persistent bootstrap credential.

**Consequences:** Cleanup is mandatory on normal completion and every abnormal exit. Post-cleanup authentication failure must be verified.

---

## DEC-010 — Keep production secrets out of argv, files, chat, and logs

**Status:** ACCEPTED

**Context:** Database URLs/passwords are sensitive and process argument lists or persistent files can expose them.

**Chosen approach:** Human operator loads secrets through hidden terminal input; scripts use process-local environment variables; no `.env`, pgpass/service file, secret echo, or credential literal is created.

**Rationale:** Minimizes secret exposure while still allowing controlled human-run production operations.

**Consequences:** Convenience mechanisms that put credentials in command arguments or generated files are not acceptable substitutes.

---

## DEC-011 — Parse production database URIs into process-local libpq variables for psql 16

**Status:** ACCEPTED

**Context:** Homebrew `psql` 16 did not interpret a URI placed in `PGDATABASE`; it fell back to the local socket.

**Chosen approach:** Parse the URL with a standard URL parser and populate approved process-local libpq environment variables, with strict fail-closed query validation.

**Rationale:** Preserves secret-handling constraints while making the procedure compatible with the actual operator client.

**Consequences:** Duplicate/unsupported query parameters, conflicting `ssl`/`sslmode`, and malformed ports must fail closed. URL/password must remain out of argv/files/logs.

---

## DEC-012 — Split security evidence across principals instead of broadening diagnostics access

**Status:** ACCEPTED

**Context:** `diagnostics_readonly` intentionally cannot read auth secrets or bootstrap sentinel internals.

**Chosen approach:** Use `migration_owner` for catalog/ownership/ACL/sentinel evidence, `first_user_provisioner` for legitimate scope/identity/permission/dry-run behavior, normal runtime principals for negative checks, and diagnostics only as supplemental evidence.

**Rationale:** Evidence collection should not weaken protection of password hashes, sessions, verification data, or bootstrap internals.

**Consequences:** Do not grant diagnostics new auth/sentinel privileges simply to make an audit script easier.

---

## DEC-013 — Do not use cloud_admin, neon_superuser, role recreation, or persistent API credentials as bootstrap shortcuts

**Status:** ACCEPTED

**Context:** Several recovery/bypass ideas would require provider-managed or broad privileges.

**Chosen approach:** Use the reviewed customer-controlled role path only.

**Rationale:** Keeps bootstrap within least-privilege customer-managed boundaries and avoids dependence on non-connectable/provider-managed roles.

**Consequences:** If preflight fails, stop and fix/review the designed path rather than escalating around it.

---

## DEC-040 — Keep ephemeral provisioner password assignment at the existing deployment-admin boundary

**Status:** PROPOSED — HUMAN AUTHORITY REVIEW REQUIRED

**Context:** The accepted DEC-009 procedure assigns a temporary password to
`first_user_provisioner` through `migration_owner`. The repository bootstrap
and migration contract intentionally keep `migration_owner` as
`NOCREATEROLE`; PostgreSQL 18.6 therefore rejects that `ALTER ROLE` operation
even when the reviewed `ADMIN` membership relationship exists. This is a
credential-assignment authority defect, not permission to weaken the role
contract.

**Recommended approach:** Keep `migration_owner` `NOCREATEROLE` and use the
already documented Neon/provider-owner or deployment-admin boundary from the
deployment runbook for the single human-controlled temporary password
assignment and the matching `PASSWORD NULL` cleanup. Keep all Stage 1
catalog/security checks and all first-user operations on their existing
reviewed principals. The privileged connection is not stored, passed in
argv, committed, or made a durable application/runtime credential.

**Why this is the least-risk available option:** It reuses the existing
bootstrap authority that is already documented for role credential and
ownership operations, changes no production role attributes, adds no
`SECURITY DEFINER` surface, and leaves the temporary credential reversible by
clearing it immediately after the human-controlled operation. The external
Stage 1 helper must be separately reviewed before it can invoke this boundary;
the current helper still attempts the assignment as `migration_owner` and is
not ready for another production run.

**Rejected alternatives:** Granting `CREATEROLE` to `migration_owner` would
weaken its locked least-privilege contract. A provider-managed
`cloud_admin`/`neon_superuser` database session, persistent elevated
credential, or a new SECURITY DEFINER function would create a broader or
durable privileged surface and conflict with DEC-008, DEC-013, and the
security-definer restrictions. A second ad-hoc parser or secret path is
forbidden by DEC-010 and DEC-011.

**Consequence:** M0-T03 remains blocked until the human approves this
authority boundary and the actual Stage 1 operator helper is changed or
replaced by a separately reviewed procedure that uses it without exposing
credentials. No production rerun is authorized by this proposal.

---

## DEC-014 — Owner handoff uses one production URL, not preview links

**Status:** ACCEPTED

**Context:** The owner needs a stable real product location rather than deployment-specific previews.

**Chosen approach:** Handoff uses only one production URL: `https://shandafuel.com` (DEC-075, 2027-01-01; previously `https://fuel.shandahr.com`).

**Rationale:** Avoids confusion over which build is authoritative.

**Consequences:** Preview URLs may be used internally but are not owner handoff links.

---

## DEC-015 — Do not use synthetic production figures

**Status:** ACCEPTED

**Context:** Placeholder dashboard/management numbers can be mistaken for real operational data.

**Chosen approach:** Show real values when supported; otherwise show truthful empty/unavailable/context-required states.

**Rationale:** Owner trust is more important than visual completeness.

**Consequences:** Agents must not fabricate metrics to make a screen look finished.

---

## DEC-016 — Use the shared shell as the canonical page heading/navigation composition

**Status:** ACCEPTED

**Context:** Duplicate local page titles and inconsistent navigation reduced UI clarity.

**Chosen approach:** Shared-shell headings/metadata own the page-level title; feature pages avoid duplicate body headings where the shell already provides one.

**Rationale:** Consistent responsive composition and reduced duplication.

**Consequences:** UI work should follow existing shell patterns rather than invent page-specific navigation/header structures.

---

## DEC-017 — Keep navigation groups closed by default and hidden children inert

**Status:** ACCEPTED

**Context:** Automatically expanded groups and interactive hidden items created clutter and inconsistent behavior.

**Chosen approach:** Dashboard/navigation groups are closed by default; only the relevant operation group opens when appropriate; hidden children are not interactive.

**Rationale:** Clearer hierarchy and predictable responsive navigation.

**Consequences:** Regression tests should preserve these shell behaviors.

---

## DEC-018 — Customers Phase 0 is tenant-authorised and read-oriented

**Status:** ACCEPTED

**Context:** The owner needs customer visibility in Phase 0, but a full customer lifecycle would expand scope materially.

**Chosen approach:** Provide navigation/search, list/detail, balances/status/types, prepaid litres, reservations, and recent ledger/activity using tenant-authorised reads. Do not add new write semantics, migrations, RLS, or auth behavior for Phase 0.

**Rationale:** Delivers owner-visible value without destabilizing the data/security model.

**Consequences:** Full customer lifecycle policies and write workflows remain Phase 1/later work.

---

## DEC-019 — Preserve four-decimal money serialization for NUMERIC(20,4) customer balances

**Status:** ACCEPTED

**Context:** A Customers summary integration test exposed `125.375` versus the established four-decimal monetary contract.

**Chosen approach:** Quantize derived money balances using the existing money policy and return values such as `125.3750`.

**Rationale:** Existing schema/test fixtures define four-decimal monetary precision; dropping scale changes the API contract.

**Consequences:** Tests and APIs should preserve exact decimal strings and avoid lossy number conversion.

---

## DEC-020 — Daily Operations Phase 0 is composition/alignment, not a new accounting engine

**Status:** ACCEPTED

**Context:** The owner workflow includes many paper/Excel concepts, but the release must not invent unreviewed accounting/ledger behavior.

**Chosen approach:** Align existing supported data and UI composition to the owner workflow, validate terminology/order/summary/mobile behavior, and defer unsupported adjacent-domain workflows.

**Rationale:** Keeps Phase 0 safe and owner-reviewable while avoiding schema/business-rule expansion.

**Consequences:** Genuine correctness issues can be fixed, but new approval/accounting semantics need explicit scope/decisions.

---

## DEC-021 — Station operational time must come from station timezone metadata

**Status:** ACCEPTED

**Context:** Daily Operations shift times were using browser-local formatting.

**Chosen approach:** Format station operational times using the authoritative station timezone already present in station data. If missing/invalid, show a truthful unavailable value.

**Rationale:** Browser timezone can differ from station timezone and would make operational records misleading.

**Alternatives discussed:** Browser-local fallback or guessed/hard-coded timezone; rejected.

**Consequences:** Adjacent station-time displays should use the same canonical timezone source.

---

## DEC-022 — Distinguish test-harness failures from product defects before changing code

**Status:** ACCEPTED

**Context:** A3 meter-exception tests initially returned HTTP 500 because migrations were applied under the wrong local owner. Candidate and exact main both passed when the expected PostgreSQL 18/UTC/role setup was restored.

**Chosen approach:** Reproduce failures against exact main under equivalent environment prerequisites before classifying them as candidate regressions.

**Rationale:** Security-definer and ownership-sensitive tests can fail for harness reasons.

**Consequences:** Agents should not patch product code to compensate for an incorrectly configured integration environment.

---

## DEC-023 — Use isolated worktrees/branches for parallel agents

**Status:** ACCEPTED

**Context:** Multiple implementation/review streams run concurrently, and the primary repository may contain unrelated work.

**Chosen approach:** Feature agents use isolated worktrees/branches, avoid direct changes to `main`, and avoid stashing/resetting/deleting unrelated work.

**Rationale:** Prevents agents from overwriting one another and makes review/integration attributable.

**Consequences:** Integration must be revalidated after combining parallel changes.

---

## DEC-024 — Separate implementation and review responsibilities

**Status:** ACCEPTED

**Context:** Security/release work benefits from independent verification.

**Chosen approach:** Implementation agents produce scoped changes; independent review agents inspect actual files/diffs and do not merely trust implementation reports.

**Rationale:** Catches composition, shell, security, and source-fidelity issues that implementation self-checks missed.

**Consequences:** A green implementer report is not equivalent to an approved release gate when independent review is required.

---

## DEC-025 — Treat observability plan limits as a launch exception, not a pass

**Status:** TEMPORARY EXCEPTION

**Context:** Local observability definitions/panels/tests are green, but desired native production semantics are limited by the current Vercel plan. A paid alternative was declined.

**Chosen approach:** Launch under a documented exception while retaining the technical status as blocked/exception.

**Rationale:** Avoids falsely reporting unavailable production semantics as complete.

**Consequences:** Future status reporting must preserve the exception until the limitation is resolved or requirements change.

---

## DEC-026 — Treat the rate-limit staging E2E gap as an evidence exception

**Status:** TEMPORARY EXCEPTION

**Context:** Rate-limit implementation passes, but an upstream provider intercepts the request before the application’s target threshold behavior can be observed in staging.

**Chosen approach:** Preserve the implementation result and explicitly record the staging evidence limitation.

**Rationale:** The missing observation is provider/environment behavior, not proof that the implementation failed or passed end-to-end.

**Consequences:** Do not relabel this as a full E2E PASS.

---

## DEC-027 — Keep the dev-only transitive dependency advisory under a narrow time-bounded exception

**Status:** TEMPORARY EXCEPTION

**Context:** A reported advisory affects a dev-only transitive `braces` version with no available fixed upstream release at the documented snapshot.

**Chosen approach:** Use a narrow CI exception with a review date while keeping production-only high/critical audit clean.

**Rationale:** Avoids blocking release indefinitely on an unfixable dev-only transitive while preserving review pressure.

**Consequences:** The exception must not be generalized to unrelated advisories and should be re-evaluated when an upstream fix becomes available.

---

## DEC-028 — Do not create a production role solely to satisfy an audit spot check

**Status:** ACCEPTED

**Context:** Production role discovery found zero existing roles matching the proposed unrelated-role negative-probe criteria.

**Chosen approach:** Do not invent/create a production principal merely for testing. Preserve or strengthen the security evidence instead.

**Rationale:** Production access control should reflect application/runtime needs, not the convenience of one diagnostic assertion.

**Consequences:** The former single-role probe must be replaced by stronger
exhaustive evidence before the production flow relies on the revised check.

---

## DEC-029 — Replace unrelated-role spot-check ACL evidence with exhaustive grantee evidence

**Status:** ACCEPTED

**Context:** A review proved that the former function ACL checks covered
PUBLIC, app_runtime, first_user_provisioner, and one supplied unrelated role
but did not exhaustively reject every possible unexpected grantee.

**Chosen approach:** Use exhaustive `pg_proc` ACL inspection to reject any
explicit unexpected `EXECUTE` grantee and remove the arbitrary unrelated-role
prerequisite.

**Rationale:** This is strictly stronger than checking one unrelated role and
avoids creating a meaningless production role.

**Consequences:** The exhaustive validation and independent Access Review are
GREEN. The separate Stage 1 blocker is now diagnosed: its historical policy
assertion compared normalized `pg_policies.cmd` with raw `pg_policy.polcmd`.
The repository-local diagnostic is corrected; the external helper still
requires owner-applied correction and human retry.

---

## DEC-030 — Final owner handoff is blocked by any unresolved P0/P1 finding

**Status:** ACCEPTED

**Context:** Phase 0 aims for an owner-ready first version, not merely a deployable build.

**Chosen approach:** Final owner review occurs after access, integration, deployment, and production verification; any confirmed P0/P1 is remediated before handoff.

**Rationale:** Owner handoff should represent a trustworthy, usable product state.

**Consequences:** Phase 1 work remains deferred, but P0/P1 correctness/usability issues found in final QA are not deferred merely to hit a date.

---

## DEC-031 — Use the authenticated Neon production endpoint as the Stage 1 target invariant

**Status:** ACCEPTED

**Context:** The Stage 1 RLS/policy diagnostic could not previously prove that
the connection was the approved production database. Connection-supplied
`PGHOST`, `PGDATABASE`, `PGPORT`, `APP_ENV`, migration fingerprints, role
membership, and server version were not independent production identity
evidence. The human authenticated to the Neon control plane and established
the approved production project, branch, endpoint, and region metadata.

**Chosen approach:** Before `psql` executes, the diagnostic compares the
decoded process-local `PGHOST` from the existing DEC-011 bootstrap against the
exact approved endpoint host:
`ep-polished-haze-b29kd207.c-6.eu-central-1.aws.neon.tech`.

Approved non-secret provider provenance:

- project: `shanda-fuel-production` (`plain-paper-48449309`)
- branch: `main` (`br-morning-dust-b270y3ry`)
- endpoint: `ep-polished-haze-b29kd207`
- region: `aws-eu-central-1`

**Rationale:** The exact endpoint host is the smallest independent invariant
that fits the reviewed process-local DEC-011 libpq bootstrap without adding a
second credential path, URI in argv, service indirection, or secret storage.

**Consequences:** A missing or different `PGHOST` is a pre-connect nonzero
failure and cannot reach catalog diagnostics. Endpoint replacement, project or
branch migration, or provider-region change requires a new reviewed canonical
decision before any future production diagnostic. These identifiers are
non-secret metadata; no API token, password, or connection string is recorded.

---

## DEC-032 — Fix Daily Operations accountability and close workflow semantics

**Status:** ACCEPTED

**Context:** “Supervisor” had been ambiguous between assigned shift personnel,
the person submitting records, and the person approving a close.

**Chosen approach:** The fixed workflow is Open Shift, Record Activity,
Reconcile, Supervisor Review, and Close Shift. The operator/cashier records
activity and submits the initial reconciliation. The Supervisor reviews,
investigates or resolves ordinary discrepancies where authorised, and approves
the shift/day close. Manager/admin users handle authorised exceptions and
overrides. Submitter/operator and approving Supervisor are distinct actors.

**Rationale:** Close accountability and audit evidence require the person who
entered or submitted operational data to remain distinguishable from the
person who approved the close.

**Consequences:** “Supervisor” has this fixed meaning and is not a generic
configurable role label. A future organisation/station policy may control
whether Supervisor approval is required before close, without changing the
meaning of the actor or weakening approval evidence.

---

## DEC-033 — Require customer identity before finalizing account sales

**Status:** ACCEPTED

**Context:** Account-sale customer identity and external references were not
previously fixed.

**Chosen approach:** A customer/account must be selected before an account sale
is finalized. An external/customer reference is optional by default and must be
captured before finalization when policy requires it. The customer/account
relationship is never optional.

**Rationale:** Account sales must remain attributable to an account while
allowing organisations to introduce reference requirements without rewriting
finalized records.

**Consequences:** Reference-required policy is configurable at bounded
organisation, station, customer, or account scope as supported by the domain.
Detailed accounting, credit-control, and tax treatment remain separate
decisions.

---

## DEC-034 — Preserve auditable approved-fuel authorization attribution

**Status:** ACCEPTED

**Context:** Approved-fuel transactions need a clear, reviewable reason and
authorization trail without freezing business category wording prematurely.

**Chosen approach:** Capture recipient, authorizer, reason/category, and
authorization/reference where applicable. Support bounded categories such as
staff benefit, customer authorization, company/internal use, and other
authorized use. Category labels may be administrator-configurable.

**Rationale:** Configurable categories support future business terminology, but
recipient and authorizer attribution are core audit facts and must not disappear.

**Consequences:** Authorization evidence is mandatory where the workflow
requires it. Detailed benefit, accounting, and tax policy remains unresolved
until separately specified.

---

## DEC-035 — Require core cash custody and bank-deposit evidence

**Status:** ACCEPTED

**Context:** Cash handover and bank deposit workflows lacked a fixed minimum
audit record.

**Chosen approach:** Record amount, handing-over/depositing person,
receiving/verifying person where applicable, date/time, and reference. A bank
deposit requires a bank/deposit reference. Supporting proof or attachment is
optional by default.

**Rationale:** These facts provide the minimum useful custody trail without
making optional evidence a prerequisite for every handover.

**Consequences:** An administrator may later require supporting proof or add
bounded reference fields, but core amount, actor attribution, timestamp, and
bank reference controls cannot be disabled where required by the workflow.

---

## DEC-036 — Sequence Phase 1 customer-account capability by owner priority

**Status:** ACCEPTED

**Context:** Phase 1 customer-account capability needed an explicit delivery
order.

**Chosen approach:** Prioritize credit and enforceable limits, prepaid monetary
value, statements, vehicles/drivers, prepaid litres, and benefits, in that
order.

**Rationale:** The sequence establishes the core monetary account model before
dependent quantity, relationship, and benefit features.

**Consequences:** This is implementation sequencing, not a complete accounting,
ledger, tax, credit-control, or authorization policy. Those details must still
be specified before write behavior is implemented.

---

## DEC-037 — Use fixed semantics with bounded configurable policy

**Status:** ACCEPTED

**Context:** The owner approved limited configurability while rejecting a
generic arbitrary workflow engine.

**Chosen approach:** Keep workflow semantics, tenant isolation, security,
audit integrity, accounting integrity, reconciliation evidence, and actor
attribution fixed. Allow only explicit bounded settings such as approval
requiredness, account-reference requiredness, approved-fuel categories, deposit
proof requiredness, variance thresholds, and optional close-summary sections.

**Rationale:** Small explicit settings preserve control integrity while allowing
station and organisation policy differences.

**Consequences:** Configuration must never weaken authorization, RLS, audit,
accounting, reconciliation, or core actor attribution. Do not add a generic
rules/workflow engine merely for configurability.

---

## DEC-038 — Make the close summary exception-first and approval-aware

**Status:** ACCEPTED

**Context:** The close summary should help an operator determine whether a
shift is clean rather than become an unprioritized reporting dashboard.

**Chosen approach:** Surface total sales, payment-method sales, account/credit
sales, expected and actual cash, cash variance, expenses, fuel/stock variance,
unresolved exceptions, and Supervisor approval/sign-off state where applicable.

**Rationale:** The summary should make balance, variance, unresolved work, and
approval state immediately understandable.

**Consequences:** Required reconciliation and audit sections cannot be hidden
by configuration. Optional sections and variance thresholds may be bounded
policy settings.

---

## DEC-039 — Make the default home dashboard operational-control and exception-first

**Status:** ACCEPTED

**Context:** The home dashboard needed a fixed purpose and audience without
turning it into a broad accounting/reporting surface or inventing unsupported
financial calculations.

**Chosen approach:** The default owner/supervisor home dashboard answers “How is
the operation performing today, and what needs my attention?” Its primary
headline metrics/status areas are today’s total sales, expected cash, actual
cash, cash variance, fuel/stock variance, account/credit sales, unresolved
exceptions, and shift approval/close status. The primary audience is the
owner, manager, and Supervisor subject to existing permissions.

The dashboard uses the user’s authorized/current operational scope under the
existing tenant, legal-entity, station, and navigation conventions. It must
not introduce a new authorization model or expose cross-tenant or unauthorized
data. Existing A10 reporting metrics and contracts are reused where they
support the bounded first slice. Missing source facts remain truthful
unavailable states until a reviewed read-model contract exists; no new tax,
GL, profitability, or other accounting calculation is created solely for the
dashboard.

**Rationale:** The owner needs operational control and visible exceptions first,
while the existing reporting model already provides supported read-only facts
for sales, cash evidence/variance, account-credit evidence, and inventory
variance. Approval/close and unresolved-exception presentation must remain
grounded in authoritative source state rather than inferred from presentation
data.

**Consequences:** M4-T02 may proceed with a bounded first read-only slice using
existing supported reporting contracts. A future administrator may configure
optional dashboard sections, display ordering, relevant station-specific cards,
and variance thresholds, but required security, reconciliation, exception, and
authorization behavior cannot be disabled. A generic workflow/rules engine is
not introduced for dashboard configuration.

## DEC-041 — Lock the Phase 1 customer lifecycle semantics

**Status:** ACCEPTED

**Context:** Phase 1 customer lifecycle work needed explicit product
semantics before bounded implementation could proceed. The owner resolved the
customer policy questions without selecting new accounting, tax, or FX rules.

**Chosen approach:**

- Credit is disabled unless a positive credit limit is explicitly configured;
  the limit is a hard cap by default and over-limit transactions are blocked.
  Any future manager/admin over-limit override must be explicit, authorized,
  and audited. Operators and Supervisors cannot silently change credit policy
  or limits.
- Money-value prepaid is the first prepaid model. Prepaid litres are a later,
  separate balance model, with no automatic conversion between them.
- Statements default to monthly calendar periods in the applicable
  tenant/station timezone. They are reporting artifacts and do not create
  postings, payments, or balance mutations.
- Customer transactions use the normal applicable station selling price.
  Customer-specific pricing is a later bounded contract; no margin, tax,
  discount, profitability, or new accounting calculation is invented here.
- Vehicle/driver restrictions are optional and disabled by default. When
  configured, eligibility is required before finalization; exceptions require
  manager/admin authorization and audit.
- Benefits are disabled by default, are the lowest lifecycle priority, and do
  not block the other customer capabilities. Any later benefit must have
  explicit eligibility/caps and cannot be redeemed as cash.
- Customer records may hold invoicing/contact/reference metadata, while
  existing approved tax behavior remains authoritative. Unresolved tax/
  accounting behavior stays a separate gate.
- Phase 1 uses one operational currency per tenant. Currency identifiers are
  persisted where durable monetary records require them; FX, exchange-rate
  management, and mixed-currency balances are out of scope.
- Customer lifecycle states are `ACTIVE`, `SUSPENDED`, and `CLOSED`.
  Customers with operational history are never hard-deleted. Suspended and
  closed customers remain readable but cannot initiate new account
  transactions.
- Owner/Admin manage customer configuration, credit limits, prepaid
  configuration, and lifecycle transitions subject to audit. Supervisors may
  review/use accounts but cannot alter credit/prepaid policy without a later
  explicit permission. Operators may select/use eligible customers in
  authorized operational workflows but cannot modify financial/account
  configuration. Every security-sensitive mutation has actor attribution and
  auditability.

**Rationale:** These rules establish fixed safety and lifecycle meaning while
leaving accounting/ledger details, tax treatment, FX, and later bounded
pricing/benefit contracts to their own reviewed scopes.

**Consequences:** M5-T01 is accepted for these bounded sub-contracts. The
existing A8 exact-decimal ledger and reservation boundary is reused. M5-T02
may proceed with positive credit-limit enforcement and active-customer/account
guards. Role-permission migration alignment, lifecycle transition commands,
monthly statement read-model details, and the explicitly deferred pricing,
vehicle/driver, benefits, tax, and FX contracts remain separately scoped.

## DEC-042 — Keep the non-runtime esbuild advisory under a narrow pre-production exception

**Status:** TEMPORARY EXCEPTION

**Context:** `pnpm audit --prod` reports the moderate `GHSA-67mh-4wv8-2f99`
advisory for `esbuild@0.18.20` through the transitive path
`.>better-auth>drizzle-kit>@esbuild-kit/esm-loader>@esbuild-kit/core-utils>esbuild`.
The package is present through Better Auth's optional Drizzle Kit peer
resolution, but the vulnerable component is deprecated build/development
tooling and is not imported by the deployed application runtime. The existing
CI dependency gate blocks unexcepted high and critical advisories; it does not
block this moderate, non-runtime finding.

**Chosen approach:** Accept this advisory for the pre-production release
candidate only, with review by 2026-11-10. Do not add a broad audit suppression
or force an override across the deprecated loader chain. Reassess when the
upstream chain provides a safe `esbuild >=0.25.0` path.

**Rationale:** A patched esbuild release exists, but forcing it beneath the
deprecated `@esbuild-kit/core-utils` chain is a larger compatibility change
than this release requires. The advisory concerns an esbuild development
server capability, and the affected package is not reachable from the
deployed application runtime.

**Consequences:** The production-only high/critical audit remains clean and
the existing scoped high-advisory exception remains unchanged. This exception
must not be generalized to runtime dependencies or unrelated advisories, and
must be revisited before production promotion if the dependency path changes.


## 2026-10-18 — Separate cross-station viewing from station actions

At Jordan's request, an explicit All stations selection survives management navigation and remains reachable after selecting an individual station. Management overview routes may show authorized stations side by side. Individual station records and commands keep their existing station authorization and assurance requirements. Switching from a station record to All returns to that area's overview and drops record-specific URL filters. Opening a record supplies its station in the URL without changing the persisted viewing preference.

Cross-station presentation reuses existing server read services and streaming. Financial values retain exact decimal strings and currency; no new cross-currency totals or averaging rules are introduced. Supplier balances are presented once per legal entity. Route support is explicitly allowed, rather than changing the default policy for unknown routes.


### Unified expense integration — 2026-10-19

Jordan approved using incoming PR #146 expenses as the base and adding operational fact versions and shift links. Keep finance lifecycle and postings. No second editable shift-expense authority. Applied migration streams require explicit conversion, not checksum rewriting or blind renumbering. Existing posted corrections retain reversals.

## Staff fuel benefit accounts (S13, TEI Oils brief) — 2026-10-23

Status: ACCEPTED. The project lead reported on 2026-10-23 that the owner has signed off the v1 answers (docs/v1-owner-decisions-proposed.md, item 8). The signed copy is not in the repository; attach it or record the signer's name and date there.

Proposed default: a staff fuel benefit is a normal credit account (same ledger, statement and ageing) marked as a staff member's benefit in `app.customer_staff_benefit_terms` (migration 0070). The limit is monthly and in USD, set when the account is opened. The calendar month follows the station business date (station timezone). Payments do not give the month's allowance back; a reversed charge does. The limit is the account's credit limit, so it changes only through the existing credit-limit override approval (owner or administrator, not self-approved). Requests that would take the staff member past the month's limit are refused at fuel approval.

Not built, and not decided: a litre-based limit; posting the cost to expenses rather than sales (item 8 says "the cost goes to expenses"); any payroll deduction. Customer overdue alerts use a working default of 30 days since the oldest unpaid charge (`customerOverdueDays`); the owner's sign-off did not name a different figure as far as the project lead reported; customers have no per-customer credit period.

## Business structure, bank balance and audit fixes — 2026-10-25

Status: ACCEPTED by the project lead on 2026-10-25 (starting values and the points below, on the developer's recommendation). Made in response to the external platform audit of 2026-10-25 (audited on the live site, not on this branch). The project lead asked for everything fixable to be fixed and approved changes to the locked screens for customers, suppliers, expenses, settings, financial position, payouts, activity log, the reports menu and the daily-close button. The client owner has not yet seen these; every starting value can be changed in Settings.

- **Companies and stations can be added and edited by an owner or administrator** (Settings > Companies / Stations). DEC-044 did not cover this. A new station starts in setup (ONBOARDING) and is switched on through the existing station activation. The station code never changes; name and time zone can. Both commands need the permission (`legal_entity.manage`, `station.manage`) and a fresh identity check, and write a signed audit event. Companies cannot be removed.
- **Setup forms are shown to anyone who holds the permission**, not only to someone who has just re-verified. Station setup (fuel types, pumps) was hidden from owners who had not re-verified, with an untrue "no permission" message. The commands still require the fresh check, and the screen asks for it when saving.
- **The financial position uses a recorded bank balance**, not the cash deposited in the chosen dates (a movement). A bank balance is the closing balance copied from the bank statement, with its date, recorded under Settings > Payments; the latest one per account counts, history is kept and cannot be changed. If an active account has no balance the position shows no net and says why.
- **Fuel received but not yet invoiced is a liability line** in the financial position (at landed cost, from the existing purchasing exposure). If some of it has no cost recorded the net is not shown, as for stock.
- **A business day with no shifts cannot be closed.** A day on which nothing was recorded is closed by recording or marking its shifts not operated. A day with shifts still needs them completed, as before.
- **A supplier has a contact person, phone, email and a usual credit period (0 to 365 days)**, and a credit limit can be set when the supplier is added. Choosing credit on an invoice fills in that supplier's usual period, which can be changed; invoices still say cash or credit. A credit customer has an optional usual days to pay (0 to 365), set when the account is opened; it is a note and never blocks a sale.
- **Starting values changed to the audit's suggestions.** A daily report is late from the next day (0 days grace; was 1). Until an organisation saves its own purchasing policy, 0.5% is allowed on litres and nothing on price (was zero on both, which flagged every delivery). Organisations that already saved their own numbers keep them. Tank-variance tolerances are unchanged: the client sets them after about a month of real readings.
- **Closing a day with no approved reconciliation needs a reason.** Anyone allowed to close the day may do so, but must type why (at least 5 characters); the reason is written to the activity log, and the existing "report not submitted" reminder keeps showing until it is reconciled. The no-shifts block stays.
- **Not built, by decision: a vehicle and driver registry.** Credit fuel keeps vehicle and voucher as typed text. Revisit if the client's real use shows repeated typing errors.
- **Offline.** The app can be installed on a phone and shows a plain offline page when the connection drops. The service worker caches no pages or data, because a phone can be shared between staff. Unsent entries and the narrow daily-report queue are unchanged (DEC on offline queue still stands); queuing other screens, and moving drafts to IndexedDB, are not done.

## Getting a station to its first sale — 2026-10-26

Status: PROPOSED. The two rules below were chosen by the project lead in the working session of 2026-10-26 in answer to the audit retest (prices could not be approved and no shift could be opened); they are not yet in the owner's signed answers. The wording of the screens is the developer's.

- **The first price for a fuel at a station is activated without meter readings.** A meter boundary pins the old price to litres already sold when a price *changes*. A first price has nothing to pin, so approving and activating it needs no readings. "First" means no other price for that fuel at that station has ever been in use (state ACTIVE or SUPERSEDED, or an activation time). Every later price is a change and still needs every active nozzle of that fuel sealed. Before this, a first price could never go live, because activation refused when no boundaries existed.
- **The person who asked for a price may approve it only if nobody else could.** Same rule as purchase orders (DEC-045): the block applies while another active member holds price-approval rights at the station, and a sole owner is not locked out. The check is made on the server (`platform/security/separation-of-duties`), never from the screen. Approval, preparing and activating still need a fresh identity check.
- **Supplier amounts are counted from posted documents only.** "Not yet due", overdue, due-soon and the ageing used to include invoices that had been entered but not posted, while "Owed in total" (the ledger) did not, so the two disagreed. All now use posted documents; entered-but-unposted invoices and credit notes are listed on the supplier page as "Waiting to be posted" with a Post button. There is still no way to send one back: only posting and, once posted, reversing exist. Whether an entered invoice can be returned or deleted is not decided.
- **Opening the first shift.** The control room offers an active shift template (Day, Night) to open the day's first shift when none exists. Opening is refused by the server when the station's clock schedule needs a template start time that does not match the moment, which is shown as it is.
- **Screens changed under DEC-046** (owner approval given by the project lead in the same session, manifest re-baselined): the guided setup panel, the operations control room and the supplier detail page.


## Answers to the open TEI questions — 2026-10-26

Status: ACCEPTED by the project lead on 2026-10-26, on the developer's recommendations. They are starting values and rules; TEI can still correct them. Not yet in the owner's signed answers.

- **Sales by Attendant.** A shift worked by one attendant is credited to them; a shift worked by several is shown as a shared shift and never split; a shift with nobody recorded is listed apart. Already built (`reporting/sales-by-attendant.ts`); nothing to change.
- **Customer ageing and credit days.** Credit days are set per customer (default 30). Overdue counts from the charge date plus those days. The customer ageing keeps its existing buckets (current, 1-30, 31-60, 61-90, over 90 days), which the client set; they are counted past the credit days, so "current" means not yet due. Built: the account's credit days (30 when none is set) now drive both the ageing report and the overdue alert; a customer is overdue once the oldest unpaid charge is older than their days.
- **Tank tolerances and reminders.** Starting values: warning at 0.5% and exception at 1% of litres sold; dip readings at shift open and close; reminder 30 minutes before the shift ends. Built: a tank with no tolerance of its own is judged against 0.5% of the litres sold since the previous dip (watch beyond it, alert beyond 1%); a tank's own litres limit still wins. Built: a reminder alert for an open shift with no dip on a tank, 30 minutes after it opens and from 30 minutes before it ends. Not changed: the tank cards on the Inventory screen still show "Not checked" for a tank with no limit of its own.
- **Staff fuel and expenses.** Staff fuel is only a staff-benefit account (DEC above), never an expense. No staff-fuel expense category exists in the code.
- **ShandaHR link** stays deferred (DEC-044). **Offline** stays at daily-report drafts (DEC-045).
- **Expenses paid from till or EcoCash.** Accepted in principle: an expense records where it was paid from (till cash, EcoCash or bank), and till payments reduce expected cash at shift close. Built (migration 0076): an expense can be paid by EcoCash (source MOBILE_MONEY, transaction code required), beside bank and paid-back-to-staff. Not built: paying from the till. The cash disbursement exists only in the database; it has no screen or shift-close effect, so that needs its own design (how the payment enters the shift's expected cash).
- **Dashboard tiles:** today's sales, cash expected against counted, fuel in each tank, customers owing, suppliers owed, net position. Built: a Net position tile (the Financial Position figure, "Not available" with a reason when not every figure is known). The others were already there except fuel in each tank, which stays on the Inventory screen.
- **Valuation and purchasing.** Stock is valued at cost. A delivery shortage over 0.5% of delivered litres is flagged (the 0.5% starting value is already in place). Purchase orders stay optional. EcoCash and POS fees are recorded as an expense when the settlement arrives, against the net amount (not built).

Month-end expense entry (PROPOSED, 2026-10-23, pending owner sign-off; chosen by the project lead from three options, item 8 "the cost goes to expenses"): after a calendar month has ended at the station, an owner or administrator enters ONE expense per staff benefit account and station for the fuel taken that month, on `/customers/staff-benefit/expense`. The figure is the litres taken (fuel approvals dated in the station's own month) valued at the restated weighted-average cost per litre of that station's costed sales for the same month, not at the pump price. It is shown for confirmation, recomputed on the server when posted, and refused if it changed. The expense is dated on the month's last day, uses the operating category `STAFF_FUEL_BENEFIT` ("Staff fuel benefit", created on first use) and goes through the ordinary expense workflow (approval, posting, correction, reversal, audit `EXPENSE.STAFF_BENEFIT_SUBMITTED`). Nothing posts automatically. The same account, station and month cannot be entered twice while an earlier entry is active (the expense reference `STAFF-BENEFIT:<account>:<month>` is unique among active expenses at a station); reversing or rejecting it frees the month. No migration. Open points for the owner: (1) the benefit sale itself is still recorded as a credit sale at the pump price, so the account keeps showing what the staff member "owes"; how that balance is cleared (written off against this expense, deducted from pay, or left) is not decided and nothing here clears it; (2) a staff member who fuels at two stations gets one entry per station.

Not built, and not decided: a litre-based limit; automatic posting of the expense at each sale; any payroll deduction. Customer overdue alerts use a working default of 30 days since the oldest unpaid charge (`customerOverdueDays`); the owner's sign-off did not name a different figure as far as the project lead reported; customers have no per-customer credit period.

## Brief-gap decisions (TEI Oils audit) — 2026-10-25

Status: ACCEPTED. Given in chat by the project lead on 2026-10-25 while the brief-gap work (docs/audits/brief-gap-audit-2026-10-25.md) was built.

- **Bank balance — both sources.** The money in the bank can be typed in from the bank statement (append-only `app.bank_balance_statements`, migration 0072) and is also derivable from recorded deposits. The financial position uses the typed balance only when every active account has one, otherwise the deposit-based "Cash banked"; it never counts both and says which it used.
- **Corrections use revisions.** No command reverses an approved reconciliation or a bank deposit.
- **Staff-benefit cost** stays as already built (month-end expense entry, above). Nothing further now.
- **Tank tolerance.** The 20 L allowed difference is an accepted placeholder. Every active tank is always shown on the daily sheet and in the Stock Variances report, including a tank with no dip or no allowed difference set yet.
- **Supplier credit limit** stays warn-only and below-price sales stay flagged, not blocked (DEC-045; the brief says "prevent or flag").
- **Transporters** are recorded as suppliers (no new schema); a transporter set up as a supplier is counted under "Owed to suppliers". "Other liabilities" stay unrecorded until the owner supplies a real example.
  - **Update 2026-11-19 (proposed, on branch `transportation`; needs owner approval).** The "no new schema" part above is revisited. A supplier now says what it does: supplies fuel, carries fuel, or both (`suppliers.provides_fuel` / `provides_transport`, migration 0112; existing suppliers stay fuel-only). A delivery can name which supplier carried it (`fuel_deliveries.transporter_supplier_id`); the typed transporter name still works for "someone else". The fuel-supplier pick-list offers only companies that supply fuel. The supplier may be chosen as the transporter. Transport is always a separate bill from the transporter. Step 2 (migration 0113, same proposal): a supplier bill's delivery link now has a kind, FUEL or TRANSPORT. A delivery carries at most one active fuel invoice and one active transport bill, each checked on its own, so the transporter's bill never blocks or is blocked by the fuel invoice. A TRANSPORT link requires that the bill's supplier is the delivery's transporter; the database guard on delivery links was updated to match. Transport bills are not compared with the delivery's litres or fuel price, and they are left out of the fuel-coverage and variance reports. A company that both supplies and carries must say which bill each is. The bill still posts to Owed to suppliers like any supplier document. Step 3 (migration 0114, same proposal): the purchasing policy gains "require a transport bill" (`purchasing_policies.require_transport_bill`), set for the whole company and overridable per transporter (a supplier row that says nothing follows the company; the company default is off). When on, a confirmed delivery carried by a supplier that has no posted transport bill is reported in the supplier variance read as an exception, `TRANSPORT_BILL_MISSING`, until that bill is posted (a reversed bill reopens it). It is a flag for finance to chase, not a block: it never stops a delivery being recorded, confirmed or paid, and a transporter that was only typed in (not a supplier) is out of its reach. The record-delivery form starts the transporter question on whoever carried that supplier's fuel last time, remembered on the device only and changeable; no data is stored for it. Not changed: a delivery's stored landed cost (still entered on the delivery; a transport bill does not change it automatically, because the cost already feeds stock value and margin once confirmed) and a haulier's single bill may cover several deliveries by giving each its own transport line.
- **Alert emails** are deferred for now (ADR-020 review, DNS and owner go-ahead still outstanding).
- **Stock variance** is computed against books that already include approved sales; approved sales are not subtracted again (fix in `production-reconciliation.ts`).

## Supervisor permissions — 2026-10-27

Status: ACCEPTED. Given in chat by the project lead on 2026-10-27. Implemented by migration 0085 (not applied to production). Refines DEC-032 and DEC-044 (the supervisor is the person responsible for a station). Supersedes the earlier contract-test rule that supervisors have no approval power.

- **Scope.** A supervisor sees only their own station(s): no All stations view.
- **Money.** Operational figures only. Profit, daily profit, financial position and the finance reports need the new `report.finance.view` (owner, administrator, finance). Operational reports (tank dips, stock movements, delivery variance, cash custody, daily reconciliation, sales by attendant, payment method) stay on `report.view`.
- **Approvals.** The supervisor approves the shift and day close (`reconciliation.approve`; the submitter can never approve their own). The supervisor approves an expense only up to a limit the owner sets and can change at any time (`expense_policies.supervisor_approval_limit`, edited with the other approval limits under `expense.policy.manage`, audited). No limit set means a supervisor approves nothing. Owner, administrator and finance approve any amount (`expense.approve.any_amount`). Purchase orders, price changes and credit limits are unchanged.
- **Station reads, read only.** `membership.view.station` (name and role of the people assigned to the station, through `app.station_staff_directory`) and `audit.view.station` (activity log filtered to events recorded against the station). No email, staff number or access details.
- **Not done.** Phone numbers are not stored anywhere for staff, so the station staff list cannot show them. The activity log shows only events whose audit metadata carries a station id; older or organisation-level events are not shown to a supervisor.
- **Hidden from a supervisor, found in the browser walk.** Regular (recurring) costs on the Expenses page, and the Customers and Staff fuel benefit menu items (customer accounts are read across the organisation, so a station-scoped supervisor was refused when opening them). The Reports station filter names the single station instead of "All stations".
- **Self-approval (2026-10-27, given in chat).** Only a sole owner may approve their own submission, because the owner is the last resort. With two active owners, each needs the other. Finance and administrators never approve their own and need another finance user, an administrator or an owner. Supervisors and attendants are never counted as the other approver, and never approve their own. Applies to every approval with separation of duties: expenses, purchase orders, price changes, reconciliation (close) and inventory cost revaluations. The approval permission is still required separately.

## Audit follow-up decisions — 2026-11-01

Status: ACCEPTED. Given in chat by the project lead on 2026-11-01 after the QA-tester report was checked against the code and the running app.

- **One cash vocabulary.** Two named figures, used on every screen: "At the station" (cash in a till or safe that no deposit covers) and "Banked, awaiting confirmation" (allocated to a deposit the bank has not confirmed). Cash held by management is shown apart. These are balances as at the end of the report period, not period flows; the report no longer limits them to collections or deposits dated inside the period (`reporting/queries.ts`, `readCash`). "Collected, not yet banked" remains the station plus management total, and the period "collected minus deposited" figure is no longer shown under an "at stations" label.
- **Shift-report expenses post on approval.** Approving a shift reconciliation creates a posted, already-paid expense for each expense line (`forecourt/shift-expense-posting.ts`), so they reach the Expenses page, daily profit and the income statement. The category typed on the report is matched to an active operating category by name or code, otherwise the line goes to "Other" (created if missing) with the typed text kept in the description. The expense reference `SHIFTREPORT-<business date>-<first 8 of the line id>` makes a second approval a no-op, and these expenses are left out of "cash to collect" because the report's own cash count already includes them. Lines paid by methods other than cash, EcoCash, bank transfer or card are posted unpaid. Not done: reports approved before this change are not backfilled; a revision of an approved report does not change expenses already posted.
- **Missing fuel cost warns, it does not block.** The approver is told which fuel has no known cost and that profit for the day will be incomplete (`unvaluedFuels` in the reconciliation record). Approval is unchanged.
- **Permissions untouched.** Supervisors still cannot see bank deposits; the Cash page says so instead of claiming nothing is banked. Finance keeps `reconciliation.approve`.
- **Payments Due.** Each row opens the supplier with the existing "Submit payment" form ready. It records that a payment was made; there is no bank connection.
- **Open, not decided:** recording a provider settlement statement (the Match button stays disabled with a reason until a statement exists).

## Audit #2 judgement calls — 2026-10-30

Status: made autonomously while fixing docs/AUDIT2.md, per the brief ("record every judgement call and continue"). Each is small and reversible; the project lead should confirm or reverse.

- **A1, one source of truth for the station.** The saved-selection cookie (`shanda-fuel-context`) already existed and already survived every sidebar link. Options: (a) rebuild context handling, (b) close the two gaps found. Chose (b): a station or "all stations" named in the address is now saved by `GET /api/context`, and a company with one legal entity never has to name it. Rebuilding would risk what already works.
- **A2, what "missing" means.** A business day from a station's go-live to yesterday (plus the organisation's `report_grace_days`) is missing when any active shift template has no submitted, approved, posted or locked reconciliation. A station with no templates is expected to submit at least one report a day. Today is never missing. The old day-count in `dashboard-snapshot.ts` is deleted.
- **A3 and B7, one operating profit.** Operating profit is gross profit minus operating expenses, fixed costs and staff and management fuel at selling price (DEC-044), with the fuel posted on the day it was issued. `buildDailyProfit` is the single calculation: every day row is after staff fuel and the period is the sum of the days, so rows add up in every column. The audit's 33.34 gap between the dashboard and Daily Profit was exactly the staff fuel. The Station Daily Report gains a "Fuel given to staff" column.
- **A6, shift schedule guard.** One shift per template per business day, and no overlap with another running or planned shift at the station, enforced by a trigger (migration 0092) and checked first by `StartShift`. Judged on a shift's real window (a completed shift ends when it was completed; not-operated and cancelled shifts never count). Template-less ad-hoc shifts are exempt from the overlap rule, because real shifts always come from a template and many test fixtures deliberately reuse one window. A trigger rather than a unique index so existing rows can never make the migration fail.
- **A4, dips at shift close.** The last shift of a business day cannot be submitted until every active tank has a dip linked to that shift's report. "Last" is the template shift with the latest planned end; shifts without a template, cancelled and not-operated shifts are not held to it, for the same reason as A6. A stock difference already needed an explanation at submit, so a red variance was already covered. The dashboard's "tanks measured" counts a tank only when its latest dip is on the report's last day, the same test the shift report uses.
- **A5, locking a day.** A closed day cannot be locked while any shift report is draft, waiting for approval or sent back, or while an active tank has no dip for the day. The same query drives the disabled button and the server message. Older day-level reports (no shift attached) are not counted, so the earlier lock flow is unchanged.
- **C8, one "Add a tank" slot.** The brief says remove the duplicate card; you had earlier asked for placeholders so the row is not blank. Kept one placeholder, which satisfies both.
- **C2 and the lock wording.** "Waiting for management approval"; the lock note now says "Locking is permanent. After it, a change needs a recorded correction." instead of "named compensating workflows" (also C4).
- **B1, dashboard period.** One period (Today by default, This week from Monday, This month, or a custom range up to today) drives every total on the dashboard. It is kept in the page address, so the server reads the right records and a refresh or a shared link keeps it. The sales chart keeps its own 30-day window. Tiles that are a position right now (stock, cash held, card payments awaiting, owed by customers, owed to suppliers, net position, expenses awaiting approval, reports not submitted) say "As at [time]", in the same Harare business time the dashboard already uses. The old behaviour passed no dates to the daily figures, so they covered the month.
- **B9, how many decimals.** The database keeps its four decimals. On screen money is cents, in inputs a saved "450.0000" shows as "450.00" (a value with real digits past cents is shown exactly so that saving it again changes nothing), and Excel shows two decimals for money and litres and three for a price per litre while the cell value stays exact. CSV stays at recorded precision because it is the data export that other tools read, and the PDF is generated from it; say if you want both rounded too.
- **B6, one fixed-cost rule; the manual month step is removed.** Options: (a) keep "Add October 2026" as the one switch both screens respect, or (b) remove it. Chose (b). The report side already counted a regular cost from its start date, so (a) would have taken rent out of profit until someone pressed a button, which is the opposite of what an owner expects. A cost now counts from the day it starts: monthly amount ÷ days in that month for each active day, remainder on the month's last day, ending on its end date. The Expenses page shows regular costs apart from spending with what each has counted so far this month. The older recognition commands still exist in the API and a recorded recognition is honoured (never counted twice), but no screen asks anyone to use them.
- **B8, standard categories.** Created when the first station is activated, by code, leaving any existing category (and any name the owner changed) alone. Rent and wages are not here: they are regular costs with their own fixed-cost categories.
- **B4, custody is as at the end date.** The five places for cash are measured as at the report's end date over everything collected up to then, not just collections inside the chosen dates, because "where is the money now" cannot depend on the start date. Period flows (collected in the period, banked in the period) are unchanged and still used for period tiles. Cash in a location of type "transit" is shown as "with a collector"; cash in a collector or management location is "held by management".
- **B5, confirming a deposit.** Additive migration 0093 (bank_date, confirmation_reason on bank deposits). A reason of at least five characters is required whenever the confirmed amount differs from the deposit, up or down. "Banked with difference" is the new status label; the money still counts as banked only up to what the bank confirmed.
- **D2, the three new roles.** Auditor = every view permission and nothing else (so it can read all screens and change nothing, and cannot export, since an export is an action). Area manager = the supervisor's permissions plus the finance reports, over the stations assigned to it. Cash collector = receive collections, submit and accept handovers, see deposits. Added as role data (migration 0094) with no new permission code. A baseline mismatch between the code's and the database's permission lists was found and is documented, not changed here (docs/ROLES.md).
- **A7, Clerk keys.** The "secret key is invalid" error is a local key mismatch, not a code defect: keys must come from the same Clerk instance. Added `clerkEnvProblems` to name the problem in plain words; real keys are never committed or logged.


## Open questions found on the TEI Oils data — 2026-10-30

These need the owner's answer before anyone changes the code.

1. **Should cash paid out of the till on a shift (the Expenses step) count as an expense in profit?** Today it only lowers the cash expected. Profit counts recognised expenses only, so TEI Oils shows Expenses USD 0.00 on every day. Counting it is correct accounting, but it must not be counted twice when a formal expense for the same cost is also entered. Recommendation: recognise the shift expense when the report is approved, and let a formal expense link to it instead of duplicating it.
2. **Should a report page follow the station chosen at the top?** Today, with no station in the page's own filter it shows every station. Recommendation: when one station is chosen at the top and the address names none, start the report on that station, and say so in the filter bar.
3. **Stock books lag by one day.** Sales reach the books when a report is approved, so between close and approval the Tank page's Difference compares a dip with books that miss that day. The alert now waits; the Tank page does not. Recommendation: show the Tank page difference as "waiting for approval" in the same case.

## Daily Operations smoothing — 2026-11-17

Owner decisions taken on the NOV17 branch after a live "meter not set up" error when closing a shift:

1. **Daily Operations and My Shift are unlocked** for improvement; the UI-lock manifest is re-baselined with each approved change.
2. **A nozzle added while a shift is open is counted from the start of the earliest open shift.** `meter_installations.created_at` keeps the true time, `effective_from` holds the backdated time, `replacement_reason` says why, and the signed audit event carries both times. No migration.
3. **The close confirmation stays.** "Close shift" and "close day" are merged (built 2026-11-17) as a second button, "Close shift and end the day", offered only for the last unfinished shift when no scheduled shift is still to come and the person may close the day. It runs close meters, complete shift, then close day, behind its own confirmation, and asks for the usual reason when no figures are approved. The plain "Close Shift" button remains. If a later step fails, the earlier ones stay done and the card shows what is left.
4. **Close-shift errors lead to a fix button** (reason `METER_NOT_SET_UP` goes to Settings, Stations). A stored "Ask the owner" message was declined for now (it would need a new table).
5. **Closing a day with no approved figures asks for its reason on the card**, not in a browser pop-up.
6. **The business day is locked when the owner approves its last report** (decided 2026-11-17, built 2026-11-17). Approving already needs a fresh identity check, and that same check covers the lock, so the owner does one thing instead of two. If the day is not closed, something still blocks the lock (a shift, a dip, a draft report), or the approver cannot lock, the approval stands and the day stays closed with the Lock button as before. An automatic lock 24 hours after approval was considered and **not** built: it would need a signed-out system identity that skips the identity check on a permanent action.
7. **Only the owner and the administrator can lock a business day** (decided 2026-11-17). The supervisor never could. The Finance role lost `business_day.lock` in the role matrix (`permissions.ts`), so it no longer sees the Lock button or can run the command. The matching Finance row seeded by migration 0003 is removed by migration 0107 (additive-safe, one DELETE, same shape as 0024), so the database never grants more than the code (role-permissions parity test). 0107 has been written but not applied anywhere; like 0106 it needs approval before any real database. Nothing was run against production.

## Fuel measured in litres or kilograms — 2026-11-17

Owner decision on the NOV17 branch (Option A): each fuel has one measuring unit, litres or kilograms (for example LPG), set in setup.

1. **One unit per fuel**, stored on the fuel (`app.products.unit`, default LITRES; migration 0106, additive). It is chosen when a fuel is added and can be changed in setup (`SetProductUnit`, `station.manage`, step-up) **only while the fuel has no deliveries, meter readings, stock movements, opening balances or tank dips**, because recorded quantities would silently change meaning.
2. **Labels only.** Quantity columns keep their `*_litres` names and no litre-to-kilogram conversion exists: a quantity is in its fuel's own unit everywhere. Only display, form wording and exports follow the unit.
3. **Mixed totals are not added.** A total that would add litre and kilogram fuels shows "Mixed units" (or no combined figure), and per-litre profit figures show "Not available" when mixed. The dashboard chart sums only the fuels in its main unit and lists each fuel in its own unit.
4. **Exports.** CSV column names are unchanged so existing spreadsheets keep working. A `unit` column (LITRES, KILOGRAMS or MIXED) is added to the sales, stock, profit and commercial exports. Table reports gain a "Measured in" column and their "(L)" headings become neutral.
5. **Deliberately litres:** the shift-message checker reads only Petrol and Diesel text from a WhatsApp message, so it stays in litres. Server error messages are worded as "quantity" so they fit either unit. The station daily report shows diesel and petrol each with its own unit, and lists any other fuel (for example LPG) in an "Other fuels sold" column. The purchasing allowance setting is one figure for every fuel and reads "litres or kg". Demo and design-system preview pages are not unit-aware.
6. **Approval needed:** migration 0106 has been applied only to local development databases. It must be approved before any real database.

## DEC-045 — Quotations, invoices and receipts as a standalone Sales documents module

Date: 2026-11-18. Explicit human instruction (client request relayed by the owner). **Status:** ACCEPTED for build on branch `feat/sales-documents` (from NOV17). Not approved for any real database or deploy.

1. **Scope.** A customizable generator for quotations, invoices and receipts, usable by any business type, not only fuel. This is outside DEC-044 and is recorded here as a new scope item.
2. **Standalone.** Documents do **not** post to the customer ledger, profit, cash or any report. They are issued, numbered, kept and downloadable. Linking invoices to customer accounts is a separate future decision that needs accounting rules from the human.
3. **Adjustable.** Per company: letterhead (name, address, phone, email, tax label and number, bank details, default terms and footer), numbering prefixes, default tax rate. Per document: free-form lines (fuels from the system as defaults, or anything typed), discount, optional tax, notes, validity or due date, a saved customer or a one-off recipient.
4. **Numbers.** Gap-free per company, document type and year. An issued document is never edited; it can be voided with a reason and keeps its number. Quote to invoice and invoice to receipt keep a link.
5. **PDF.** Produced by extending the existing hand-written PDF writer (no new dependency). The first version has a text letterhead; a logo image is deferred.
6. **Not a fiscal or tax-authority invoice.** No ZIMRA or other fiscal compliance is claimed. Tax is a plain per-company rate the user sets.
7. **Schema.** Migration 0108 (after 0107), additive, local development databases only until approved.
8. **Needs owner approval before landing:** the navigation entry (it touches UI-locked navigation files and needs a manifest re-baseline) and migration 0108 for any real database.

## Addendum to DEC-056 — ZERA monthly return: ZERA's rounding rule, who may see returns (#258, 2026-11-21)

Date: 2026-11-21. Source: the owner's feedback round (issue #258) and the owner's instruction in chat.
**Status:** built on branch `feat/zera-return-258`; PROPOSED until the owner confirms the open points below. Not approved for any real database.

1. **Rounding.** Volumes follow the rule printed on ZERA's form: whole litres, rounded to the nearest litre. Amounts are added exactly and rounded once, on the total. An exact half litre goes up (0.5 becomes 1): the owner found on 2026-11-21 that ZERA does not accept a figure ending in .5, so every figure is a whole litre.
2. **Boxes.** D50 is the Diesel 50ppm box; petrol and blends are the Petrol box; plain diesel, gas and other products appear only in the notes; kilograms are never added to litres; a product with no fuel type blocks saving; `0` means nothing moved and `m` means a day of the month has no approved report.
3. **Who can see it.** Only roles with `report.view` can read, save, list or download a return, checked at the station. Nothing else grants it.
4. **Kept as filed.** Each save is a new version; versions are never edited or deleted by the application role.
5. **Downloads** need a fresh identity check and are written to the signed audit log.
6. **Due date.** The screen quotes ZERA's own sentence from the form word for word and works out no date itself (owner's instruction, 2026-11-21). The form also says "on or before the 3rd of every second month" elsewhere; only the section-43 sentence is shown.

## DEC-058 — More than one tank of the same fuel at a station: check stock per fuel (option B) (#314, 2026-11-26)

Date: 2026-11-26. Source: the client's feedback round (issue #314) and the owner's instruction in chat ("option B").
**Status:** direction and cost method ACCEPTED; **BUILT on branch `feat/one-cost-pool-314` (migration 0124), pending review and merge**. Items 1 and 5 describe the behaviour before this build.

1. **Today.** A station can have one active tank per fuel. Adding a second is refused with a plain message (reworded in this change). Pumps and nozzles are not linked to tanks, so a day's sales of a fuel cannot be split between two tanks.
2. **Direction (option B).** Keep the stock check per fuel, not per tank: add up the tanks' opening stock, deliveries, adjustments and closing dips for a fuel and compare the total with that fuel's sales. Nozzles are **not** linked to tanks.
3. **What this touches.** The day's stock check (`daily-reconciliation.ts`, which now subtracts all of a fuel's sales from each tank), the production reconciliation (it refuses a sale whose fuel has more than one active tank, and leaves a tank's expected stock empty when it shares its fuel), tank dips and deliveries (still recorded per tank), variance and alerts, and reports that show a tank's gap. A per-tank gap cannot be told under option B, so screens show the gap for the fuel and each tank's dip separately.
4. **Cost: one pool per fuel (owner's answer, 2026-11-26).** Tanks of the same fuel are treated as one for cost. The fuel has one cost pool across its tanks, and the tanks are shown separately only so stock can be dipped and delivered into each one. A tank may be empty while another holds the fuel. The selling price is per fuel, so every tank of a fuel has the same price. A sale has no source tank. It draws on the fuel's pool. This changes cost of sales and profit, so the build must prove old single-tank figures do not change.
5. **Until it is built.** The one-tank limit stays and its message says so in plain words.

## Addendum to DEC-052 — Stop using a pump or nozzle that has history (#316, 2026-11-26)

Date: 2026-11-26. Source: the client's feedback ("History is good") and the owner's go-ahead to build the pump and nozzle part. **Status:** built on branch `feat/retire-equipment-316`, stacked on #319; PROPOSED until merged. No migration.

1. **Rule.** A pump or nozzle with readings or sales cannot be deleted (#315). It can be set to "no longer in use": it leaves new readings, prices and the setup lists, and every past record keeps it. Retiring a pump retires its nozzles.
2. **Safety.** Refused while any shift is open at the station, because that shift could not then be closed with a reading for it.
3. **Fuels** already can be hidden once nothing active uses them (DEC-052). **Tanks** already have an inactive and retired state; the settle-first rules for a tank that still holds fuel need the client's agreement and are **not** built.
4. **Not built yet:** bringing a retired pump or nozzle back, and a "No longer in use" badge on past-record screens.

## Addendum to DEC-058 — Stop using a tank that has history (#316, 2026-11-26)

Date: 2026-11-26. Source: the client's feedback ("History is good") and the owner's go-ahead. **Status:** built on branch `feat/retire-tank-316`, stacked on #314; PROPOSED until merged. No migration.

1. **Rule.** A tank with stock records cannot be deleted (#315). It can be set to "no longer in use" (status RETIRED): it leaves new entries and the setup lists, and every past record keeps it. Retired is final; a tank is added again instead.
2. **Refused while it could still hold fuel**, in plain words ("This tank still holds fuel. Settle it first…"): (a) the tank's latest dip that was not voided reads above zero; (b) it is the last tank in use for its fuel and the fuel still has stock on the books. Also refused while any shift is open at the station.
3. **Pools.** Retiring one of several tanks of a fuel is allowed when its latest dip is nil or missing: the fuel's stock and cost stay on the pool and the other tanks keep selling. A tank added later joins the first tank not retired.
4. **Not built, for the client to agree:** the settle-first process itself (move the fuel to another tank, or record a closing dip and clear the difference). Until then a tank that holds fuel is refused, not guessed.
5. **Fuels** were already able to be hidden once nothing active uses them (DEC-052); with this, a fuel whose tanks have history can now be hidden too.

## DEC-060 — Self-service organisation signup (a new company can register itself) (2026-12-01)

Date: 2026-12-01. Source: the project lead's request ("a new user/organization can signup and start using the system as a saas"); the five defaults below were **APPROVED by the project lead on 2026-12-01** ("use your recommended defaults and go ahead"). **Status:** being built on branch `feat/saas-signup` (from `main` at `deee8712`). Migration 0126 is approved in principle only: applying it to any real database, and any deploy, remain separate explicit operations under the v1 migration runbook. This **supersedes** the standing rule `publicSignUpDisabled` in `src/platform/auth/server.ts` for organisation owners only; staff still join only by invitation or manager-issued code.

1. **Who can sign up.** Anyone with an email address they have verified (Clerk email code). Signing up creates a brand-new organisation with the person as its **owner**, and nothing else: no access to any existing organisation, ever.
2. **Held until approved.** A new organisation is created **pending**. The owner's membership is held in the `INVITED` state, which the database already treats as "no access" (RLS needs an `ACTIVE` membership), so a pending owner can read and write nothing. The platform operator approves it by running one reviewed, secret-free SQL operation (as `migration_owner`; it is never granted to the web role). Until then the person sees a plain "we are checking your sign-up" page.
3. **One organisation per sign-up.** A Clerk account that already has an identity is refused; an email that already belongs to a user is refused. The organisation address (slug) is made from the name plus a random suffix and is never chosen by the visitor.
4. **How it is created.** One `SECURITY DEFINER` function owned by `migration_owner` with a fixed search path, no public execute, and execute granted only to the web role. It creates the tenant, user, identity, pending membership and OWNER assignment atomically, and the signed audit events are passed in by the application exactly as first-owner provisioning does. The application only calls it for the **signed-in Clerk user's own id and Clerk-verified email**, never for an id or email from the request body.
5. **Abuse control.** The existing persistent rate limit and the pending state itself (nothing is reachable until the operator approves). Vercel BotID on the sign-up route was intended but is NOT implemented; adding it needs the `botid` dependency and a `next.config` change and is awaiting owner approval.
6. **Not built, for the project lead to decide:** billing and plans; a self-service operator approval screen (approval is a runbook SQL operation for now); deleting or exporting an organisation; one person owning several organisations; custom sign-in domains per organisation.
7. **Defaults.** Billing: none at launch. Sign-in: everyone uses `https://fuel.shandahr.com` (now `https://shandafuel.com`, DEC-075). Currency and timezone: the owner chooses them in guided setup, never guessed. Logo: a new organisation uploads its own (the coded logo is Shanda's only).
8. **Tests required before release.** Cross-organisation isolation both ways for a self-service tenant; the web role cannot insert tenants, memberships or roles directly; a pending owner reads nothing; a second sign-up with the same Clerk id or email is refused.
9. **First station (added 2026-12-05, approved by the project lead: "lets do that").** An approved owner used to land on "You don't have a workplace yet", because the app shows an organisation only once it has a legal entity and a station and the signup made neither. Sign-up now asks a third plain question, the name of the first station, stored on `platform.organisation_signups.first_station_name`. **Approval** (`platform.decide_organisation_signup`) then creates, in the same transaction as the owner's activation, one legal entity named like the company and one station (code `MAIN`, the name given, status `ONBOARDING`, the schema's own timezone default). Pending and rejected sign-ups get neither. The owner finishes setup in the app (fuel, pumps, activation) and can add or rename stations later. Migrations 0128 and 0129 were amended in place (both unapplied everywhere real), so the signup function now takes the station name as a ninth argument.

## DEC-059 — Release notes: a standalone document for releasing fuel at a depot, with trucks, drivers, stamp and signatures (2026-11-30)

Date: 2026-11-30. Source: the owner's WhatsApp request (a second document option "like a quote/invoice", called Release Note, with signatures, truck details and S-ORD numbers; saved truck details; a stamp and signatures applied automatically or signed by hand, which "needs authorization from the owner"; another tab on the side bar). **Status:** built on branch `feat/release-notes` (from `main` at `32643fde`); the answers below are the recommended defaults, **APPROVED by the project lead on 2026-11-30**. Migration 0125 is approved in principle only: applying it to any real database, and any deploy, remain separate explicit operations under the v1 migration runbook.

1. **Scope.** A new document type outside DEC-044 and DEC-045, recorded here as a new scope item. Like quotations and invoices it is **standalone**: nothing here posts to stock, cash, the customer ledger, profit or any report, and it is not a fiscal document.
2. **What it is.** A note the company gives a depot to release fuel onto a named truck. It carries the company letterhead, the depot (and who it is for the attention of), who the fuel is released to (a saved customer or typed), the company's own release-order number (for example T-00545), one to twelve lines (product, **S-ORD number**, quantity), the truck, trailer, transporter and driver, notes, and either blank lines to sign by hand or a stored signature and stamp. Quantities are exact decimals with three places in litres (or kilograms for a product measured in kilograms). The layout follows the plain release-order examples; the loading-order compartment breakdown seen on some depots' own forms is **not built**.
3. **Numbers.** Gap-free per company and year with its own series, `RN-2026-0001` (the prefix is the owner's to change). The release-order number is a separate free-text field and is never used for numbering. An S-ORD number may appear on more than one note (one order is often filled by several trucks); the screen does not block this.
4. **Life cycle.** Draft, issued, cancelled. A draft is edited by writing a new revision. An issued note keeps its number, figures, truck, driver, letterhead, and the stamp and signature it was issued with; the database refuses any edit. It can only be cancelled with a reason, and keeps its number.
5. **Saved trucks and drivers.** A register per company (truck registration, trailer, transporter; driver name, ID number, phone). Picking one copies it onto the note, so a later change to the register never alters an issued note. A truck or driver typed on a note is saved automatically unless the person unticks it; a registration is the same truck whatever the spacing or capitals. A truck or driver that is no longer in use cannot be picked.
6. **Stamp and signatures: the authorisation rule.**
   - Only the **owner** (`release_note.authority.manage`) may load or change the company stamp, the people who sign, their stored signatures and the number prefix. Loading one is the owner allowing it; who and when are kept with it. Replacing or removing one clears the old allowance.
   - Putting the stamp or a stored signature on a note at issue needs `release_note.sign` (owner and administrator only; finance and others may prepare the draft but not issue it that way). A note can always be issued to be **signed by hand** with no extra permission.
   - `release_note.void`, `release_note.sign` and `release_note.authority.manage` are high-risk: each needs a fresh identity check.
   - Pictures are small JPEGs stored as text, never shown to anyone but the owner (the screens and the audit trail carry only names, ids and yes/no), and printed only on the PDF.
   - The signed audit log records every issue (who, which person signed, whether the stamp was used), cancellation, stamp or signature change, and PDF download.
7. **Roles.** Owner: everything. Administrator: view, create, issue, void, saved trucks, sign. Finance: view, create, issue, saved trucks. Auditor: view. Nobody else.
8. **Schema.** Migration 0125 (after 0124), additive: seven tables with Force RLS, append-only lines, a guard that freezes an issued note, no delete for the runtime role, and column-limited diagnostics access so the picture columns are never read by diagnostics. Local development databases only until approved. **Not built, for the owner to decide:** emailing a release note, linking a note to a customer account or a delivery, and stock movement.
9. **Navigation.** One new item, "Release notes", in the Finance group beside "Quotes & invoices", visible with `release_note.view`. It touches the UI-locked navigation files, so the UI-lock manifest is re-baselined with the owner's request.


## DEC-062 — Release notes round 2: depot as "Release to", letterhead tick, board band, per-signer contact, two signatures with approval (2026-12-02)

Date: 2026-12-02. Source: the client's two rounds of WhatsApp feedback on the printed release note; the second round overrides the first where they differ. **Amends DEC-059** (item 2 layout, item 6 signing rule). Built on `feat/1st-live`; answers 1 to 6 were settled with the project lead on 2026-12-02. Migration 0126 is approved in principle only; applying it to any real database and any deploy remain separate explicit operations under the v1 migration runbook.

1. **Release to is the depot.** A saved list per company (`release_note_depots`: Msasa, Feruka, or any other added by typing). A one-tap "Add Msasa and Feruka" seeds the two starters; a typed depot ("Other") can be saved for next time. The customer is gone as a recipient: the note carries an "Attention" line instead (default set once in note setup, editable per note). The "Release to (buyer)" block, the "Total quantity" line (always removed, cheap to flip back) and the "Driver (received the load)" block with the driver name at the end are removed from the PDF. The driver stays in the vehicle and driver box. `buyer_name` stays on old notes and is no longer required.
2. **Letterhead tick.** Per note, default on. Off prints plain paper (for pre-printed stationery): no company block, closing line or board band.
3. **Board members.** A per-company list (name, role, email; at most nine) set once in note setup. It prints as a footer band that is part of the letterhead, so it follows the tick. It is copied onto the note at issue (frozen), so later changes never alter an issued note.
4. **Per-signer contact.** Each signer has a phone number printed under their signature as "Authorised signatory contact". A hand-signed note prints the label with a blank line.
5. **Two signatures and the approval rule (replaces the single-signer rule of DEC-059 item 6).** A note can carry two stored signatures from different people. Each signer has an optional linked login (one signer per login per company). A stored signature goes on the note only when that signer **approves it in their own login** (`ApproveReleaseNoteSignature`, needs `release_note.sign`; a signer can only approve the slot that is theirs, and can withdraw). Any edit to the draft clears all approvals. The person issuing cannot apply their own signature unless they are the **owner**, who needs no approval from anyone for their own signature; the owner may also apply the signature of a signer with no linked login, but never the signature of a linked signer who has not approved. A non-owner can never apply the signature of a signer with no linked login. The database refuses an approval that is not recorded by the signer's own login, and freezes the approvals, second signer, depot, letterhead tick and board list once issued.
6. **Not changed.** Stamp and signature pictures stay the owner's to load; permission codes are unchanged (approval reuses `release_note.sign`, issuing with a stored signature still needs it plus a fresh identity check); nothing here posts to stock, cash or accounts.
7. **Schema.** Migration 0126 (after 0125), additive: `release_note_depots`; `default_attention` and `board_members` on settings; `contact_number` and `membership_id` on signatories; depot, letterhead tick, board snapshot, second signer and approvals on notes; `buyer_name` made optional; the freeze guard restated.

## DEC-063 — Release notes: up to four signatures on one note (2026-12-03)

Date: 2026-12-03. Source: the client, after seeing the live single-signer step ("we need to make sure we can add more signatories"); the cap of four was chosen by the project lead from three options. **Extends DEC-062 item 5** (two signatures becomes up to four); nothing else in DEC-062 or DEC-059 changes.

1. **Up to four signers.** The signer step has an "Add another signature" button (shown once a first signer is chosen) and a "Remove this signature" button per added row. Slots fill in order with no gaps, and everyone must be a different person. Hand-signed notes still carry no chosen signers.
2. **Same rule for every slot.** Each stored signature is applied only after that signer approves it from their own linked login; the owner needs no approval; the person issuing cannot apply their own signature unless they are the owner; a signer with no linked login can only be applied by the owner. Any edit to the draft clears every approval.
3. **Printed layout.** One signer keeps the wide line with "Authorised signatory contact". Two to four sit two per row, each with title and "Contact: number"; the stamp stays on the right. The authorisation block never splits across pages.
4. **Schema.** Migration 0127 (after 0126), additive: `signatory3_id`, `signatory4_id` and `sig3_`/`sig4_approved_by`/`_at` on `release_notes`, with their foreign keys, the order, distinctness and approval checks restated for four slots, and `release_notes_state_guard` restated so slots 3 and 4 are frozen once issued and approvable only by their own linked login. No existing note changes. Not applied to production; run it right after 0126.
5. **Not decided here.** More than four signers, a different layout for them, and signer ordering by seniority are not part of this decision.

## DEC-061 — One-time production reset to the two owner accounts (go-live from empty) (2026-12-02)

Date: 2026-12-02. Source: the project lead's instruction to wipe the production database and start "in real life" from nothing ("delete everything completely", "brand new", owners set up stations themselves through guided setup).

1. **What is kept.** Exactly two existing accounts, both organisation-wide Owners. Their user rows, sign-in links, memberships, role assignments and staff numbers, plus the single organisation row as an empty shell. The four reference tables (migrations, permission definitions, role definitions, role permissions) are untouched.
2. **What is removed.** Every other row in every other table: stations, tanks, pumps, meters, prices, products, suppliers, customers, deliveries, reconciliations, expenses, documents, invitations, rate-limit rows, the old provisioning records and the signed audit log (`platform.security_events`, wiped so the system looks brand new; the Neon backup branch keeps the history).
3. **Pending invitation.** One staff member was only a pending invitation, so the reset deletes it and an owner re-invites them afterwards through the normal staff invitation flow.
4. **Other accounts.** Six test/old users are removed from the app. Their Clerk accounts are left as orphans with no access; clearing them in the Clerk dashboard is optional and manual.
5. **Method and the guard exception.** One transaction run as `migration_owner`: copy the kept rows aside, `TRUNCATE` every table in `app` and `platform` except the reference tables in a single statement (so foreign keys between emptied tables do not block it), re-insert the kept rows, run post-checks, commit. `TRUNCATE` does not fire the append-only/immutable triggers on the ledger tables; that is a deliberate, owner-approved, one-time exception to the "ledgers are append-only" rule and is not a precedent. No RLS is disabled, no role or grant is changed.
6. **Safety gates.** A Neon backup branch (`pre-wipe-2026-12-02`, no auto-delete) must exist first. A read-only dry run (`scripts/production/reset-to-three-owners-dry-run.ts`) must be reviewed. The executable script (`scripts/production/reset-to-two-owners-apply.ts`) is separate, reads the connection string from a hidden prompt, shows a plan, requires the typed phrase `WIPE <database>`, re-validates the data inside the write transaction, and rolls back on any failed check. The operator, not an agent, runs it. Runbook: `docs/runbooks/production-reset-to-owners.md`.
7. **R2.** Stored files (logos, documents, attachments) are deleted separately in Cloudflare by the operator, after the database reset, so no file is deleted while a row still points at it.
8. **Not decided here.** Nothing about the self-service signup (DEC-060) or any product behaviour changes.
9. **Follow-up gap found and repaired (2026-12-02).** The app shows an organisation to its owners only while it has at least one active legal entity, and the reset emptied `app.legal_entities`, so both owners saw "You don't have a workplace yet" and could not reach guided setup. The reset should have kept or recreated one legal entity. It was repaired with `scripts/production/add-first-legal-entity.ts`: one `INSERT` of the company's legal entity as `migration_owner`, only when the organisation has zero legal entities and zero stations, behind a typed `ADD <database>` confirmation. **That insert wrote directly to the table and so recorded no audit event;** this note is the record of it. No stations, users or other rows were touched.

## DEC-064 — Subscription tiers and operator controls for organisations (2026-12-05)

Date: 2026-12-05. Source: the project lead's SaaS direction ("tiers, prices to be set later, plus talk to sales"; review every signup; invoice by hand; Zimbabwe first). Builds on DEC-060 (signup).

1. **Tiers.** Four plan keys: `STARTER`, `GROWTH`, `GROUP`, `UNLIMITED`. Each limits the number of non-archived stations and of staff (active members plus pending invitations). The limits are **provisional defaults** in `src/modules/plans/tiers.ts` (Starter 1 station / 10 staff, Growth 5 / 50, Group 25 / 250, Unlimited none) and are awaiting the owner's confirmation; changing them is a one-file edit with no migration. **No prices are recorded anywhere**: invoicing is by hand and billing is a later decision.
2. **Who starts where.** Every organisation that existed before migration 0129 becomes `UNLIMITED`, so nothing the original customer does changes. Organisations created through self-service signup start on `STARTER` (set explicitly by the signup function; the column default stays `UNLIMITED` so no other path can silently create a limited organisation).
3. **Server-enforced.** Creating a station and inviting staff check the plan inside the tenant transaction, after locking the organisation row, so two simultaneous adds cannot both pass. An unreadable plan fails closed. The error text is plain language and points to "Contact us".
4. **Only the operator can change a plan.** A trigger refuses any `plan_key` change unless the database session is `migration_owner`; an owner cannot upgrade their own organisation.
5. **Suspend and restore.** Operator functions `platform.suspend_organisation` and `platform.restore_organisation` move the organisation's ACTIVE memberships to SUSPENDED (which the existing RLS and authority loader already treat as no access) and back. Restore re-activates only the memberships that suspension itself moved, never someone an owner had deactivated. No core RLS function is changed. Plan changes, suspensions and restorations are written to `platform.organisation_admin_log` (operator name, action, note). Runbook: `docs/runbooks/organisation-plans-and-suspension.md`.
6. **Not built, needs a decision.** A web admin console: it would need a platform-administrator identity, a new security surface outside tenant scope. For now the operator uses SQL as for approvals (DEC-060). Billing, payment provider, prices and legal terms are also not part of this decision. (The "Talk to sales" form was added 2026-12-06: see item 8.)
8. **"Talk to sales" (2026-12-06).** A public page `/contact-sales` (name, company, email, optional phone, rough station count, optional message; no account needed) is linked from the sign-up page. It posts to `/api/contact-sales`, which is rate limited per client and has a hidden bot-trap field, and stores the enquiry only through `app.submit_sales_enquiry` (migration 0130): the function re-checks every field, allows at most 3 enquiries per email and 100 in total per hour, and the web role cannot read, change or delete enquiries (Force RLS, migration-owner policy only). A visitor who hits a limit or the bot trap is told "received" and nothing is stored. If `SALES_NOTIFY_EMAIL` is set the operator is also emailed (best effort: a failed email never loses the enquiry). The operator reads and closes enquiries with `pnpm ops:sales`; `pnpm ops:organisations` lists every organisation with its plan, size and sign-up state. Tests: `src/modules/sales/commands.test.ts`, `tests/integration/sales-enquiries.test.ts`.
7. **Schema.** Migration 0129 (after 0128), additive: `app.tenants.plan_key`, the guard trigger, the signup function restated to set `STARTER`, `platform.organisation_admin_log`, `platform.organisation_suspended_memberships` and the three operator functions. Not applied to production.

**DEC-060 addendum (2026-12-06, project lead: "would want to send them an email automatically once approved").** Approval now has an operator script, `pnpm ops:decide-signup <tenant_id> APPROVED|REJECTED "<name>" "<note>"` (`scripts/decide-organisation-signup.ts`). It runs the same `platform.decide_organisation_signup`, then emails the owner "Your company is approved" with a sign-in link, through the existing Resend sender. The email carries no password or token: the owner sets their own email and password in Clerk's sign-up step, so there is nothing to send. A failed email never undoes the approval; the script reports it and the operator tells the owner. **Rejection also emails the owner (project lead, 2026-12-06)**, and the operator must give a reason (5 to 500 characters) which is stored as the decision note and sent word for word; a rejection without one is refused before anything is written. The rejection email has no sign-in link. The logic lives in `src/modules/signup/operator-decision.ts` and is covered by `tests/integration/operator-signup-decision.test.ts`. The web application still cannot approve anything.

## DEC-065 — Owners switch their own plan (2026-12-06)

Date: 2026-12-06. Source: the project lead ("is it possible for this to be self service where a customer can switch plans on his/her own"; answered "go ahead" to the recommended design). **Amends DEC-064 item 4** (only the operator changes a plan).

1. **Who and where.** The organisation's active owner (tenant-wide OWNER role, fresh identity check) uses Settings → Plan to see the current plan, usage and the three paid tiers, and to switch. `UNLIMITED` is never self-service, either as the target or as the starting plan: it stays an operator arrangement.
2. **Upgrades are immediate; invoicing stays by hand.** A bigger plan starts at once. Each change writes `PLAN_CHANGED_BY_OWNER` to `platform.organisation_admin_log` and emails the operator (`SALES_NOTIFY_EMAIL`, best effort). The operator lists un-invoiced changes with `pnpm ops:plans` and marks them with `pnpm ops:plans done <id> "<name>"`. Accepted risk: a customer can upgrade and not pay; the operator can still suspend.
3. **A smaller plan is refused while the organisation is over it**, with plain wording such as "You have 3 stations and Starter allows 1." Nothing is ever removed.
4. **Database enforcement.** The 0129 trigger still refuses any other `plan_key` change. The only customer path is `app.change_own_organisation_plan(text)` (migration 0132, SECURITY DEFINER): it takes the organisation and person from the verified session settings (never arguments), requires an active owner of an ACTIVE organisation, re-checks the limits, and is executable by `app_runtime` only. The tier limits are repeated in that function and must be kept in step with `src/modules/plans/tiers.ts`; `tests/integration/owner-plan-change.test.ts` covers each boundary.
5. **Not decided.** Prices, a payment provider and automatic billing (Stage 2) remain open.
6. **Not applied to production.** Migration 0132 needs a production run (the 0128 to 0131 script is pinned to those four files).


## DEC-066 — Release notes: drafts can wait for their S-ORD numbers (2026-12-08)

Date: 2026-12-08. Source: the client, through the team ("write several release notes, leave them hanging in the system, and come back later to put the S-ORD numbers or edit them; sometimes 10 or 20 hang at once"). Narrows DEC-059 (a note needs an S-ORD number on every line) to **issuing**, not saving. Nothing else in DEC-059, DEC-062 or DEC-063 changes.

1. **A draft may be saved with an empty S-ORD number on any line.** Everything else a draft needs stays as before (depot, truck, driver, a product and a quantity above zero on every line).
2. **A note cannot be issued while any line has no S-ORD number.** Refused in the issue command with a plain message ("The S-ORD number is missing for Unleaded Petrol"), and again by the database (migration 0133 trigger), so no other code path can issue an unfinished note. A number of spaces counts as empty. An issued note is unchanged: it still always carries every S-ORD number, and the freeze guard is untouched.
3. **No limit on hanging drafts.** The list always shows every draft (up to 500) however many newer notes exist; the 200 limit now trims only issued and cancelled notes. The old behaviour could push a long-waiting draft off the screen.
4. **What people see.** The S-ORD step says it can be left blank. The list marks each such draft "S-ORD number missing", offers a "Needs S-ORD" filter and a one-line count. The note page names the fuels that are missing, disables Issue, and has an "Add S-ORD numbers" button. A draft's PDF preview prints "(to be added)".
5. **Schema.** Migration 0133 (after 0132), additive: the lines text check no longer requires a non-empty S-ORD number, and `release_notes_issue_needs_sord` blocks a draft becoming issued while its current revision has an empty one. No existing note changes. Not applied to production.
6. **Removing a draft (project lead, 2026-12-08).** A draft that is no longer wanted can be removed from its page ("More" > "Remove draft…", with a confirmation). Anyone who may prepare drafts (`release_note.create`) may remove one; no new permission. Nothing is deleted: the draft moves to a `DISCARDED` state, leaves every list and cannot be opened, edited, issued or brought back. It never had a number, so no number is lost. An issued note can never be removed, only cancelled as before. Enforced by the database too (trigger `release_notes_discard_guard`) and recorded in the audit log (`RELEASE_NOTE.DRAFT_DISCARDED`) with who and when.
7. **The date on the note is the person's choice (project lead, 2026-12-08).** Issuing asks which date the note should carry: the date it was written, today, or any other date. The chosen date is the printed date and sets the numbering year, so a note issued in January can still be dated and numbered in December if the person chooses so. The date is checked as a real date and must not be after "valid until". The date is still fixed once the note is issued. Left unspecified by an older client, the draft's own date stays.
8. **Schema (addition).** Migration 0133 also adds `discarded_at` and `discarded_by`, the `DISCARDED` status, and the discard trigger; the numbered check now allows `DISCARDED` to have no number. Still additive, still not applied to production.

## DEC-067 — Owners and administrators can change the shifts of a live station (2026-12-09)

Date: 2026-12-09. Source: the project lead, after a "night shift 18:01 to 06:00" could not be added to a live station. Supersedes the line in the station-edit decision that kept an activated station's shift schedule refused.

1. **Who.** Only OWNER and ADMINISTRATOR (permission `shift.template.manage`, step-up, audit event per change). Supervisors cannot.
2. **When it takes effect.** Immediately.
3. **Adding or renaming a shift** is always allowed. Old days show the new name.
4. **Changing the times of a shift, or turning it off, is refused while a shift from it is still open** (anything not completed, cancelled or not operated), with a plain message. Shifts already worked keep their own recorded times.
5. **The last active shift cannot be turned off.**
6. **No overlap.** The setup wizard blocks a shift that overlaps another active shift (including across midnight) and suggests the previous shift's end as the next start (06:00 to 18:00, then 18:00). The database trigger from migration 0092 remains the final guard.
7. **No migration.** The refusal was in the command only; nothing in the schema changes.

## DEC-069 — English and Simplified Chinese (2026-12-31)

Date: 2026-12-31. Source: the project lead: the whole system switchable between English and Chinese from the top bar, and "when I switch to Chinese, I want everything to be Chinese". DEC-068 is taken by the platform console on `feat/platform-console`.

1. **Choice.** Per browser, in the cookie `shanda_locale`. English is the default. Simplified Chinese is an assumption, not yet confirmed.
2. **How text is translated.** The English text is the key (`src/platform/i18n`). A small JSX runtime translates it where React draws it; anything without a translation stays English. New screen text needs an entry in `zh.ts`.
3. **Downloads and emails.** PDF, Excel and CSV files, staff invitations and quotation or invoice emails use the language of the person who asked for them. Daily alert digests and sign-up decision emails stay English, because no language preference is stored.
4. **Not translated.** Names and descriptions people typed, product and company names, and reference codes.
5. **No schema, permission or auth change.**

## DEC-070 — NOIC memo (2027-01-01)

Date: 2027-01-01. Source: the project lead, with three sample memos: "add one more section under the releases section ... It's like a letter you send to an external ... capture the dates, quantities etc so that it can be included when one generates a report".

1. **What it is.** A letter asking NOIC to release fuel bought from suppliers, quoting their release references, kept beside release notes. Each row has date, supplier, release ref, fuel type, current balance, quantity requested (both in cubic metres) and location.
2. **It is a request, not a draw-down** (corrected after the client's explanation). The release ref and current balance are typed in; nothing is carried over from earlier memos.
3. **No signature or stamp**, and nothing posts to stock, cash, accounts or profit.
4. **Saved memos are not edited.** They can be cancelled with a reason, which needs the same permission and identity check as voiding a release note.
5. **Report.** "NOIC memos", a finance report with a total per fuel; cancelled memos are left out.
6. **Access.** The existing `release_note` permissions; no new permission. Migration 0136, additive.
7. **S-ORD numbers** (the client's explanation and NOIC sample replies, 2027-01-01). NOIC answers each memo line with an S-ORD number holding litres at a depot. It is recorded against the memo line, with depot, fuel and litres prefilled and editable, and NOIC's "External Document No." when written. Part replies are allowed: the line stays waiting for the rest. A recorded S-ORD is not edited, only cancelled, and only while no issued release note draws from it. A memo with a recorded reply cannot be cancelled.
8. **Draw-down.** A release note draws from an S-ORD by carrying its number. Litres left = litres on the S-ORD less litres on issued notes with that number, worked out and never stored. Issuing is refused when it would take more than is left, is another fuel, or is not in litres. Voiding a note gives the litres back. Drafts reserve nothing. A number that was never recorded can still be typed and is not checked, so older S-ORDs do not block notes.
9. **Depot fuel.** The Inventory pages show litres left by depot and fuel, beside and not added into tank figures. It is a count, not stock value, and posts nothing. Migration 0137, additive.

## DEC-071 — Documents start with the organisation's own name (2027-01-01)

Owner instruction: quotations, invoices, release notes and NOIC memos use what the system already knows about the organisation, and the company details can be changed when needed.

1. **Before details are saved**, documents print the legal entity's name and, when recorded, its registration reference, with the usual defaults (VAT label, 0% tax, QT/INV/RC prefixes, 30 days). Nothing is stored, so a change to the organisation shows through.
2. **Saved company details always win.** Address, phone, email, logo, tax numbers and bank details appear only once someone saves them; a staff member's contact details are never printed automatically.
3. **Replaces** the earlier rule that nothing could be issued until company details were saved. Issued documents still keep the details they were issued with. No migration.

## DEC-072 — Retail and Logistics in the menu (2027-01-02)

Client request, approved by the owner. Supersedes DEC-059 item 9 on where Release notes sits.

1. The Operations menu group is called **Retail**. Its entries are unchanged.
2. A new **Logistics** group follows Finance, with, in order: NOIC memo, S-ORD numbers, Release notes, Depots, trucks & drivers, Stamp & signatures. Each opens the matching tab of the Release notes screen. Release notes is no longer under Finance.
3. Stamp & signatures shows only to those who may manage it (the owner).
4. The phone bottom bar shows Today, Retail, Finance and Logistics.
5. Menu changes only: no change to data, permissions or addresses.
6. **Replaces** an earlier, unmerged version that had a single "Commercial Bulk" link.

## DEC-073 — Client feedback fixes: order size, saved lists, empty tanks, cancelling a delivery (2027-01-02)

From the client's first messages on the live system, approved by the owner. No migration.

1. **Purchase order litres** may be up to 100,000,000 (was 100,000).
2. **Saved lists.** The NOIC memo offers fuel suppliers only. A truck's transporter, and the truck on a delivery, are picked from saved lists, with a typed name still allowed.
3. **Empty tank.** Entering 0 litres in opening balances means the same as "None": nothing is recorded. The database does not accept an opening line of 0 litres, so an empty tank still shows as having no opening stock recorded; changing that needs a migration.
4. **Cancelling a delivery.** Owner and administrator only (`tenant.manage`, with a fresh identity check), with a reason kept in the audit log. Only a delivery that is not confirmed, has no active purchase-order link and has no loss claim that is approved or waiting for approval. The record is kept as `CANCELLED`, its note number is marked "(cancelled)" so it can be entered again, and it is hidden from the list unless the Cancelled filter is chosen. Confirmed deliveries cannot be cancelled.

## DEC-074 — Depot on purchase orders, transport charges, customer deliveries and logistics reports (2027-01-02)

From the client's messages on the live system, with the owner's answers of 2027-01-02. Migration 0138, additive.

1. **Depot on a purchase order** is optional and chosen each time, from Feruka, Msasa and the depots saved under Release notes.
2. **Transport price per litre** is typed by whoever records the load, because prices change. It is optional and can be entered or changed later, with each change audited. The charge is the litres **received** × the price, calculated and never stored (client, 2027-01-02: the transporter is paid on litres received; there is no choice of litres loaded). No currency is recorded with it.

   **Shorts / losses** (client, 2027-01-02) are an optional figure written by hand and taken off the transport charge; what to pay is the charge less shorts. Read as a money amount. Shorts need a price and cannot exceed the charge when they are saved. Nothing is posted, so a loss already taken off the transport bill through a loss claim (DEC-055) must not be entered again; the delivery screen says so.
3. **Customer deliveries** (fuel going straight from a depot to a customer) are recorded under Logistics with a destination the user chooses. They are kept apart from fuel deliveries: they never change tank stock, customer accounts or supplier balances. An S-ORD number on one is a reference only; release notes are what draw S-ORDs down.
4. A recorded customer delivery cannot be edited apart from litres delivered, price, shorts and a transporter that was left blank. A wrong one is cancelled (owner or administrator) and recorded again. Litres delivered cannot exceed litres loaded.

   A transport price always has a transporter. Where a fuel delivery records none, the name is kept with the price.
5. Recording and viewing use the release-note permissions (owner, administrator, finance). A transport price on a fuel delivery uses `inventory.delivery.manage`, so supervisors can enter it. Supervisors get no access to Logistics.
6. **Reports**, under a Logistics category: S-ORD numbers, release notes issued, transport charges, customer deliveries.

Not decided and not built: starting a fuel delivery from a release note, a standard price list per destination, and posting transport charges to accounts.

## DEC-075 — Production domain is shandafuel.com (2027-01-01)

Date: 2027-01-01. Source: the project lead: the app should run on `shandafuel.com` and not on `fuel.shandahr.com`.

1. **Production and owner handoff URL.** `https://shandafuel.com`. Replaces the URL in DEC-014; the rule of one production URL, never preview links, is unchanged.
2. **Old address.** `fuel.shandahr.com` stays attached and redirects, so earlier invitation and email links keep working.
3. **Sign-in.** Clerk's production domain is `shandafuel.com`, with the Frontend API proxied at `/api/clerk`.
4. **Email.** The sending domain is `mail.shandafuel.com`, set by `RESEND_FROM_EMAIL`.
5. **No schema, permission or RLS change.**
