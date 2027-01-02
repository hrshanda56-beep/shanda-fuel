## NOIC memo (DEC-070) — 2027-01-01 (branch `feat/noic-memo-release`, in review, not merged)

A NOIC memo tab under Release notes, a PDF of the letter, and a NOIC memos report. Then, after the client's explanation of the flow: S-ORD numbers recorded against memo lines, release notes limited to the litres left on them, and depot fuel shown on the Inventory pages (the later part is not committed; PR #374 does not include it). Migrations 0136 and 0137 are applied to local databases only. Both must be applied to production before this code is deployed. Older S-ORDs that have no memo here cannot be recorded, so their litres are neither checked nor shown. `feat/platform-console` was also recorded as using number 0136, so one of the two has to be renumbered.

## Live stations can change shifts (DEC-067) — 2026-12-09 (branch `ui/classy-ui`, uncommitted, not pushed)

Owners and administrators can add, rename and retime shifts on a live station; retiming or turning off is refused while a shift from it is open, and the last active shift cannot be turned off. Wizard blocks overlapping shifts. No migration. Tested on a local database only; production not contacted.

# Shanda Fuel — Current Status

## Depot, transport charges, customer deliveries, logistics reports (DEC-074) — 2027-01-02 (branch `feat/logistics-reports-and-transport`, PR #378, not merged)

Built on top of PR #377, merged 2027-01-02. **Migration 0138 is applied to local test databases only and must be applied to production before this code is deployed.** Also fixes the Chinese report filter button, which showed the category name in English. Checks: typecheck, lint, format, unit tests, production build and integration tests on a fresh local database pass (7 opt-in integration files skipped, not counted as passes). Checked in a local browser: purchase order with depot, transport price entered and changed, customer delivery, the four reports, 360px width, Chinese, and owner, finance and supervisor access. Playwright end-to-end tests have not run on this work. Chinese wording needs review by a native speaker.

Same day, from the client: transport is paid on litres received only (the "paid on" choice is gone) and a hand-written shorts / losses amount comes off the charge, on fuel and customer deliveries and in the transport report. Migration 0138 was edited in place for this, so a database that already ran the earlier copy needs its two tables changed or rebuilding. Typecheck, lint, format, unit tests, production build and integration tests on a fresh database pass (7 opt-in files skipped); changing transport on both delivery kinds, the new cost screen when recording a delivery, and the report checked in a local browser. Changing transport is now a guided flow on both screens, and recording a delivery asks cost on its own screen. The server refuses a delivery edit that would leave shorts above the charge or a price with no transporter, and refuses a fuel price save made from an out-of-date screen.

## Client feedback fixes and Logistics menu (DEC-072, DEC-073) — 2027-01-02 (branch `feat/retail-and-commercial-bulk`, PR #377, not merged, no migration)

## Production domain moved to shandafuel.com (DEC-075) — 2027-01-01

Operator-run cutover: Clerk production domain and DNS changed and verified, proxy set to `https://shandafuel.com/api/clerk`, `APP_URL` and the publishable key updated in Vercel with a redeploy, `fuel.shandahr.com` redirected, and `mail.shandafuel.com` verified in Resend. This entry records what the operator reported; it was not independently verified against production. **Not confirmed:** the signed-in smoke test on the new domain, and an email sent from the new address. The repository change is documentation, the sign-in `next` parsing base, a comment and test fixtures; no schema, RLS or auth-policy change. Entries below that name `fuel.shandahr.com` are history.

## Client feedback fixes and Logistics menu (DEC-072, DEC-073) — 2027-01-02 (branch `feat/retail-and-commercial-bulk`, PR #377, merged 2027-01-02, no migration)

Logistics menu, purchase orders up to 100,000,000 L, saved transporter and truck lists, 0 litres in opening balances, cancelling an unconfirmed delivery, Transporters page wording. This replaces the earlier "Commercial Bulk" version in PR #377. Checks: typecheck, lint, format, unit tests, production build and integration tests on a fresh local database pass; cancelling, the truck list and entering 0 litres checked in a local browser. Known limit: an empty tank still reads as "opening stock not recorded" (needs a migration). Playwright end-to-end tests run only in CI and have not run on this work. Not built: reports for logistics (next), depot on purchase orders, delivery destination and transport charges (need client answers and migrations).

## English and Chinese (DEC-069) — 2027-01-01 (branch `bi-lingual`, uncommitted, not pushed, no migration)

Language button in the top bar and on signed-out screens; screens, tab titles, downloads and emails sent by a person in Simplified Chinese. Checks: typecheck, lint, format, 3,094 unit tests (388 files) and production build pass. In the local app, buttons and wizards were opened in Chinese as owner, finance, supervisor and attendant (without finishing any action), and pages were crawled in light and dark at 1440px and 360px with no sideways overflow. Report CSV, Excel and PDF, invoice, quotation, release-note and ZERA files and the invitation email were generated directly from their builders, because the local sign-in cannot pass the step-up check on the download routes. **Not run:** integration, E2E and accessibility suites; no email was sent. UI lock manifest re-baselined. Translation needs review by a native speaker.

## Continue moves on at once — 2026-12-11 (branch `instant-continue`, from `main` d135de89, no migration)

Asked by the owner: pressing Continue must show the next step immediately, everywhere. The shift figures used to save the whole sheet (six commands, then two reads, one after another) before showing the next question; now the next question shows at once (about 0.1 s locally, was 0.35–0.46 s locally and several seconds in production) and the save runs behind it through `src/design-system/save-queue.ts`, sending only the parts that changed. Tank dips are saved the same way. A refused save brings the person back to that question with the reason; a sheet changed elsewhere is still refused and reloaded, never overwritten; Submit and leaving wait for the saves first. The ZERA return fetches the month's figures as soon as the month and station are chosen. Background requests carry `x-behind-screen` and show no busy cursor. Every other wizard already moved between questions without the server; final Submit/Confirm/Save buttons still wait for the server's answer by design. UI lock manifest re-baselined with the owner's request. Checked on a copy of the local TEI demo database (all the way to Submit, a refused dip, and a sheet changed on another device). No schema, RLS or auth change.

## Signup rollout and smoothness pass — 2026-12-07 (branch `feat/saas-signup`, uncommitted)

- **Released:** PR #347 merged to `main` as `b673d7e4f22d276ce3a6c881e7dddc7eb6df0e6c`; migration 0132 (owner plan switching, DEC-065) applied to production. The Vercel deploy result and the live Plan-tab Clerk step-up are **not verified** yet.
- **Approved by the operator:** two pending signups (test 1, Triumph Energy Investments). No email was sent (no `RESEND_API_KEY`), so the Triumph owner must be told by hand. **The decision records carry placeholder deciding-person names** ("Your Real Name", "Your Actual Name"); a decision can be made once, so correcting them needs a separate reviewed change.
- **Sign-up polish (UI only, no schema/auth change):** "Step N of 3" on the form, a waiting page that refreshes itself every 30 s while visible and opens the app on approval, a plain "what happens next" list, and a contact link on the waiting and rejected pages.
- **Open: new organisations see "No stations are available" in Settings → Stations.** Code review found no `ONBOARDING` filter on the main path (`src/modules/context/queries.ts` includes it; a new regression test proves an OWNER sees the `MAIN` station while it is `ONBOARDING`). The one place that does filter `ACTIVE` only is migration 0034's navigation snapshot, used only when `CONSOLIDATED_CONTEXT_READS=1`. Not yet known: that variable's production value and the real data. Run `pnpm ops:diagnose-stations <tenant_id>` (read-only, migration-owner connection typed at a hidden prompt). If the flag is on, a small migration is needed: written 2026-12-10 as 0135 (branch `speed`), not applied to production.
- **Not done:** show the rejection reason to the rejected owner (needs a DB function change), approval/rejection emails (needs Resend), waiting-page contact details and response time (needs the operator's choice).

## Subscription tiers and operator controls (DEC-064) — 2026-12-05 (branch `feat/saas-signup`, migration 0129, uncommitted, not pushed)

Four plan keys with server-enforced station and staff limits (provisional numbers in `src/modules/plans/tiers.ts`, no prices), plan stored on `app.tenants.plan_key` (existing organisations `UNLIMITED`, new ones `STARTER`, only the operator can change it), and operator SQL functions to set a plan, suspend and restore an organisation, with an operator log. Runbook: `organisation-plans-and-suspension.md`. **Added 2026-12-06 (migration 0130, uncommitted):** the public "Talk to sales" form at `/contact-sales` (stored by a checked database function, flood limited, optional operator email via `SALES_NOTIFY_EMAIL`), plus `pnpm ops:organisations` and `pnpm ops:sales` for the operator (DEC-064 item 8). **Added 2026-12-06 (migration 0131, uncommitted):** a suspended organisation can no longer gain new working access (an invitation accepted after suspension stays blocked until restore). **Not built:** a web admin console (needs a platform-administrator identity decision), billing, prices, legal terms. **Migration 0132 (owner self-service plan switching, DEC-065) was applied to production on 2026-12-06 from commit `9cc54f87` (117 migration rows, post-check all PASS); the web release containing the Plan tab is not yet merged or deployed.** **Added 2026-12-07 (migration 0133, uncommitted, not applied to production):** a release note can be saved as a draft with a blank S-ORD number (only that field is relaxed); it cannot be issued until every product has one, enforced in the command and in the database state guard, and the list shows "S-ORD missing" with a "Needs S-ORD" filter.

## Self-service signup (DEC-060) — 2026-12-05 (branch `feat/saas-signup`, migration 0128, uncommitted, not pushed)

A person with a Clerk-verified email can create a company at `/signup`; it is held PENDING (no access under RLS) until the operator approves it in SQL (`platform.decide_organisation_signup`, runbook `self-service-signup-approval.md`). Sign-up asks for the company, the first station's name and the owner's name; approval creates the legal entity and that station so the owner lands on a working Today screen (DEC-060 item 9; checked in a real browser against the local database 2026-12-05). Renumbered from 0126 to 0128 after rebasing on main (0126/0127 belong to release notes). Checked locally against a throwaway PostgreSQL 18 with all 113 migrations: typecheck, lint on the signup files, `db:check`, 2719 unit tests, signup integration tests (10, including two approved organisations with real stations that cannot read, edit or plant rows in each other), and the full integration suite earlier (686 passed, 45 intentional opt-in skips, not counted as passes). **Not done:** BotID (DEC-060 corrected: rate limit + pending state only), what a rejected owner may do, `/login` routing of pending owners (blocked by the `/workplace` UI lock), Clerk dashboard sign-up settings, legal terms/privacy, tiers and limits, Talk to sales, admin console, billing. Migration 0128 is applied nowhere real; production not contacted.

## Release notes: four signatures (DEC-063) — 2026-12-03 (branch `feat/1st-live`, migration 0127, uncommitted, not pushed)

A release note can now carry up to four signatures (the live app still shows one signer field because round 2 is not deployed yet). The wizard's signer step adds and removes signature rows; the PDF prints them two per row; each non-owner signer approves their own from their own login, as in DEC-062. Migration 0127 adds the slot 3 and 4 columns and restates the freeze guard; it is applied to local databases only and must run in production right after 0126. The production dry-run script now applies 0126 then 0127. Checked locally: typecheck, lint, release-notes unit tests, release-notes integration tests (including a four-signer test) against a local PostgreSQL. Not checked: a real two-login Clerk step-up flow and the PDF as the client sees it in a viewer.

## Release notes round 2 (DEC-062) — 2026-12-02 (branch `feat/1st-live`, migration 0126, uncommitted, not pushed)

Reworked from the client's WhatsApp feedback: "Release to" is now the depot (saved list, Msasa and Feruka one-tap seed, typed "Other"), with an Attention line (default in setup, editable per note); the buyer block, total line and driver-received block are gone from the PDF; a per-note letterhead tick and a board-members footer band (frozen at issue); a contact number under each signature; and up to two signatures, each applied only after that signer approves it in their own login (owner needs no approval; an edit clears approvals). Validated locally: `pnpm typecheck`, `pnpm lint` (0 errors), `pnpm vitest run` (all pass, UI-lock manifest re-baselined), and `tests/integration/release-notes.test.ts` plus `db.smoke.test.ts` (26 pass) against a throwaway local PostgreSQL 18 with 0126 applied. Not done: browser check at phone width, applying 0126 anywhere real, commit. `feat/saas-signup` also holds an uncommitted 0126: whichever lands second must renumber. The "signatures not appearing" report: a draft has no signature until issue (it now says "Signature added when issued"), and a hand-signed note prints a blank line by design; no fault was found in the stored-signature path (the screen re-encodes every picture to RGB JPEG; only a non-RGB JPEG sent straight to the API would be dropped from the PDF).

## Release notes (DEC-059) — 2026-11-30 (branch `feat/release-notes`, from `main` 32643fde, migration 0125, committed locally, not pushed)

The owner asked for a second document, like a quote or invoice, called a Release Note: the paper a depot needs to release fuel onto a named truck. Built as a standalone module (`src/modules/release-notes`, page `/release-notes`, new "Release notes" item in the Finance group): letterhead, depot, buyer, the company's release-order number, one to twelve lines of product + S-ORD number + quantity (exact three-decimal litres), truck, trailer, transporter and driver, notes, and a signature and stamp area. Numbers are gap-free per company and year (`RN-2026-0001`); an issued note is frozen by the database and can only be cancelled with a reason. Trucks and drivers are saved in a register and picked or added automatically from a note. The stamp and stored signatures are the owner's to load (`release_note.authority.manage`, fresh identity check each time); putting them on a note at issue needs `release_note.sign` (owner and administrator); a note can always be signed by hand. The PDF is drawn by the same hand-written writer (logo, signature and stamp as JPEGs); pictures never reach the screens or the audit log.

Checked: unit tests (domain, PDF, permissions, navigation), 18 integration tests on a throwaway local PostgreSQL 18 (permissions, owner-only stamp, step-up, automatic truck and driver saving, revisions, gap-free concurrent numbering, freeze guard, idempotency, signatures and stamp copied at issue, cancel, tenant isolation, PDF and audit trail), the sales documents integration test (unchanged, still green), type check, lint and format. **Not done:** a browser run of the new screens (no Clerk test keys here), email sending, linking to customer accounts or deliveries, the depot loading-order compartment breakdown. The UI-lock manifest was re-baselined for the navigation files and the new screens. Migration 0125 has only been applied to a local throwaway database; the real-database apply still needs its own explicit go-ahead. The answers to the clarifying questions are the recommended defaults in DEC-059, approved by the project lead on 2026-11-30; applying 0125 to a real database is still a separate explicit step.

## Several tanks of one fuel, one cost pool (#314, DEC-058) — 2026-11-26 (branch `feat/one-cost-pool-314`, migration 0124, uncommitted, not pushed)

A station can now have more than one tank of a fuel. The tanks share one cost pool and one price per fuel: a sale has no source tank, so one tank can be empty while another holds fuel. Built: `app.tanks.cost_pool_tank_id`; cost streams, stock-below-zero checks (DB trigger and app replay), capacity, the day's stock check and the readers all work per pool; pooled tanks show as one row or card in reports. Validated: full integration suite on a clean database (629 passed, 45 intentional skips, 0 failed), 2610 unit tests, typecheck, lint and prettier clean, plus a new two-tank test file. Not done: UI polish for multi-tank screens (needs owner review); production has not been contacted and 0124 is applied nowhere but local test databases.

## Daily operations wizard, part 1: one next step, opening readings, change a price (#253) — 2026-11-21 (branch `feat/daily-ops-wizard-253`, from `main` ff83c5ba, uncommitted)

First slice of Phase 6. (1) **One next step on the home screen.** For anyone who runs the shift
(`canRunShift`), the page no longer offers the same jobs twice: the day card's "Open business day"
button, the empty Shifts card's shift picker with "Open shift", the "open the next shift" picker and
the per-row "Start shift" button are gone. The "Quick actions" card (`next-step.ts`, unchanged) is the
one button: "Open Day Shift" also opens the business day, then the card moves through the figures,
closing the shift and closing the day as before. People who cannot run a shift (finance) keep the
controls they had. The per-row "Close Shift" for several open shifts stays. (2) **Opening readings are
a wizard** (`opening-readings-entry.tsx`, rules in `opening-readings-wizard.ts`, tested): one pump
meter per screen, starting from the last closing reading on record, a check screen with a Change
button on each reading, then the same save as before (`SaveMeterReadings`, same idempotency and
messages). Answers survive a reload and are offered back ("Continue where I was"). A fuel with no
selling price is flagged on the check screen and still blocks saving. (3) **"Change a price" on the
home screen** opens Settings > Stations > this station straight in the price wizard (a choice of fuel
first when there is more than one): `/settings?tab=stations&setup=<station>&focus=prices`. The change
joins that page's waiting list and is reviewed and saved once with the identity check, as everywhere
else. Checks: typecheck, lint, prettier, the full unit suite (328 files, 2,547 tests; new: 9 for the
readings rules); live on a scratch copy of the local database (nothing written to the demo
database): one "Open Day Shift" button and no "Open business day" button, the day and shift opening
together, the readings wizard at 390 and 1280 px (empty, negative and non-numeric readings refused,
Back keeps answers, Change from the check screen returns to it, no sideways scroll, light and dark),
and the price link into the price wizard; "Save opening readings" was pressed for real and the
rows were saved, after which the card read "Continue entering the figures". Not run: the Playwright
specs (need Clerk secrets).

**Part 2b: calmer figures screens (2026-11-22, uncommitted, branch `verification`).** The figures wizard now works for the owner and managers too on any draft or returned shift (the review page used to show the stepped overview). Every screen was thinned: no side totals panel, no "Saved" banners or pills, a thin progress bar instead of "Step 3 of 17", and small faint italic hints. Payments ask cash and card on their own screens (empty means none), then "Did customers pay any other way?" (one tap; customer or staff-fuel ways ask who first). An expense is three short questions (what for, how much, how paid). The cursor starts in the box and Enter moves on. The one-line sales and cash differences show on the cash and final screens only. UI-lock manifest re-baselined for the touched shared files with the owner's request. Not yet done: the same thinning for the opening-readings wizard and the other wizards. The thin progress bar and the faint italic hint are now the default on every wizard (WizardStep/WizardHeading `calm` defaults to true; `calm={false}` restores "Step X of Y"). The opening-readings screens press Enter to continue and start in the box, and the longest hints across the other wizards were shortened. Daily wizards restructured to one question per screen: cash handover (should-be and counted are separate screens), new expense (kind, what for, amount, date, how paid, extras) and record delivery (note number, note quantity, arrival time are separate screens). WizardStep now starts in the first box and Enter does what Continue does (a screen can opt out with `data-no-enter`). The add-customer, add-supplier and purchase-order wizards are also split (phone, credit days, supplier code and registration reference, agreed price, order date and expected date each get a screen). The cash handover page shows only the wizard, with one link to what is waiting to be accepted.

**Part 2: the figures, one question per screen (#253, branch `feat/daily-ops-figures-253`, on top of
part 1).** The supervisor entering a shift's figures (role `SUPERVISOR`, record still editable) now
gets a wizard in place of the seven stepped cards; managers reviewing or approving, and any
submitted or locked record, keep the stepped overview exactly as it was (every figure still visible,
Return and Approve untouched). Order, as the form: who worked (and, when there are any, who covered
from another station); one pump meter per screen with litres, price and sales value live under the
box; payments one line per screen (pick the way, then amount, customer or recipient where the
method needs one) followed by "Did customers pay another way?"; expenses the same way; the cash
count with expected cash, payouts and difference beside it; one tank per screen (the dip must be
saved before moving on, because the server refuses a submit without a dip for every tank, and
"A dip recorded for every tank" is now on the checklist); one question per difference that needs
explaining; then a last screen with the checklist, photos and papers, Save now and Submit for review.
The "This shift" totals stay on every screen. Rules (order, resume, checks) are plain functions in
`figures-wizard.ts` (19 tests); screens in `figures-screens.tsx`; the page logic in
`daily-operations-workspace.tsx`. Every question saves the draft when something changed, with the same
versioned, idempotent commands as before; the address keeps `?screen=` so a refresh stays put;
without it the page lands on the first unanswered question (who worked, a pump with no closing
reading, a payment with no amount, cash not counted, a tank with no dip, an unexplained
difference). Closing readings are checked exactly (no floating point) against the opening reading;
cash of 0 is a valid answer. The "Saved" pop-up no longer appears for each automatic save (the
`x-own-confirmation` header the tank dips already sent is now honoured). Checks: typecheck, lint,
prettier, full unit suite (329 files, 2,568 tests); live on a scratch copy of the local database at
390 px: team, both pumps (empty, too-low and valid readings), payment line (empty then valid), "no
more", no expenses, cash (empty then valid), two tank dips (skipping refused), both explanations, the
checklist, reload on the last screen staying put, resume landing on the first undipped tank, and
Submit for review accepted by the server (then the stepped overview shows the submitted record). Not
run: the Playwright specs (need Clerk secrets). At 1280 px in dark mode only the cash, payments and
last screens were looked at (no sideways scroll; the card keeps its whole corner there, since its own
buttons sit inside it); light mode at 1280 px and the other screens at that size were not. Not done: editing a payment or expense line after leaving its screen
other than by going Back to it; the opening-reading correction was kept on the pump screens but not
exercised live.

**Phase 7 close-out (21 Nov 2026): Phase 6 is merged** (#269, #270, #271), and a verification pass was
done on a throwaway local copy of the database (no production contact). Passed live: manager overview for
submitted, approved and locked records; Return (record goes to RETURNED) and re-submit (reason cleared);
Approve reaches the server and stops at the by-design identity check (not passed here, the dev login cannot
do it); the opening-reading correction end to end (audit shows from, to and reason); all 14 wizard screens at
phone and desktop, light and dark (no sideways scroll, no tiny text, no error pages); owner, supervisor,
attendant and finance landing pages at phone and desktop; unit suite 2,568 of 2,568. One defect found and
fixed in #271: the manager's return reason was stored but never shown to the supervisor.
Seen and left alone: the "Save dip" button is under 36 px tall (existing design); the My Shift page has two
h1 headings for owner and finance (before Phase 6); the home card showed a "Pending Approval" pill on a draft
(not investigated). **Still unproven:** the Playwright specs (need Clerk secrets), Approve past the identity
check, the deployed site, and the owner's review. Open: #259 further slices (turning on
`CONSOLIDATED_CONTEXT_READS` is the owner's call) and the dark-lettering logo (#257). Production migrations
0117, 0118 and 0119 were applied by the owner on 2026-11-21 and verified (104 migrations; see the release
record in `docs/runbooks/v1-migration-and-release.md`). The live smoke test is still to be done.

**Phase 7 hardening pass (21 Nov 2026, local scratch database, no production contact).** Production
migrations 0117 to 0119 have since been applied and verified (see the runbook record, PR #273).
Accessibility: an axe crawl of 22 owner pages plus the supervisor, attendant and finance landing pages, at
phone and desktop, light and dark, found three real defects (Profit Month tab had no panel; two Expenses
buttons and the Settings "Edit details" button had spoken names that did not start with their visible
text); all fixed in #275, re-crawl shows no serious or critical finding and no sideways scroll anywhere.
Left open (minor): a few empty/error cards put a level-3 title directly under the page title. CI runs the
Playwright specs with real sign-in, so #274 caught three sidebar specs that treated Reports as one link;
they were updated. #273, #274 and #275 are merged (21 Nov 2026).

**Phase 7 close-out checks (21 Nov 2026, local scratch database, no production contact).** Full unit suite:
329 files, 2,568 tests passed. Weak network, in a browser against the dev server: a reload while offline
shows the browser's own error and the page recovers cleanly when the connection returns; with 1.5 s added
to every request My Shift and Daily Operations still load fully with no page errors; with every browser API
call answered 503 the server-drawn pages still show their data. Saving while offline and replaying the save
is now also proven in a browser: on Daily Operations an edit made offline is kept on the device ("saved on
this device, waiting to be sent", with Send Now and Throw Away), replays to the server when the connection
returns, and the queue empties; on My Shift an offline reading says "Nothing was recorded", keeps the confirm
button, saves on retry and is still there after a reload. A final axe crawl of 58 page and screen-size
combinations on the merged code found only the known moderate heading-order item. The attendant My Shift screen has no axe
violations and no sideways scroll for an attendant who has a station assignment (the local attendant1 login
has none, so it shows "Access restricted", which is scratch data, not a defect).
**Not measured:** page timings. A local production build deliberately refuses the dev sign-in, so
authenticated pages cannot be timed that way; the staging performance runbook is the way to get real
figures. **Not proven here:** tenant-isolation and database integration tests (run by CI, which passed on
all three PRs), Neon backup and point-in-time restore, the observability and rate-limit evidence exceptions
(section 12 and 13, vendor plan), the deployed site, the operator's smoke test of the production features, and
the owner's review.

## ZERA monthly return (#258) — 2026-11-21 (branch `feat/zera-return-258`, on top of `feat/side-panels-to-wizards-252`, uncommitted)

Phase 5 of the owner feedback round. **Reports > Inventory > ZERA Monthly Return** works out the
regulator's monthly return for one station and asks only what it cannot know, one question per screen
(`/reports/zera-return`; the wizard is `reporting/zera/ui/zera-return-wizard.tsx`, its rules are pure and
tested in `zera-return.ts` and `zera-wizard-checks.ts`).

- **Figures.** Supplied = confirmed deliveries by station business date; sold = meter litres on approved,
  posted or locked reconciliations. D50 goes to Diesel 50ppm; petrol and blends to Petrol; plain diesel,
  gas and other products are listed in the notes only; a product with no fuel type blocks saving; kilograms
  are never added to litres. `0` when nothing moved; `m` for both sold boxes when any past day of the
  month has no approved report (the days are listed in the notes). One blend percentage in use is taken as
  it is; none or several is asked, and `0` is written when no petrol moved.
- **Rounding is ZERA's own rule** (printed on the form): whole litres, rounded to the nearest litre
  (203 401.56 becomes 203 402). Quantities are summed exactly (integers scaled by 10^6) and rounded once, on
  the total, never per delivery. **An exact half litre rounds up** (0.5 becomes 1): the owner found that
  ZERA does not accept a figure ending in .5, so every figure is a whole litre (2026-11-21). Stored
  quantities with more than six decimal places are refused rather than cut.
- **Answers** are the form's fourteen questions in its own order, including the representative's email.
  Licence details (name on the licence, number, ownership COCO/CODO/DODO, province, representative name,
  phone, email) live on the station (migration 0118, six plus one nullable columns with checks) and are
  asked once, then kept.
- **Saved returns** (migration 0119, `app.zera_returns`): each save is a new version holding the answers as
  they were; the application role can read and add rows but never change or delete them (row-level
  security forced). A later correction to a delivery or report does not change a saved return.
- **Who can see it.** Reading, saving, listing and downloading all need `report.view`, checked at the
  station. Nobody without it can see a return or its downloads, and another organisation cannot reach it.
  Saving runs through the audited, idempotent inventory command path (`REPORT.ZERA_RETURN_SAVED`); the
  server works the figures out again from the database and ignores any figures from the browser.
- **Downloads** (`/api/reports/zera/download`): CSV or a PDF made by the existing PDF writer, from a saved
  version only. They need a fresh identity check and are written to the signed audit log
  (`REPORT.EXPORTED`) in the same transaction as the read. CSV cells that would run as spreadsheet
  formulas are defused; phone numbers keep their leading +.
- **Also enforced on the server:** a month that has not finished cannot be saved; two saves of one month at
  the same moment take turns (an advisory lock) so each gets its own version number.
- **No fuel type.** The blocker screen links to the station's page under Settings, and says the path: open
  the fuel, Yes Change It, The fuel itself, Change the type of fuel (walked on the live dev server).
- **Checks run:** 31 unit tests for the figures and wizard rules (including exact halves rounding up);
  17 integration tests on a freshly migrated database (`tests/integration/zera-return.test.ts`: nearest-litre
  rounding of 1000.4 + 500.4 = 1501, no fuel type, ethanol, validation, versions, idempotent retry,
  simultaneous saves, unfinished month refused, saved return unchanged after later books change, PDF and
  audit event, role matrix, other organisation, supervisor's other station, application-role privileges,
  **sold litres from reconciliations in every state** (pending and draft days are not counted, so the
  figure is `m` until every day is approved, then 1299.5 becomes 1300), and **row-level security as the
  real `app_runtime` role** (own organisation sees its returns, another sees none, no context sees none,
  update and delete refused)); 5 browser tests (`tests/e2e/zera-return-wizard.spec.ts`, phone width, axe
  clean); a live walk against the seeded local database as the application role, which matched
  hand-computed litres. The reconciliation fixture writes end states with database triggers off for that
  one connection (the real commands are guarded and need lineage); the ZERA code under test runs normally.
- **Licence details** are asked, and can be changed at any time, inside the ZERA wizard (every answer has a
  Change button on the check screen) and are kept on the station. The edit-station wizard does not ask them
  too, on purpose: one place to change them.
- **Due date.** The check screen shows ZERA's own sentence from the form, word for word ("Complete the
  return as at the end of each month and send it to ZERA by the 3rd (section 43 of the Petroleum Act and
  the licence conditions)."), and works out no date of its own. The form also says "on or before the 3rd of
  every second month" in another place; the screen uses only the section-43 sentence above.
- **Still open.** Migrations 0118 and 0119
  are applied only to local throwaway databases (production migrations are the owner's, done at the very
  end); the numbers and the UI-lock manifest may shift once #266 and #267 merge. Nothing was run against
  production.


## Side panels retired (#252) — 2026-11-21 (branch `feat/side-panels-to-wizards-252`, on top of `feat/fuel-change-wizard-249`, uncommitted)

Phase 4 of the owner feedback round. **No screen opens a side panel any more.** Every job that used
one is now a page guide (`Modal presentation="page"`: one question per screen, pick-lists first, a
check screen with Change buttons, then the save), or a page view. A new unit test
(`design-system/no-side-panels.test.ts`) fails if a `presentation="side"` is added again; the `side`
presentation stays in the design system only so its styles do not disappear.

- **Settings > Payments.** Bank balance: station (skipped with one station) → balance → date → check
  (`setup/ui/bank-balance-wizard.tsx`, checks in `payment-checks.ts`). The page-wide station box is gone.
- **Settings > Reminders.** The four settings are listed; "Change reminders" asks about one at a time
  with the usual choices (3 / 7 / 14 / 30 days and so on, or "Another number")
  (`setup/ui/alert-settings-wizard.tsx`, `alert-settings-checks.ts`).
- **Finance > Staff Fuel Benefit.** "Add a staff member" is a guide: which staff member → the usual
  US$60 a month or their own → check; the identity check still comes first on save
  (`customers/ui/staff-benefit-wizard.tsx`, `staff-benefit-checks.ts`).
- **Finance > Customers > Account Controls.** "Change credit limit" (limit → approver → reason → check)
  and "Add details to this transaction" (station if not known → vehicle → driver → voucher → approver,
  each skippable, → check) are guides (`customers/ui/account-controls-wizards.tsx`,
  `account-controls-checks.ts`).
- **Suppliers > Purchase Orders > Settings.** Company and per-supplier rules are one rule per screen
  with "No difference allowed / Up to 0.5% / Up to 1% / Another amount"; a supplier can pick "Same as
  the company" on any rule. Someone who may look but not change sees the same screens as a read-only
  summary (`purchasing/ui/policy-wizard.tsx`, `policy-wizard-checks.ts`).
- **Settings > Organisation.** Edit company and Edit station are guides. "Edit details" under
  "Quotations and invoices" opens the company-details guide in place for that company (reads
  `GET /api/sales-documents/profile`, new, same permission as the quotations page) instead of
  jumping to `/sales-documents?company=1`; one row per company when there are several.
- **Settings > Staff.** "Edit access" (role → where they work → check) is a guide, and a staff member's
  own screen is a page view. Leaving the person's page before the access guide opens keeps it to one
  page at a time (`settings/ui/staff-access-wizard.tsx`).
- **Finance > Cash & Banking.** Collect cash, Receive cash, Bank cash and Confirm deposits are guides;
  Bank cash's cash lines repeat ("Add more cash to this deposit?"), and "Bank it" on a row starts
  with the cash and its amount chosen. The history drill-in is a page view. The "Discard what you have
  entered?" box is gone with the sheet (Back and Cancel do that now) (`cash/ui/cash-sheet-wizards.tsx`,
  `cash/cash-sheet-checks.ts`; amounts are compared as exact decimals).
- **Finance > Provider Payouts.** "Match a payment": payout → payment → amount → check; a single payout
  or payment is not asked about (`settlements/ui/match-wizard.tsx`, `settlements/match-checks.ts`).
- **Finance > Expenses.** Manage categories: the list, then add a kind (name → fixed monthly cost?
  → check), back on the updated list. Approval limits: the card is gone and an "Approval limits"
  button sits beside "Manage categories"; each limit is a screen with usual choices
  (`expenses/ui/expense-setup-wizards.tsx`, `expense-setup-checks.ts`). The "Enter an expense / Add
  a regular cost" choice was already the first screen of the guide.
- **Not changed.** Nothing about what is saved, who may do it, the identity checks or the commands
  and their idempotency keys. No schema or migration. The read-only purchasing tabs (Not Invoiced Yet,
  Invoice Checks) keep their lists; they only follow the shared tab style (#254). Categories can still
  only be added, not renamed or hidden, because there is no command for that.
- **One behaviour change found while testing.** In Cash & Banking, when the server refuses a save with
  a reason (a 400, for example "Attach the deposit slip before confirming this deposit with the
  bank."), that reason is now shown on the check screen instead of "Some of the details are not
  right", which a guide with no single field to point at made unhelpful. The save is still refused and
  the person stays on the check screen with their answers.
- **Checks (local).** Typecheck, lint (0 errors, 1 existing warning), format, production build, 319 unit
  files (2,478 tests), UI-lock manifest regenerated (DEC-056).
  - Browser: new `side-panel-wizards.spec.ts` (16 tests, development page
    `/dev-preview/panel-wizards`) drives bank balance, staff benefit, credit limit, transaction
    details, expense categories and limits, purchase-order settings (company, supplier, view-only),
    Edit company, Edit station and staff access: question order, a wrong or empty answer stays on its
    screen with a plain message, Change returns to the check screen, the exact payload saved, and
    phone/tablet/desktop width and accessibility on the first screens. Updated: `cash-workspace` (13),
    `provider-settlements`, `v1-panels`, `acceptance-quality`. These five files: 51 pass.
  - Real round trips (nothing mocked; a seeded throwaway TEI Oils copy, row-level security on, dev
    identity check granted): reminders, bank balance, Edit company, Edit station, staff access, staff
    benefit, credit limit, approval limits, expense category, purchase-order settings, receive cash and
    bank cash all saved through the real commands. Not exercisable with that data: Collect cash (no
    approved shift cash left), Match a payment (no provider statement), transaction details (no
    account-sale entries); those are covered by the browser specs above.
  - Not run here: `settings.spec` and `staff-management.spec` need real Clerk test users
    (`E2E_CLERK_USERS`), which only CI has. `accessibility.spec` (design-system reference page, four
    tests) fails here; nothing under `src/design-system` or its pages changed in this work, so it is not
    caused by it, but it was not re-run on a clean checkout.



## Station page, opening balances and Readiness (rest of #250, #251) — 2026-11-20 (branch `feat/fuel-change-wizard-249`, on top of the fuel wizard work, uncommitted)

Finishes Phase 3 of the owner feedback round. **The editing screen is gone.** The station page
(`setup/ui/station-detail.tsx`) is now the only station screen: the "Fuels" cards, then "The whole
station", with no "Change setup / Done changing / Continue setup" button. Every job the old screen
did now has a wizard (one question per screen, pick-lists first, a check screen, then "Do you want to
change something else?"), and every change still joins the one waiting-changes list that is reviewed
and saved once with one identity check (`StationStaging`).

- **Where each old job went.** Add a fuel (`AddFuelWizard`), and for one fuel the new "The fuel
  itself" option under "What do you want to change?": rename, change the type (incl. blend), change
  how it is measured, hide, show again (also "Show again" on the Fuels card for hidden fuels), delete
  an unused fuel (`FuelEditWizard`). Shifts: add, change or remove (`ShiftsWizard`). Who is in charge
  (`InChargeWizard`, with "Go to Staff" when nobody can be chosen). The new-station guide
  (`NewStationGuide`) still shows for a station with no fuel. The blocked-shift-close arrival
  (`focus=meter-start`) opens the pumps wizard on the meter day. Rules are in `setup/station-wizards.ts`
  (tested); screens in `setup/ui/station-wizards.tsx`; the page that hosts them is `StationWizardPage`
  in `guided-setup-panel.tsx` (that file went from about 2,800 to about 700 lines: the stacked forms,
  `GuideSteps`, the supervisor card with its move/remove actions, and the standalone setup page are
  deleted; moving or removing a person from a station is done under Staff).
- **Opening balances wizard** (`opening-balances/wizard.ts` rules, `ui/opening-wizard.tsx`): "Do you
  want to add the opening balances now?" was removed (the person has already chosen to enter them);
  it opens on the day, then the fuel in each tank (litres, and an optional value), cash at each cash
  location, each bank account, customers who owe (amount and optional due day on one screen), unpaid
  supplier invoices (number, amount, optional due day on one screen); each skippable with "None" or
  "No customer owes money" / "No unpaid invoices" / "No, that is all"; a check screen in plain
  words; then "Save and approve" saves **the same draft batch the spreadsheet import makes**
  (preview, create, approve, each with the same identity check; "Save as a draft only" stops
  before approving) and the only remaining step is the deliberate lock with its tick-box, the answers being turned into the same CSV the import reads (a test parses
  it with the real parser). The spreadsheet import page stays for bulk use. New read-only lookup
  `GET /api/opening-balances?tenantId=…&optionsFor=<stationId>` (`getOpeningBalanceOptionsFromRequest`,
  same permission as the import; no schema change, no migration). Items that already have an opening
  figure are not asked again; bank, customer and supplier figures are company-wide and are asked once
  (a bank account or customer that already has one is skipped). It needs the station's own waiting
  changes saved first, so a new tank is included.
- **Readiness redesign** (#251, `setup/ui/readiness-panel.tsx`, `complete-station.tsx`, rules in
  `setup/complete-station.ts`, tested): the tab uses the same station cards as the Stations page
  (`StationCards`), says "N stations have things left to do" and asks "Do you want to complete them
  now?"; Yes asks which station to start with, then goes through only what that station still needs
  (a fuel, a price, a tank, a pump and nozzle, a shift) in the matching wizard, asks to review and save,
  offers "Make it live" for a station being set up, then "This station is now complete. Do you want
  to complete the next station?". Clicking an unfinished station's card starts the same loop for it.
  The long per-area list, the "Fix this" links and the "Readiness checklist" link in the station menu
  are removed.
- **Owner decisions applied to the loop (2026-11-20).** The loop also asks about payment accounts
  and opening stock, and invites people from inside it. In order: the station's own setup, then who
  works there (`StaffInviteJob`: the Staff page's invite wizard with the station fixed and only
  station roles offered; one-time activation code shown before the loop moves on; an invitation is
  not an assigned person until accepted, so the station then "can go live once X has joined"), then
  a payment provider (if none exists) and its account for the station and the company's bank account
  (`PaymentJob`: the Payments page's wizards, commands and identity check), then, after the waiting
  changes are saved, the opening stock (the opening-balances wizard). `StationReadiness.wants`
  (`providerAccount`, `bankAccount`, `openingStock`) carries what the readiness facts already
  counted; none of the three holds a station back from going live (`activationMissing` is
  unchanged). A person without payment or staff rights is not asked those jobs.
- **Checks (latest, after the gaps above):** typecheck, lint (one old warning), format, the full unit
  suite (310 files, 2,432 tests) and a production build pass; `opening-balances-wizard.spec.ts` (6
  tests) passes in the browser. Earlier count: typecheck, lint, format and the unit suite (2,416 tests; new:
  station wizards 26, opening balances 16, complete-station 9). Browser specs rewritten/added and run
  against the local dev server: `setup-guide.spec.ts` (station page, fuel/shift/in-charge wizards,
  8 tests incl. axe at 320–1280 px) and `opening-balances-wizard.spec.ts` (full flow with sample
  answers, saves the same file, approve and lock needing the tick; 4 tests). `setup-readiness.spec.ts`
  was rewritten for the new page but **not run** here (it needs CI PostgreSQL and the Clerk
  development instance). Verified live on the local demo database at 390 and 1280 px, light and dark,
  no sideways scroll: station page, add fuel, rename, shifts, in-charge, the opening-balances flow
  (real preview call; create, approve and lock answered with sample replies so nothing was written)
  and the Readiness loop (the second station was made to look unfinished by changing only what the
  page was shown).
- **Real round trips on a scratch copy of the demo database (2026-11-20, nothing mocked, copy
  dropped afterwards; the demo database was not written).** Opening balances: create, approve and
  lock with a tank, two cash locations, a bank balance, a customer and a supplier invoice; every row
  posted. Readiness loop on a new bare station: staff invitation, payment provider and station
  account, tanks, pump and nozzles, a shift, both prices through the full request,
  approve and activate steps (the bank-account job was skipped because the company already had one), one save of the waiting changes, a partly saved station resumed, and
  opening stock locked. **This found and fixed three real faults:** (1) locking any batch with a cash
  or customer line failed with a server error (a `Date` passed into hand-written SQL; same code is
  on `main`; fixed in `opening-balances/commands.ts`, guarded by `commands.guard.test.ts`);
  (2) the wizard stopped at "These exact figures were already saved" if the same figures had been
  saved as a draft; it now carries on to approve or lock; (3) the station cards had an accessible
  name that left out their visible text (axe failure at 320 px); `setup-readiness.spec.ts` also had
  an ambiguous selector. The identity check (a Clerk component) cannot run under the local sign-in
  bypass, so for these runs it was set through `/api/auth/step-up` and, in the loop run, a
  temporary auto-approve in the dialog that was reverted. Not covered: the Clerk dialog itself, and
  `setup-readiness.spec.ts` against Clerk (its assertions were run through the bypass in a
  temporary copy and pass). **Gap found, now fixed in the loop:** a save cut off halfway (page
  closed) could leave a price prepared but not activated; the loop treated it as set, so nothing
  finished it and "Make it live" stayed blocked by "No active selling price". The loop now asks
  again for any waiting price this person can still take further (the price wizard then offers
  "Start using this price"), and leaves alone a price only someone else can move (unit tests).
  **Re-run for real on a fresh scratch copy (2026-11-20):** one price was left prepared but not
  started through the real commands, then the real Readiness loop asked about it again ("A new
  price is already waiting"), "Start using this price" ran `ActivatePriceChange`, and both prices
  were ACTIVE. The gap itself also exists on `main`.
- **Loop checks:** unit tests for the job order, `wants` and the invitation command; run live with
  the station made to look unfinished and the staff, settlement and identity-check calls answered
  with sample replies (nothing written): invite to code to next job, provider, account, bank,
  opening-balances question, closing screens, 390 and 1280 px, light and dark, no sideways scroll.
  No browser spec covers the new loop jobs (the Readiness spec needs CI PostgreSQL and Clerk).
  Opening stock that is entered without a value still blocks "Make it live" (the existing rule, in
  the activation command). The check screen of the opening-balances wizard now says so up front
  ("Tank 1 has fuel but no value ... cannot go live until the value is added"); saving without a
  value is still allowed.
- **Gaps closed after the round trips (2026-11-20).** (1) The cut-off price above. (2) The opening-
  balances wizard keeps its answers on this device (`useWizardDraft`, key per company and station)
  and offers "Continue where I was" after a reload; a screen in the middle of one item resumes at
  the start of its group with the answers kept; nothing is kept once saved to the server (browser
  test). (3) Someone invited to a station and not yet joined is a readiness fact
  (`StationSetupFacts.pendingInvitations`, `StationWants.invitationPending`): the loop no longer asks
  to invite again, and says "can go live once the person you invited has joined" (verified live;
  readiness unit and integration tests). (4) `tests/integration/opening-balances-wizard.test.ts`
  (PostgreSQL, fresh ids every run): the options lookup (this station and company only, nothing from
  another tenant), then create, approve and lock with tank, cash, bank, customer and supplier lines
  and the rows posted, an unlocked draft not counting as an opening figure, the duplicate-batch
  answer, the unvalued-tank readiness detail and the pending-invitation fact. Run on a scratch
  copy of the demo database, with `setup-readiness`, `opening-balances` and
  `opening-cost-per-litre` (14 tests pass). The "Tank 1" label (from code "T1") is the app-wide tank
  naming, not a defect.
- **Still not covered:** the Clerk identity-check dialog itself, and `setup-readiness.spec.ts` against
  Clerk and CI PostgreSQL (needs their credentials). **Not done:** Phases 4–7 of the round (the side
  panels #252, the Zera return #258, daily operations #253, close-out).

## Fuel change wizard, first part (#249, #256, start of #250) — 2026-11-20 (branch `feat/fuel-change-wizard-249`, stacked on the #248 foundations, uncommitted)

Built on the wizard foundations. Done: (1) **"What do you want to change?" stands alone**
(`WizardMenu` in `wizard-kit.tsx`, `ChangePart` in `guided-setup-panel.tsx`): "Yes, change it" on a
fuel page opens only the question, the three options (price, tanks, pumps and nozzles) and Cancel;
picking one goes straight to that flow. (2) **Tank wizard** (`setup/tank-wizard.ts` rules, tested;
`setup/ui/tank-wizard.tsx` screens): pick a tank or add one, then one question per screen — name,
size, "remind me to order more fuel" (yes/no, then 25 / 20 / 10 % of the tank or an own amount),
how big a difference is acceptable (the standard check, 0.5 % warning and 1 % alert, or own
amounts), a check screen, then "Do you want to change something else?" which returns to the first
question. Whole numbers with units beside them, no "yellow"/"red" wording (also changed on the
Inventory tank settings, the add-fuel wizard and the old forms); the old checks stay (reminder not
above the tank size, urgent not below the explain amount, explain set first, no repeated tank name).
A tank with only an explain amount is shown with the urgent amount it already has (twice the first).
(3) **Prices read as money** on the price-change page (`US$1.50/L`, not `1.500000`; decimals the
price really has are kept, `formatUnitPriceText`) and that page has its own heading, "Change a
price". (4) The station page card is called "Fuels" and no longer shows the shift note.
(5) **The waiting-changes list now belongs to the station page** (`StationStaging` in
`guided-setup-panel.tsx`): the review bar, the review list and the one identity check wrap the whole
page, so a wizard opens on its own (`FuelPartWizard`, no stacked cards behind it) and the list
survives while wizards open and close. The old editing screen reads the same list. Everything still
saves once, from the review bar. (6) **Price wizard** (`setup/price-wizard.ts` rules and
`setup/ui/price-wizard.tsx`): one question (the new price per litre or kilogram, with the price in use
shown), a check screen that says what happens for this person's rights (sent for approval, approved,
or used straight away), then "Do you want to change something else?". A price already waiting can be
taken one step further from the first screen instead. The old price form and the link out to the
price-change page are gone from the setup screen. (7) **Pumps and nozzles wizard**
(`setup/pump-wizard.ts`, `setup/ui/pump-wizard.tsx`): add a nozzle on a pump you have or a new one
(pump, number, meter serial number, when the meter was fitted, check), change a pump's number or name
and its nozzles' numbers (a swap is sent in an order the database accepts), or correct when a meter
started working (also the arrival from a blocked shift close). The old pump forms are gone; adding a
pump on its own, with no nozzle, is no longer offered. The review list now reads "New price for
Unleaded: US$1.755/L" and shows a pump's new name. (The rest of #250 and #251, built after this part, is in the entry above.) Checks: see the PR notes; verified live on the
demo database at 390 and 1280 wide (tank, price and pump wizards, review list, no horizontal
overflow); changes were only staged, nothing was written to the demo data. Not verified live: the
"price already waiting" screen (the demo owner can take a price all the way) and the meter-day
correction (no nozzle on the demo qualifies); both are covered by unit tests of their rules.



## Faster loading without changing what anyone sees — 2026-12-10 (branch `speed`, migration 0135, uncommitted)

- **Migration 0135 (written, applied only to a local database):** `app.read_navigation_context`, the
  single-request access lookup used when `CONSOLIDATED_CONTEXT_READS=1`, now returns the same rows as
  the default path: stations still being set up (`ONBOARDING`) with their marker, and the
  organisation slug. Same signature, invoker rights, search path, RLS reads and grants as 0034. This
  closes the gap behind the open "No stations are available" item above and the DEC-053 note that
  the slug is not served in that mode. Local check: 7 snapshot integration tests (one new) pass with
  and without prepared statements.
- **The switch now turns itself on (owner approved 2026-12-10):** with `CONSOLIDATED_CONTEXT_READS`
  unset, the app reads the system catalogue (once per server instance, again every ten minutes) and
  uses the one-request lookup only when the database has 0135's version of the function. Against
  0034's version it stays off, so deploying before or after the migration changes speed only.
  `=1` still forces it on and `=0` forces it off (kill switch). Shared helper:
  `src/platform/db/consolidated-context-reads.ts`. Tests default to `0` (`tests/vitest/environment.ts`)
  unless a suite asks for it. In production nothing changes until 0135 is applied there, by the
  owner, through the usual hidden-prompt migration flow; if Vercel already has the variable set, its
  value still wins.
- **`?org=` page links:** the proxy remembers a found organisation id for one minute per sign-in
  token and slug, so moving between stations of one company no longer repeats the context lookup.
  Not an access decision: the page still checks access to that id.
- **Service worker:** navigation preload is on, so a page request starts while the worker wakes up.
  Pages are still always fetched live; nothing new is cached.
- **Left as they are, on purpose:** the bell still fetches its list (the "new" count is worked out in
  the browser from item ids, so a count-only request would change what it shows); saves still
  refresh the page (24 places; skipping a refresh risks showing stale figures); the page frame still
  arrives before the page's own data.
- Earlier on this branch: the bell shares one request and reuses it for a minute; sign-in goes
  straight to the person's home page.

## Loading dots are the only loading animation — 2026-12-10 (branch `speed`, uncommitted)

Every other loading style is gone: the shimmer skeleton bars, the grey placeholder blocks, the
button spinner, the station-picker spinner, the "Still working…" spinner, the sign-in pulse and the
thin progress bar along the top. `LoadingDots` now has three sizes: `lg` for a whole page, `md` for
a region (`LoadingState` and `Skeleton` draw it, centred in about the space the content will take)
and `sm` for inline spots (busy buttons in the button's text colour, the "Still working…" note, a
station being switched, Quick look figures). Once a company's colour is known, brand memory sets
`--loading-brand` on the page so every set of dots wears it. `SkeletonBlock` and its CSS were
removed; the page loader is now the dots alone. Reduced motion: the dots stand still. Owner asked
for this change (UI lock manifest updated). Checked: typecheck, lint, prettier, unit tests. Not
checked in a browser on real slow loads.

## Loading dots replace the loading truck — 2026-12-10 (branch `speed`, uncommitted)

The tanker is gone. While a page loads, three dots now rise and settle in turn
(`design-system/loading-dots.tsx`), after Motion's "jumping dots" example: 0.8 s ease-in-out,
mirrored, the last dot leading by 0.2 s. They are drawn in the company's remembered colour (the
app's brand colour until it is known), with a soft highlight and a ground shadow. Plain CSS, no new
dependency, so they move before the page's JavaScript loads. Same rules as the truck: shown only
after 0.45 s, hidden from screen readers, and for reduced motion they only brighten and dim. The
logo and tank choice in `brand-memory.ts` are no longer drawn while loading; the colour still is.
Owner asked for this change (UI lock manifest updated).

## Loading truck with each company's own logo — 2026-11-20 (branch `feat/truck-loader-257`, issue #257, uncommitted)

While a page loads, a small tanker drives left to right (`design-system/loading-truck.tsx`, drawn in
code, one change in `RouteLoading` for all 62 `loading.tsx` files). It appears only after 0.45 s so
short loads never flash it, stays hidden from screen readers (the "Loading page…" text is kept),
and stands still for reduced motion. A company with a logo sees it on the tank and its colour on the
swoosh; a white-lettered logo gets a dark tank (`chooseTank` reads the logo's pixels in the browser).
The first load, and a company with no logo, show the plain truck in the app's colours.
Migration `0117_app_logo` adds `sales_doc_profiles.app_logo_png_base64` (PNG only, <= 300 000
characters, signature checked) — additive, local databases only until approved. The company-details
screen now accepts PNG, JPG or SVG and keeps two small copies: the JPEG on white for documents and a
transparent PNG for the loading screen (an SVG is drawn onto a canvas, so only pixels are kept).
`GET /api/brand?tenantId=` returns the logo and colour to any signed-in member of that company (no
document permission needed; company membership and row-level security still apply; `private,
no-store`); the browser asks once per company after the first page. Not done: T.E.I Oils' real logo
is not loaded for them (they set it in Company details; white lettering is handled by the dark
tank); the integration suite and browser specs were not run (they need Clerk secrets / are not
written for this screen).

## Transparent icons and one icon per report — 2026-11-20 (branch `feat/icons-transparent-255`, issue #255, uncommitted)

The tiles and circles behind icons are gone: report rows, the Today figure cards and hero ring, My
Shift figure icons, timeline and audit marks, the confirm, state and work-in-progress icons (the
station and fuel icons were already plain). Boxes keep their size so nothing moves; colours stay
tone-based and were checked in light and dark. Each report now has its own icon
(`reporting/ui/report-icons.ts`, `REPORT_ICONS`), with ten new drawings in `design-system/icons.tsx`
(arrows, layers, dipstick, factory, person, user-check, safe, bank, clipboard-check, pie); a unit
test fails if a listed report has no icon of its own or shares one. Sidebar icons were audited:
Inventory is now the tank, Cash & Banking the bank, Provider payouts the card, Expenses the dollar,
Staff fuel benefit the nozzle, Suppliers the factory, Payments due the calendar, Purchase orders the
clipboard, Reconciliations the scale (Transporters and Fuel deliveries keep the truck). Not done:
the ~19 files that draw their own `<svg>` (charts, provider logos, tank drum) were left alone, as the
issue says; a full per-screen icon relevance review beyond navigation and reports was not done;
browser specs were not run (they need Clerk secrets).

## Wizard foundations (#248) — 2026-11-20 (branch `feat/wizard-foundations-248`, from `main` 7d49ba30, uncommitted)

First step of the owner feedback round (tracking #260). Nothing user-visible changes except one screen.

- **New shared parts** (`src/design-system/`): `wizard-kit.tsx` (pick-list answers `WizardOptions` / `WizardYesNo` / `WizardUsualOrOwn`, the "Change something else?" loop `WizardAnother`, saving progress with `useWizardDraft` + `WizardResumeNotice`, and `WizardConfirm`, the one confirm screen) and the pure, unit-tested rules in `wizard-nav.ts` (Back trail, "Step x of y", repeating steps) and `wizard-draft.ts` (per-wizard draft: kept on this device, offered back, never applied silently, dropped after 24 hours, on a changed record, or for a screen that no longer exists; secrets never kept). `useWizard` now uses `wizard-nav.ts`; behaviour is unchanged. `WizardCard` takes `ownDraft` so the page-wide draft keeper stays out of a wizard that saves its own progress. The written pattern for new wizards is in `src/design-system/README.md`.
- **The shared confirm is now the page card:** `ConfirmDialog` (used by purchase orders and by `confirm()` from the feedback provider) renders through `WizardConfirm` in `Modal presentation="page"` instead of a small pop-up. Same props; `WizardConfirm` gained the tick-box acknowledgement and a warning tone. Cancel and Escape still close it, and the tick resets on each opening.
- **One screen converted:** "Add an expense" no longer opens a small pop-up first. "What would you like to add?" is the wizard's first screen (`ExpenseKindStep`).
- **Not done here (later PRs in the round):** retiring the ten side panels and the one-off dialogs that do not use `ConfirmDialog` is #252, one area at a time; the new pieces are used by #249, #250, #251, #253, #256 and #258.
- **UI lock:** re-baselined with the owner's approval (DEC-056).
- **Checks:** typecheck, lint (one old warning), format, unit tests and the production build pass. Checked live on the local demo database (the confirm on the design-system reference page, since the demo has no purchase orders) at phone and desktop widths, light and dark, with no sideways scroll. No browser spec was added: the existing specs mock Clerk and the expenses APIs, and none covers this page.




## Loading speed, code-only slice — 2026-11-20 (branch `perf/loading-speed-259`, issue #259, uncommitted)

Done (code only; no schema, auth rule or caching change): (1) My Shift and Settings no longer do a
second full station and permission lookup. The page now takes the shell's already-loaded list of what
the person may use and chooses its station from it (`modules/context/page-context.ts`,
`contextFromShellAccess`, the same pattern as `ServerDataPage` and the Finance page), and hands the
shell the same result; the choice uses the same route, policy and saved-choice rules, and only picks
from what the shell verified. (2) My Shift reads the database clock in the station query instead of a
separate `select now()`. (3) A root `loading.tsx` gives the dashboard an instant skeleton when
someone moves to Today; sign-in, join, invite, owner-demo and dev-login get an empty `loading.tsx` so
they do not show the app skeleton. (4) The daily alert email now logs a warning once its recipients
reach 80 % of the 200 cap (it silently stopped at 200). Not done, on purpose: the dashboard
per-station "needs attention" batching (it already runs the stations in parallel, and batching means
rewriting the action-centre reads under per-station permission checks — needs production timings
first); `next/dynamic` splitting (the biggest candidate, `guided-setup-panel.tsx`, is rewritten in
the wizard work, so splitting it now would only conflict); the `proxy.ts` slug lookup (it is the
fail-closed auth boundary and only affects `?org=` addresses); dropping `force-dynamic` (a safety
net that costs nothing at run time); pool timeouts (the pooler setup is not confirmed); moving
screen CSS out of the global files (UI-locked, needs a visual pass); turning on
`CONSOLIDATED_CONTEXT_READS` / adding the slug to migration 0034's snapshot (a production decision).
Timings are in the PR notes; production timings were not available.

## One tab style — 2026-11-20 (branch `feat/one-tab-style-254`, issue #254, uncommitted)

`src/design-system/tabs.tsx` is now the only tab look: a light rounded track with the open tab as a
raised pill, every tab always showing its name (an optional icon is supported), at the right end of
its row, CSS in `design-system/styles/tabs.css`. `TabSwitcher` is a real `role="tablist"` with
arrow-key, Home and End navigation (`tabs-keys.ts`, hidden tabs are skipped); `TabLinks` gives the
same look to related-report links; `FilterPills` gives it to list filters. Moved over: `TabbedCard`
(Finance, valuation, settlements, cash, supplier-due), Profit, Expenses (All Expenses / Regular
Costs), Purchasing, Tank detail (its desktop "Dips and movements" merge kept), the Related-reports
links and the reconciliation filters. The old `.profit-tabs`, `.tank-tabs` look, `.purchasing-tabs`,
`.recon-tab*` and the underline `.income-tabs` rules are gone. Decision per case: the reconciliation
list filter stays a filter (`aria-pressed`) but looks the same; other `aria-pressed` groups (today
overview, customers, staff panel, settings, sales documents, orders, creditors, deliveries,
inventory) were left as they are — they narrow a list rather than switch views. The Daily Operations
step bar keeps its own behaviour until its wizard (#253). Phones: tabs share the width in even
columns (no sideways scroll; checked at 390 px on Profit, Expenses, Purchasing, Cash, Settlements,
Tank, Reconciliations, Valuation, Finance, Suppliers due, Reports). Not done: the Playwright specs
were not run (they need Clerk secrets); `role=tab` is unchanged so their selectors still match.

## Quotations, invoices and receipts — 2026-11-18 (branch `feat/sales-documents`, from NOV17)

DEC-045. Built: migration `0108_sales_documents` (letterhead and numbering settings, gap-free
counters, documents, append-only lines; five permissions), the Drizzle schema, the
`sales-documents` module (contracts, commands, queries, totals logic), `POST
/api/sales-documents/commands`, a portrait A4 PDF (`pdf.ts`, reusing the report writer's text
helpers) served by `GET /api/sales-documents/pdf` (authorised read, signed audit event, no-store),
and the screen at `/sales-documents` (list, new or edit draft with live totals and a fuel picker
that suggests the station price, detail with issue, accept, make invoice, record payment, cancel,
and a "Company details" panel for the letterhead and numbering). Documents are standalone:
nothing posts to the customer ledger, cash, profit or any report. Checked: unit tests (full
suite 2113 pass once the UI-lock manifest was updated), `tsc`, `pnpm lint`, `pnpm format:check`,
`pnpm build`, `tests/integration/sales-documents.test.ts` (14 tests) on a scratch database, and a
Playwright walk-through on a cloned demo database at 1440 and 390 wide (company details, quotation,
issue, PDF download, invoice, payment, list; no horizontal overflow, no console errors); the
generated PDFs were opened and read. A "Quotes & invoices" entry now sits in the Finance menu
(permission `sales_document.view`), and Settings > Organisation has a "Quotations and invoices"
card that opens the Company details panel (`/sales-documents?company=1`); the UI-lock manifest was
re-baselined for the three locked files edited (`navigation.ts`, `navigation-projection.ts`,
`settings-workspace.tsx`) and 10 new entries were added. Full unit suite 2115 pass, lint and format
clean. Not done: the repository e2e and accessibility suites (need Clerk test secrets). The
integration suite runs as a superuser, so the runtime role's grants were checked by hand and by
`runtime-role-row-locks`.

Review round 1 (2026-11-18): line amounts show gross with the discount once below the subtotal;
draft PDFs carry the company letterhead; per-field form errors; fuel list scoped to the station;
payment method is a fixed list; Cancel moved under "More".

Review round 2 (2026-11-18): list search, status filter and an "owed / overdue" strip; an Overdue
status for issued invoices past their due date (worked out from the server's date, exact decimals,
no stored state); "Make invoice" shortcut on quotation rows; Send dialog on issued documents (email
with the PDF attached through the existing Resend sender, needs `RESEND_API_KEY` and
`RESEND_FROM_EMAIL`, permission `sales_document.issue`, audit event `SALES_DOCUMENT.EMAILED`; or a
WhatsApp click-to-chat message the person finishes by hand); company logo (JPEG, shrunk in the
browser, embedded in the PDF) and brand colour, kept in the letterhead snapshot so issued documents
never change. New migration `0109_sales_doc_branding` (two nullable columns plus checks). Checked:
full unit suite 2120 pass, `tsc`, eslint, prettier, UI-lock manifest re-baselined for the
sales-documents screens only, browser run on the cloned demo database. Not checked: a real email
send (no provider configured locally; the "not set up" message was checked) and the integration
suite for 0109.

Migrations 0107 (Finance day-lock revoke, from NOV17), 0108 (sales documents) and 0109 (document
logo and colour) exist but are NOT applied to production; the owner will apply all migrations
together at the end (after 0106).

## Manual QA issue list — 2026-11-02 (branch `codex/qa-issue-list-20261102`, PR #213)

Fixed from the owner's manual QA report: real PDF and styled Excel report downloads (DEC-052),
Print removed from Reports and Profit, action-then-period report flow, exports reuse the current
sign-in, compact purchase-order Settings, polished All-stations cards, explicit station choice on
write forms under All stations, a working Customer controls link under All stations, a shorter
customer row, and a staff picker (from Settings staff) on Staff fuel benefit. Organisation slug
addresses (`?org=<slug>`) are accepted and written by the work-context selector (DEC-053). Not
done: station slugs, widening the offline queue (needs a decision, see DEC-053). Not run: browser,
Playwright and database integration tests (no Clerk test keys or local database here), `next
build`. UI-lock manifest re-baselined for the 17 locked files changed. Not deployed;
production not contacted.

## Row locks the application role cannot take — 2026-11-02 (branch `fix/runtime-row-locks`)

The application connects as `app_runtime`, which may read and add rows to the append-only ledgers
but not update them, and PostgreSQL refuses a row lock (`FOR UPDATE`) on a table the role cannot
update. The integration suite seeds and runs as a superuser, so it never saw this. Email staff
invitations failed for that reason (fixed in #204). The same fault was in: supplier payment and
document reversal, provider payout allocation and its reversal, and the meter exception
(resolve, reset, replace, correct) and segment version paths. Each now locks the mutable parent row
(payment, document, settlement, meter boundary) instead of the append-only rows; double reversal
and double resolution are still stopped by the parent locks and the existing unique indexes.
`tests/integration/runtime-role-row-locks.test.ts` runs every locking statement in the source as
`app_runtime` and fails the build if the database refuses one.

**Fixed afterwards, 2026-11-02 (branch `fix/attendant-eligibility`, migrations 0098 and 0099):** a
station-level supervisor or administrator could not name another attendant as the responsible
attendant (shift handover, meter boundary capture, meter exception report): the eligibility check
read `app.memberships`, which row-level security hides from anyone but the person themselves and
tenant-wide owners/administrators, so the command answered 403. It now asks `app.is_station_attendant`
(0098), a SECURITY DEFINER yes/no function that requires the caller to hold a role covering the
station and returns only true/false. No row visibility or table right changed. While proving this as
`app_runtime`, confirming a bank deposit was also found refused: 0093 added `bank_date` and
`confirmation_reason` without a column grant, so 0099 grants UPDATE on just those two columns.
Both migrations must be applied to production for the fixes to work.

**Fixed on branch `fix/staff-visibility-and-access` (migrations 0100 and 0101):** other code read
`app.memberships` directly, so people below tenant-wide owner/administrator saw only themselves.
`app.member_directory` (0100, SECURITY DEFINER, names/status only, active members of the same
organisation only) now serves: customer-account approver choosing and the approver list (now only
owners and administrators), the sole-owner check for expense approval, names on cash handovers,
reports, daily report, documents, costing and audit, the report employee filter, and station setup
(supervisor list and eligibility, staff count). Also found: "Change access" for a staff member
always failed because the application role could not DELETE role assignments (a deliberate
hardening that `db.smoke` asserts); 0101 adds `app.clear_membership_assignments`, a definer function
only a tenant-wide owner or administrator can use, and the command refuses to add new assignments if
the removal was declined. Both migrations must be
applied to production. Tests: `tests/integration/staff-visibility-runtime.test.ts` (as `app_runtime`,
real application code, station-level actors) and a change-access case in
`staff-invitation-runtime.test.ts`. Still reading memberships directly, by design (owner or
administrator screens): the staff list/management commands in `src/modules/staff`.

## Settings screens polish — 2026-11-01 (branch `ui/profits-page`)

Owner asked for the Settings screens to match the rest of the site and feel less overwhelming. UI
only: no schema, auth, permission or API change, and no new commands.

- Every Settings section is now a stack of calm white cards (new shared `SectionCard`, `CardRows`,
  `CardTiles` in `src/design-system/section-card.tsx`), with the section list lightened.
- **Station setup is no longer its own section.** Each station on Settings > Stations has a
  "Station setup" button that opens that station's guided steps, with "Back to stations". Old
  `?tab=setup` links still work, and the Readiness "Fix this" links open the right station
  (`?tab=stations&setup=<station>`).
- Payments: the add forms (provider, provider account, bank account, bank balance) moved into side
  panels like Add station already used. Same commands, validation and identity check.
- Activity log: plain lines ("Created · subject", then area, person and time). With "All stations"
  there is no single station clock, so times are shown in UTC and say so.
- UI lock re-baselined for these owner-requested changes. The Clerk-based Settings and Readiness
  e2e specs were updated by reading and were not run here (no Clerk test keys). The setup-guide and
  v1-panels specs and an axe scan of every section (light/dark, phone/desktop) did run locally.

## Hardening pass — 2026-10-29 (branch `fixtures`, from `main` 81168380)

Code-verified audit of the existing features, with no new builds: see `docs/STATE_OF_PLAY.md` for
the evidence table, candidate defects and the "not built, needs a decision" list. One defect fixed
(a delivery's supplied landed cost must now match unit cost x litres received) plus new export and
creditor tests, including a cross-tenant one. A second pass, on the owner's instruction to fix
everything, added: cash receiver must differ from recorder; credit and prepaid limits count waiting
sales; duplicate references return 409 instead of 500; report activity needs report permission;
audit "before" values on reconciliation and cash steps; station-time-zone date on one dashboard
figure; and migration 0089 (deposit slip trigger, append-only meter boundaries, shift identity
guard), not applied to production. Production was not contacted; nothing was pushed, merged or
deployed. End-to-end and accessibility suites were not run (no Clerk test keys here), and the
phone-width browser check was not possible. Details and open owner decisions are in STATE_OF_PLAY.

## Audit round 3 hardening follow-up — 2026-10-27

Branch `fix/audit-round-3-20261027` remains isolated from `main` and has not been merged, deployed,
or used against production. The cash command audit payloads now record the persisted result as the
after-state, including created bank-deposit fields. Supplier payments now capture an optional payment
method and, for bank payments, an active legal-entity bank account (migration `0086`). Validation
rejects missing or mismatched bank-account selections, and supplier statements expose the recorded
method/account without exposing unmasked account data.

Focused integration validation passed on a fresh disposable PostgreSQL database: 2 files, 12 tests.
The final full integration suite also passed sequentially on a fresh disposable PostgreSQL database:
52 files, 372 tests passed; 7 opt-in files and 45 tests intentionally skipped.
Browser Clerk/E2E replay remains unavailable in this worktree because no dedicated Clerk test
configuration is present. Vercel preview checks for two auxiliary projects remain account-gated by
`build-rate-limit`; this is external CI capacity, not a local application result.

## Pilot-blocker audit work — 2026-10-26 (branch `halfway`, brought level with `main` f4acdf4)

Checked against the 2026-10-25 platform audit. Production was not contacted; nothing was committed,
pushed, merged or deployed. Migrations 0078 and 0079 are applied only to local test databases.

After the branch was brought level with `main`, these audit items turned out to be already built there
(first shift from the control room, supplier invoices waiting to be posted and returned, price steps in
setup, the solo-approver rule on price approval), so this branch's own versions of them were dropped
and `main`'s kept. What this branch adds on top of `main`:

- **Changing a price from the app (DEC-049, DEC-050; migration 0078).** The overlap constraint
  `selling_prices_effective_no_overlap` now covers ACTIVE prices only, and an ACTIVE price may have its
  end date set once (NULL to a value, no other column may change). `ActivatePriceChange` ends the price
  in use and starts the new one at the earliest `PRICE_CHANGE` meter reading, and refuses if any pump
  was read after that instant. The project lead approved the earliest-reading rule; finance at TEI Oils
  has not yet confirmed it.
- **"Change a price" screen** at `/operations/daily/price-change` (new page, `GET /api/forecourt/price-change`):
  type the price once; it runs every approval step the person may do, asks for each pump meter reading,
  then switches the price on. The setup price step links to it. The solo-approver rule it relies on
  (DEC-049) is `main`'s existing `hasAlternateApprover` check in `ApprovePriceChange`.
- **No-PO reason (DEC-051; migration 0079).** `fuel_deliveries` gains `no_po_reason` and `no_po_note`.
  `CreateDelivery` accepts them (`OTHER` needs a note); `ConfirmDelivery` refuses a delivery with neither
  an active purchase-order link nor a reason. Already-confirmed deliveries are untouched. The delivery
  form (`inventory-workspace.tsx`, a locked screen) gained the field; it was not one of the screens the
  project lead named, so flag it at review.
- **Station readiness:** a tank with no opening stock, or opening stock with no cost, makes the Tanks
  area incomplete (`tanksMissingOpeningStock`, `tanksMissingOpeningCost`).
- **Cost per litre:** `RecordOpeningInventoryCost` accepts `unitCost` as an alternative to the total; the
  total is worked out exactly from the opening litres and rounded to four decimals.

Known gaps:

- The solo-approver rule has a domain unit test but no integration test through the real command path.
- If a price-change reading run is interrupted after the old-price readings, reloading the page and
  entering them again records the old-price reading twice for those pumps.
- Browser/e2e suites were not run (no Clerk test keys on this machine); the new screen has not been
  seen in a browser.

## Merge into main — 2026-10-26

The audit-fixes and selling-unblock work was merged with `main` after main moved on (alert email, bank balance statements, global feedback, branded email, audit gaps). Two things changed at the merge:

- **Migrations renumbered.** Main already held `0071_alert_email` and `0072_bank_balance_statements`, so this work's migrations are now `0073_supplier_contact_and_terms`, `0074_customer_credit_days`, `0075_supplier_document_returned`, `0076_supplier_invoice_station_and_line_type` and `0077_expense_payment_mobile_money`. Older sections below use the numbers from before the merge (0071 supplier contact, 0073 credit days, 0074 return, 0075 station and line type, 0076 mobile money). None of these has been applied to production.
- **One bank balance feature, not two.** Audit-fixes had its own `bank_account_balances` table; main's `bank_balance_statements` (Settings > Payments) is kept and the duplicate was removed. The financial position keeps main's behaviour (bank statement balance when every account has one, otherwise recorded deposits) and still adds the "Fuel received, not yet invoiced" line.

## Getting to the first sale — 2026-10-26 (branch `codex/v1-selling-unblock-20261026`, from `codex/v1-audit-fixes-20261025`)

Response to the audit retest blockers that stopped any station from selling. Production was not contacted. Nothing was committed, pushed, merged or deployed. Decisions: DECISIONS.md, "Getting a station to its first sale" (PROPOSED).

Changed:

- **Prices can be approved and put to use (setup > Selling prices).** Each price shows its real state (a draft no longer reads "waiting for approval") and one button takes it as far as the person's rights allow: send for approval, approve, then start using. Prices show two decimals. The first price for a fuel goes live without meter readings; later changes still need them. A requester can approve only when nobody else could.
- **First shift.** The operations control room offers "Open shift" with the station's shift templates when the day has no shift, or points to Settings when none exists.
- **Supplier invoices can be posted.** The supplier page lists entered-but-unposted documents as "Waiting to be posted" with a Post button. "Not yet due", overdue and ageing now use posted documents, matching "Owed in total".
- **Supplier invoice records the station and what each line is for (migration 0075).** The invoice form has an optional Station (defaults to the current station) and each line has a type (Fuel, Transport, Other direct cost) and, for fuel, an optional fuel type. Nothing is required, so existing invoices and callers are unaffected. Landed cost does not use these yet; the delivery link and file upload are still to do. Migration 0075 has only been applied to the local test database; no browser check was run.
- **Supplier invoices can be returned before posting (migration 0074).** A submitted invoice or credit note on the posting queue has a Return button (needs `supplier.document.post`, a reason is mandatory). It becomes RETURNED (final, kept in history, never counted as owed) and its reference number can be entered again. Not run: a browser check. Migration 0074 has not been applied anywhere except the local test database.
- **Approvals inbox (Finance) lists more work.** Pending price changes, submitted purchase orders and unposted supplier invoices now appear, each shown only to people who may act on it. A requester is told someone else must approve unless they are the only approver. The price link opens Settings. Integration tests for this loader and a browser check were not run.
- **Purchase order and supplier invoice screens.** "Approve order" is hidden from the person who sent the order when another approver exists (same rule the server applies; a sole owner still sees it). The supplier invoice form marks Due date as required for credit. Not done: station and fuel-type fields on the supplier invoice (needs schema and a decision). Browser check not run.

Not changed: schema (no migration), roles and permissions, authentication, RLS. Self-approval and first-price activation are code rules only.

Validated (throwaway local PostgreSQL 18 at 127.0.0.1:54351, `DATABASE_URL` and `DATABASE_DIRECT_URL` pinned to it, fresh database per run, migrations 0000-0073):

| Gate | Result |
| --- | --- |
| `pnpm typecheck`, `pnpm lint`, Prettier on changed files | PASS |
| `pnpm test:unit` | PASS: 215 files, 1,515 tests |
| `pnpm test:integration` | 42 files passed, 314 tests; `unified-expense-versions` NOT RUN (needs its own database and runtime URL, "Separate local integration database required"); 6 opt-in files skipped. New: first price vs change, supplier posting basis. One existing test (`forged boundary`) was changed to make its price a real change by giving the fuel an earlier used price. |
| `pnpm format:check`, `pnpm db:check`, `pnpm build` | PASS |
| `pnpm test:e2e`, `pnpm test:a11y` | NOT RUN: no dedicated Clerk test keys on this machine. The new buttons and the Open shift control have not been seen in a browser. |

UI lock: re-baselined for `guided-setup-panel.tsx`, `operations-control-room.tsx`, `supplier-detail-workspace.tsx` and the supplier detail page.

Still open from the retest (not done here): approvals inbox does not yet count pending prices, orders and invoices; PO Approve still shows to the submitter; supplier invoice has no fuel type, station, delivery link or file; price effective date; no way to return an unposted invoice; opening stock and delivery-without-order were already built.

### Follow-up on the audit retest — 2026-10-26 (uncommitted)

- **Owner 403 on setup, root cause:** the guided-setup saves ran without the identity check, so the server refused them. Fuel, price, tank, pump, nozzle and supervisor saves now ask for the check first (`guided-setup-panel.tsx`; UI lock re-baselined with the project lead's approval). The Owner role already held the permissions.
- **Local connection exhaustion:** `src/platform/db/client.ts` kept the Postgres pool in module variables, so Next dev re-evaluation opened a pool per copy until Postgres refused (53300) and every page failed with a Drizzle error. In development the pool now lives on `globalThis`; production is unchanged. Test added.
- **Logging:** `observeError` now logs a `sqlState` field (the five-character Postgres code found under a query wrapper, never the query text).
- **Add customer:** asks for the identity check before the first write; defaults to the only company; Staff benefit empty state links to `/customers?add=staff`.
- **Expenses and suppliers:** "Staff fuel" removed from the usual kinds; approval-limit copy corrected; invoice payment terms required.
- **Could not reproduce:** the "Open supplier" and "Open full account" links (code is correct; probably a symptom of the exhaustion). Not seen in a browser.
- Open items for a decision are in `docs/v1-audit-followups-proposed.md`.

## Audit fixes — 2026-10-25 (branch `codex/v1-audit-fixes-20261025`, from `main` 2a110f5)

Response to the external audit of the live site. Production was not contacted. Nothing was committed, pushed, merged or deployed. Decisions are in DECISIONS.md ("Business structure, bank balance and audit fixes", PROPOSED). The audit was run on the live site, not this branch, so several of its claims did not hold here; each was checked in code first.

Changed:

- **Setup (audit B1):** the setup page asked "does this person hold a fresh identity check" instead of "do they hold the permission", so an owner who had not just re-verified saw "you do not have permission" on fuel types and pumps. It now shows the forms to anyone holding the permission; saving still needs the fresh check. Test: `src/modules/setup/capabilities.test.ts`. Not confirmed against the live owner account, which is the one thing to check after release.
- **Add customer (B3/B4):** Customers has an Add customer button (credit, prepaid money, prepaid fuel or staff fuel benefit, with phone and limit). Staff benefit needed an existing customer; it no longer has to.
- **Suppliers:** contact person, phone, email, usual credit period (migration 0071) and a credit limit on the add form; edit on the supplier page; choosing credit on an invoice fills in the usual period.
- **Expenses:** receipt photo on the add form; "Add the usual kinds" one-click set (generator, data, cleaning, repairs, transport, staff fuel, stationery, other). Payment method stays at the pay step (the expense is entered, approved, then paid); no shift field was added.
- **Settings (B5):** add and edit companies and stations (needs the permission and a fresh identity check; station code is fixed). Arrow keys move between the settings sections.
- **Financial position:** uses a recorded bank balance (migration 0072, entered under Settings > Payments) instead of period deposits, and has a "Fuel received, not yet invoiced" liability line.
- **Other:** a day with no shifts cannot be closed; profit tiles say "No sales yet." instead of a cost problem; the activity log names stations, companies, customers, suppliers, bank accounts, days and shifts instead of cut-off ids; payout cards show brand logos only when that channel has payments; the reports row menu offers Excel, PDF and CSV; the internal "waiting for the owner" sentence is gone from Sales by Attendant.
- **Offline (B6, partly):** installable app (manifest, icons) and a plain offline page via a service worker that caches no pages or data. The earlier unsent-entry copy and the daily-report queue are unchanged.

Validated (local PostgreSQL 18 scratch database `shanda_fuel_audit_fixes` on 127.0.0.1:54331, `DATABASE_URL` and `DATABASE_DIRECT_URL` pinned to it, migrations 0000-0072, fresh database per run):

| Gate | Result |
| --- | --- |
| `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm db:check` | PASS |
| `pnpm test:unit` | PASS: 214 files, 1,499 tests |
| `pnpm build` | PASS (manifest and apple icon routes present) |
| `pnpm test:integration` | PASS except `unified-expense-versions` (needs its own database `shanda_unified_expense_test` and a runtime URL; NOT RUN, not a pass). One failure in a new test (stale version in my own request) was fixed and `a3-business-day-lifecycle` re-run: PASS. New file `tests/integration/audit-fixes.test.ts`: 11 tests PASS. 45 tests intentionally skipped (opt-in suites). |
| `pnpm test:e2e`, `pnpm test:a11y` | NOT RUN: no dedicated Clerk test keys on this machine. The new screens have not been seen in a browser. |

UI lock: re-baselined (`docs/ui-lock/manifest.json`) for the screens the project lead approved: customers, suppliers, expenses, settings, settlements, reports row menu, plus `payments-panel.tsx` (the bank balance form, under Settings) and `globals.css` (one toolbar rule).

Not done, and why:

- Customer credit days (30 unless the account sets its own) now drive the customer ageing report and the overdue alert. A tank with no tolerance of its own is judged against 0.5% of litres sold since the previous dip. Open shifts with no opening or closing dip raise a reminder alert. The dashboard has a Net position tile. An expense can be paid by EcoCash (migration 0076, applied only to the local test DB). Accepted 2026-10-26; see DECISIONS.md. Not built: paying an expense from the till (no cash disbursement screen), EcoCash/POS fee expenses, tank-level badges using the default tolerance.
- Starting values now follow the audit: purchasing tolerance 0.5% on litres and none on price; "report late after" 0 days (accepted by the project lead 2026-10-25; the client can change both in Settings).
- Closing a day with no approved reconciliation needs a typed reason (audited). Customer credit accounts have an optional usual days to pay (migration 0073).
- Vehicle and driver registry: decided not to build for v1 (see DECISIONS, 2026-10-25).
- Dashboard split by fuel, cash expected vs collected, stock variance and unsubmitted reports; report filters (shift, fuel, supplier, customer, employee, method); alerts for reorder level, unusual expense, below-price sale and credit breach; cash statuses (in transit, held by management, partly banked); a payment-method field on expenses; ShandaHR link. These are new features with unsettled meaning, not fixes.
- IndexedDB drafts and queuing screens other than the daily report (DECISIONS: offline queue is deliberately narrow).
- Checks that need the live system or the vendor: Owner membership scope on the live tenant, MFA for Owner and Finance in Clerk, backup and point-in-time restore for Neon, an API-level tenant-scope test beyond the existing ones, removing the "New Tour User" test user.

## Brief gap audit — 2026-10-25

Audit of `origin/main` at `a3a769f` against the TEI Oils brief and samples; details in
`docs/audits/brief-gap-audit-2026-10-25.md`. On branch `codex/v1-audit-gaps-20261025` (not pushed, not
merged): a stock-variance double count after approval fixed, three new reports (Station Daily Report,
Sales by Day/Week/Month, Stock Variances), a missing page for Customer Debtors Ageing added, and a
WhatsApp shift message check at `/operations/daily/check-message`, tank dips on the daily sheet (every
tank always listed), fuel stock by station and a typed-in bank balance on the financial position
(new migration `0072`, applied nowhere). Open items are listed in the audit file. `docs/client/03-brief-coverage.md` is stale and should not be sent as it stands.

## After the combined finish — 2026-10-24 (later)

Merged into `main` after PR #149: PR #150 as `6f59fd3` (export fix and the v1 runbooks), PR #152 as
`b0f62ec` (next 16.4.2, eslint-config-next 16.4.0; CI green on a maintainer branch with the Clerk
test secret) and PR #151 as `a28b24b` (one-page daily report per shift; it edits two UI-locked
files, `daily-operations-workspace.tsx` and `operations-control-room.tsx`, approved by the project
lead, with the UI-lock manifest re-baselined). CI was green on each PR head. CI was not re-run on
the merge commits. CodeQL is skipped on every PR. Production was not contacted. Nothing was
deployed or migrated in production. Whether Vercel auto-deployed `main` to production has not been
checked.

The fuel-by-fuel profit split (diesel and petrol, with the Income Statement CSV) is already on
`main`; the separate branch `codex/finance-reporting-export-20261019` carries nothing extra.

Held on purpose (Dependabot): @types/node 26 (runtime is Node 24), dotenv 18, setup-python 7,
codeql-action 4.39.0 (CodeQL is skipped, so it cannot be verified) and setup-node 7.1.0 (pinned SHA
not verified). @clerk/backend 3.26.0 needs a regenerated lockfile. Dependabot PRs cannot read
`CLERK_TEST_SECRET_KEY`, so their quality and runtime-role checks fail until it is added as a
Dependabot secret in GitHub settings.

First-user provisioning is still blocked at the temporary-password step: the replacement for the
Stage 1 helper (see `docs/runbooks/deployment.md`) needs a reviewed design and the human's approval
before any code is written.

## v1 combined finish merged — 2026-10-24

PR #149 (`codex/v1-combined-2`) merged into `main` as `b11f9f0` at 2026-10-24T14:12Z. CI on
`43633fa` (the last commit before the merge) was green: quality (unit 215 files / 1,502 tests;
integration 323 passed, 45 intentional opt-in skips; browser 365 passed, 16 skipped), secret scan,
SAST, dependency audit and runtime-role proof. CodeQL was skipped. CI was not re-run on the merge
commit itself. Production was not contacted. Nothing was deployed or migrated in production.

Browser tests skipped on purpose (needs a Clerk step-up, and the Clerk test users have no second
factor). These are skips, not passes. Fix: give the test users a Clerk test phone number as the
second factor.

After v1:

- login-mfa (both tests)
- staff "Owner can manage invitations"
- staff invite-link test (also needs a Clerk-account cleanup step; it lost its invalid, revoked and
  expired link checks while skipped)
- production-reconciliation ("persists through refresh" and the A11 workspace test)
- setup-readiness "adds a provider and a station account"
- management-reporting CSV export
- offline cash entry (out of v1 by decision) and SMS (not wanted)

Triumph Energy, trading as T.E.I Oils, is the first customer of the platform, not its owner.
Runbooks prepared (not run): `docs/runbooks/v1-migration-and-release.md` (updated to 0071) and
`docs/runbooks/v1-first-user-provisioning.md`.

Decided in chat on 2026-10-24 (DEC-048): keep the "by ShandaHR" byline; owner sign-off name and date
not needed for v1; alert emails stay off at go-live; backup credential in a dedicated R2 bucket with
a write-only key and an offline restore key; staff benefit rule as recorded; unused secrets may be
deleted after review.

Still open and owned by the human: rates for the estimate, MFA (decision: off for now, no paid
Clerk plan, no second provider; see DEC-047 and the release runbook section 3a), production
migrations, first-user provisioning, deploy, training, trial week and go-live.

## v1 delivery baseline — 2026-10-21

Integration branch: `codex/clerk-only-auth-20261017` (contains all of `origin/main`,
55 commits ahead, clean at start). Scope and decisions are in DEC-044. Production
was not contacted. Nothing was committed, pushed, merged or deployed.

Verified locally on a disposable PostgreSQL 18.6 cluster (UTC, roles from
`scripts/db/bootstrap-test.sh`, migrations 0000–0040, migration-owner metadata
step applied), with `DATABASE_URL` pinned away from Neon:

| Gate | Result |
| --- | --- |
| `pnpm typecheck`, `pnpm lint`, `pnpm format:check` | PASS |
| `pnpm db:check` | PASS |
| `pnpm test:unit` | PASS: 170 files, 1,193 tests |
| `pnpm build` | PASS |
| `pnpm test:integration` | PASS: 222 passed, 40 intentionally skipped (first-user provisioning, role-specific read-performance and navigation-snapshot suites are opt-in); needed three fixes below |
| `pnpm test:e2e` | NOT GREEN: 259 passed, 77 failed, 21 did not run, 4 skipped. A rerun of the failures gave the same result, so it is not caused by the machine sleeping. |

Baseline defects found and fixed in this pass (all pre-existing on the branch):

- `a6-expenses` test read an `id` it never selected; the recurring-cost adjustment
  then failed with 404 because adjusting a recognition that had already been
  reversed was not allowed. `adjustRecurringCostRecognition` now corrects from the
  latest recognition for the date: an active one is reversed and replaced, a
  reversed one is only replaced. The later summary assertion now expects 73.3343.
- `profitability-api` seeded the second tenant's sale against the first tenant's
  product, so the product-grouped report correctly hid it. The fixture now gives
  the second tenant its own product.

### v1 build progress (2026-10-21, uncommitted on the branch)

Done and tested (unit 1,310 and integration 259 passing, 40 intentional opt-in skips; 15 browser checks on the new screens; lint,
format, `db:check`, typecheck green):

- Guided "Station setup" screen (Settings): fuel types, prices, tanks, pumps and nozzles, shifts,
  supervisor in charge; plain language, no codes shown. Browser tests run on sample API answers.
- Station responsible supervisor (migration 0041, `Setup.SetResponsibleSupervisor`).
- Credit and prepaid sales name the customer and are checked against the credit limit or prepaid
  balance when entered; approved fuel names its beneficiary (migration 0042). Approved fuel is shown
  as a benefit cost in the Profit statement.
- Cash handover between people (migration 0043): `SubmitCashHandover`, `AcceptCashHandover`,
  `ResolveCashHandover`, `CancelCashHandover`. The receiver must be a different person from the
  sender; a count that differs from the expected amount needs a reason and goes to review; accepted
  or settled handovers post a cash movement between the two locations. "Handing over cash" card on
  the station cash screen. Role permissions were already in place (attendant and supervisor submit;
  admin and owner accept and resolve).
- Tank calibration (migration 0044): `SetTankCalibration` stores a versioned dipstick chart
  (insert-only, older dips keep their litres); `RecordTankDip` accepts a dipstick reading and works
  the litres out by exact straight-line interpolation between chart rows, refusing readings outside
  the chart. Tank cards show a green, yellow or red stock-versus-book signal from each tank's
  acceptable difference.
- Landed cost build-up: `RecordReceiptCost` accepts fuel cost plus freight plus other direct costs
  and spreads the total over the litres that actually arrived; each tank gets its share.
- Supplier credit limits (migration 0045): `SetSupplierCreditLimit`, used/near (80%)/over status in
  the supplier summary, a credit-limit card on the supplier page and Action Center alerts. A limit
  warns; it never blocks a purchase.
- Supplier due-today, due-soon and 1-7/8-14/15-30/30+ day ageing in the summary data.
- Operations alerts in the Action Center: late reports, cash shortages, dip-versus-book stock with
  tolerance colours, low stock, overdue card/mobile settlement, supplier due dates and credit
  limits. Thresholds are defaults in code (7-day due soon, 3-day settlement lag, 1-day report
  grace) until the client chooses.
- Expenses screen now has "Regular costs" (add a monthly cost, add each month, count it in
  spending) and "Approval limits" (extra identity check and second-approver thresholds), on top of
  the commands that already existed.

- Activity log (Settings, organisation-level audit permission only): the signed audit log in plain
  words with who, when and the before/after values; secret-looking fields are never shown; paged
  and filterable by area. Station-level administrators and supervisors are refused.
- Reminder settings (migration 0046, `Setup.SetAlertSettings`, Settings > Reminders): when supplier
  invoices count as due soon, how late a card payment or daily report must be, and the smallest
  cash shortage worth flagging. Organisation-wide (needs organisation-level `tenant.manage`);
  defaults apply until saved; the Action Center and the supplier due-soon window read them.
- Offline drafts, stage 1: the daily operations screen keeps a copy of unsent entries on the device
  (24 hours, tied to the saved record version, cleared once the server save succeeds) and offers
  them back after a crash. The copy is kept per person (membership), station and shift. Not
  browser-tested; the storage rules are unit-tested.
- Offline drafts, every screen (2026-11-03, uncommitted): `PageDraftKeeper` (`src/platform/drafts/page-draft-keeper.tsx`,
  mounted in `WorkContextProvider`, `src/modules/context/client-context.tsx`) keeps unsaved typing on any page, per signed-in person (Clerk user id), station
  and page. It is offered back with Restore/Discard, never applied silently; it expires after 24 hours; it is cleared
  when a save succeeds (the form that was saved is dropped, other half-typed fields stay). Passwords, one-time
  codes, card and file fields are never kept. The deliveries and reconciliation screens keep their own drafts and are
  skipped. The storage rules are unit-tested; the restore into live React forms is NOT browser-tested yet. No UI-locked
  file was touched by this work.
- Offline drafts, stage 2 (narrow): if a daily-report save fails because there is no connection, the
  exact commands, idempotency keys and running record version are queued on the device
  (`src/platform/drafts/outbox.ts`, per person, 7 days, 20 entries) and sent again when the browser
  comes back online or on "Send now". A refused old version shows as a conflict for a person to
  resolve; nothing is overwritten and conflicts are never retried. Other screens (cash counts,
  handovers) are not queued yet. Queue rules are unit-tested; the offline-to-online flow has not
  been run in a browser.

- Documents (migration 0047): `app.documents`, append-only private files (photo, PDF, DOCX; 10 MB)
  attached to a fuel delivery, bank deposit, cash handover, daily report or expense at one station.
  Validated by the same checks as expense receipts, stored under a random private key, opened only
  through a short-lived link after the viewer's station access is checked, uploads audited. Reusable
  `DocumentAttachments` component, shown on new delivery drafts, bank deposit details and the daily report review step. Tested
  against the real database with a fake storage port; real R2 is not exercised locally.
- Net current position report (Reports > Financial Statements; CSV, PDF and XLSX): cash not yet
  banked + card/mobile payments not yet received + owed by credit customers, less owed to suppliers
  and prepaid customer balances. Shown as unavailable (never zero) for a single station, because
  customer balances are organisation-wide. Stock at cost and unpaid expenses are not included.
- Staff fuel benefit month-end expense (proposed design, DECISIONS.md "Staff fuel benefit accounts"):
  `/customers/staff-benefit/expense` shows, per staff benefit account and station, the fuel taken in a
  closed month valued at restated cost, and an owner or administrator can enter it as one SUBMITTED
  expense (command `SubmitStaffBenefitExpense`, no migration). Double entry is refused; approval,
  posting, correction and reversal use the ordinary expense workflow. Tested against the real
  database (permissions, tenant isolation, station-timezone month boundary, double entry, reversal and
  re-entry); not yet run in a signed-in browser. No link to it from the locked staff benefit page;
  it is reached by its address until the owner approves a link there. Clearing the staff member's
  credit balance is an open owner question.
- Alert email, built but OFF (migration 0071, ADR-020 still PROPOSED): the recipient-list function
  (`app.alert_digest_recipients`, SECURITY DEFINER, fixed columns), the sent-log table, the
  organisation switch (starts off) and each person's own switch, the secret-protected daily route
  `/api/cron/alert-digests` (07:00 Harare = 05:00 UTC in `vercel.json`) and a new page
  `/settings/alert-email` (the Settings screen is locked, so the page is not linked from it; every
  email links to it). The email names the kind of problem and links to it: no amounts, no names.
  Tested locally only (15 integration tests, unit tests). Nothing is applied to production. Still
  needed before go-live: the ADR-020 security review (especially the digest actor in
  `src/modules/identity/digest-actor.ts`), CRON_SECRET and Resend settings in production, and the
  `alerts@fuel.shandahr.com` sending domain (DNS).
- Browser checks (Playwright, sample API answers, no Clerk user needed) for the cash handover card,
  activity log, document attachments and reminder settings, including accessibility and overflow
  checks at 320, 390, 768 and 1280 px. These caught one real mistake (a function passed from a
  server page to a client component) before it reached a signed-in page.

Found already built while checking (not new work): CSV, PDF and XLSX report downloads with step-up,
and the report activity log. They have not been re-verified in a browser in this pass.

Not yet enabled: alert email (built, off; needs the ADR-020 review, DNS and the owner's switch). Not yet built: dashboard tiles (left alone: the
owner-approved dashboard already has a needs-attention area), offline queue for screens other than the
daily report, employee profiles polish, documents on supplier payments (they have no station, so
need a design choice) and handovers, a Clerk-backed run of the signed-in browser suite.

Open items for the owner: alert thresholds and default tank tolerance are placeholders; email
delivery needs a security design (a scheduled job must read across organisations); the browser
suite needs real Clerk development users.

E2E classification (harness/environment, not product regressions): the
authenticated specs need real users in a dedicated Clerk development instance
(`E2E_CLERK_USERS`), and several specs (for example `smoke`) still expect the old
unauthenticated "Demo user" shell that Clerk-only authentication removed. The
browser suite cannot be called green until those users exist and stale specs are
updated.

### Daily report (2026-10-24, on `codex/v1-daily-report`)

A one-page, read-only daily report per shift, in the layout attendants send on WhatsApp, at
`/operations/reconciliations/<id>/report?tenantId=…&stationId=…` (`src/modules/forecourt/daily-report*.ts`,
`ui/daily-report.tsx`). It shows price and pump opening/closing/litres per product, litres per
product, expenses, counted cash and excess/shortfall, drop, dips (mm and litres), attendants,
supervisor and a month-to-date block (approved shifts plus this one). "Copy as WhatsApp text" and
Print/PDF are client-side; nothing is sent anywhere, so DEC-044's exclusion of WhatsApp alerts is
not affected. No schema change. Choices to confirm with the owner: **Drop** is every cash handover
submitted on the station's calendar day (handovers are not linked to a shift); a tank's **opening
and closing dip** are the earliest and latest dip linked to the shift. A "Daily report" link was
added to the control room and the reconciliation workspace (owner-approved edit of two locked
files; manifest re-baselined). Validated: unit tests, typecheck, lint, format, UI-lock guard, and
an integration test in `a5-production-reconciliation` on a fresh local PG18 database.

### Reports expansion (2026-10-22, committed on the integration branch)

Ten plain-table reports were added next to the original eight, through one shared layer
(`src/modules/reporting/table-reports/`): Tank Dip History, Stock Movement History, Delivery
Variance, Expenses by Category, Supplier Statement, Customer Statement, Cash Custody & Handovers,
Bank Deposits and Daily Reconciliation. Each uses the same tenant/station authorisation as the
management report and downloads as CSV, Excel or PDF through the existing step-up and audit path.
Statements carry exact running balances computed in SQL. Customer balances have no station
dimension (ADR-017), so a station-filtered customer statement shows an explanation, not figures.
Cash reports use the station's timezone for dates (the older banked-cash figure in the management
report still uses the UTC calendar date). Covered by `a10-management-reporting` (22 tests).

Not built, waiting for an owner rule: **sales by attendant** (how a shift's sales are split when
several attendants share it) and **customer ageing** (how payments are applied to older charges).
Supplier ageing already exists in the supplier summary.

### Release drafts, dependency bumps and offline sending (2026-10-22, committed on the integration branch)

- Drafts, nothing executed: `docs/runbooks/v1-migration-and-release.md` (migrations 0025 to 0049 with
  file hashes, ordered steps, rollback rules, release record), `docs/v1-owner-decisions.md` (owner
  decision sheet) and `docs/runbooks/v1-uat-training-shadow-week.md`.
- Patch-level dependency bumps applied (Clerk, Resend, Zod, AWS SDK, upload-artifact). Held back:
  next and eslint-config-next 16.4, @types/node 26, dotenv 18, setup-python 7, setup-node 7.1, codeql 4.39.
  Typecheck, lint, format and the 1,350 unit tests pass.
- Offline sending: a second request to send queued saves now joins the run in progress, so a step
  cannot go twice when the screen loads and the browser reports "online" together. Still not run in a
  browser: the daily operations screen needs a signed-in Clerk user. Queueing cash counts and
  handovers needs owner approval and an unlock of locked screens (decision sheet, item 5).

## Finance backend completion candidate — 2026-10-19

The requested finance backend work is being implemented on branch
`codex/clerk-only-auth-20261017` in the clerk-only-auth worktree. The candidate
uses the existing expense recognition ledger for authoritative management
expense reporting, adds exact-decimal fuel-profit grouping with REV1/A12
lineage, extends browser exports to CSV/PDF/XLSX, adds immutable private expense
attachments (image/PDF/DOCX, multiple files, 10 MB per file, private R2 keys,
tenant/station authorization and audit evidence), and adds realistic recurring
expense demo scenarios plus append-only recurring recognition adjustments.

Till-to-expense payment, finance-wide period locking, tax treatment, role or
permission redesign, UI redesign, staging, and production deployment are not
part of this candidate. The 0039 attachment and 0040 recurring-adjustment
migrations are prepared but have not been applied. Database integration tests cannot run in this environment because
`DATABASE_URL` is unset, and R2 runtime credentials are not configured. Unit,
type, lint, schema, and generated-document checks are being run locally; this
candidate is not a production-release declaration.

## Finance read-path optimization candidate — 2026-10-18

Finance overview starts independent sign-off, cash, settlement and supplier
sections concurrently, reuses the shared shell's verified context tree and
streams its work list behind a truthful loading state. Partial restricted/error
states remain per section. Sign-off uses one SQL exchange for queues and existing
alternate-approver checks, preserving tenant-bound strong-authentication rules.
Cash summary batches five data reads into one permission-gated query. Customer
account summary batches account, product, station and recent-history sections
into one query and keeps monetary values as text. Finance read loaders use the
existing persisted authority snapshot rather than command-context station/entity
discovery transactions. Command loaders, schema, RLS and write behavior are
unchanged. The settlement workspace now requests /api/settlements/overview once;
the old summary and unmatched endpoints remain available with their array contracts.

Final checks: 954 unit tests, 8 focused runtime-role integration checks, and
23 synthetic browser checks passed. TypeScript, focused ESLint and the production
build passed. Browser checks used the installed Brave Chromium binary through a
temporary Playwright config because the bundled browser was absent.

Eight focused synthetic local integration checks passed with actual app_runtime
connections, including exact four-decimal Customer limits, context mismatch and
cross-tenant denial. The repeatable opt-in suite is:
`RUN_FINANCE_READ_TESTS=1 CONSOLIDATED_CONTEXT_READS=1 DATABASE_PREPARED_STATEMENTS=1 pnpm exec vitest run --config vitest.finance-read.config.ts`
It requires explicit local DATABASE_URL for fixture setup and a separate local
FINANCE_RUNTIME_DATABASE_URL using app_runtime. No Neon or production database
was contacted. Existing broad command suites also exposed owner/runtime harness
and write-ACL prerequisites; those attempts are not a passing command-suite gate
and no privileges or command code were changed to compensate. The focused read
suite avoids those command-fixture dependencies. Normal authenticated application
latency remains to be measured after restarting the rebuilt local server.

## Dashboard API read consolidation — 2026-10-18

The effective driver fix now adapts the exact unsafe(query, parameters) calls
used by Drizzle: Postgres.js otherwise defaults those calls to prepare=false,
even when the client enables preparation. A non-mutating adapter supplies the
per-query option on root and transaction/savepoint clients. SQL and parameters
are passed unchanged, and all BEGIN/context/COMMIT behavior remains unchanged.
Combining BEGIN with context establishment was rejected by automatic approval
review and was not applied. Identity mapping and navigation authority for GETs
are now one parameterized SELECT using the existing identity and RLS functions;
the verified actor carries that persisted snapshot to existing binding decoders.
Mutation authentication retains its original independent discovery behavior.
Six rolled-back local runtime/RLS integration tests passed, including the actual
Drizzle query path, cross-actor reuse, unprovisioned identity denial and a catalog
assertion that a named prepared plan exists. Neon warm/cold latency remains to
be verified through normal authenticated application requests.

Further local evaluation adds DATABASE_PREPARED_STATEMENTS=1 as an explicit
opt-in; the default runtime behavior remains prepare=false. This avoids the
installed Postgres.js driver repeating parameter-description exchanges on warm
prepared queries. Only the ignored local worktree environment enables it.
Five local synthetic snapshot/RLS isolation tests passed with prepare=true.
Operations now also batches shifts and permission-gated reconciliation data.
For the instrumented API routes, profileSql=1 explicitly repeats selected data
reads using EXPLAIN ANALYZE in the same RLS transaction and logs only durations.
This diagnostic is ignored outside APP_ENV=local. Diagnostic request totals are
not comparable to ordinary page totals because EXPLAIN executes reads again.
Authenticated Neon timing and pooler compatibility evaluation remains pending.

Operations overview and inventory read-context callers now reuse the existing
RLS navigation snapshot for fresh membership/permission authority when
CONSOLIDATED_CONTEXT_READS=1. Active station scope is established in the first
data transaction context exchange; inactive/historical stations retain the
original RLS station lookup. Operations station metadata and recent business
days are returned in one SQL exchange. Command authorization paths are unchanged.
Obsolete control-room effect requests are aborted; duplicate-request elimination
has not been verified in a browser. Local-only stage timings remain temporarily
enabled for evaluation, including separate Clerk-header and identity-mapping
stages. No new migration or production operation is part of this change.
Post-change authenticated latency measurements are still pending.

## Dashboard context reuse and consolidation candidate — 2026-10-18

The authenticated shared shell now passes its verified discovery snapshot to a
navigation-scoped client provider. The header, Customers list/detail, Suppliers
list/detail, Cash, Settlements, dashboard fallback and report station filters
consume it through the same route-selection validator as the server. No global
identity/permission cache is introduced; data endpoints still authorize every
request. Snapshot changes refresh consumer effects, and selector retry explicitly
requests fresh discovery. Live development Customers navigation issued no
/api/context requests; its server and data requests remain multi-second, so no
instant-navigation or database speedup claim is made.

Migration 0034 adds a SECURITY INVOKER navigation snapshot function, with fixed
search path, transaction-local context restoration, PUBLIC execution revoked and
existing RLS retained. It was applied through the canonical migration runner as
migration_owner to the explicitly confirmed Neon development endpoint
(ep-weathered-tooth-b200pl69, shanda_fuel, eu-central-1). The local worktree now
enables CONSOLIDATED_CONTEXT_READS=1. Identity mapping remains a separate existing
read; memberships, permissions and organisation/station rows share one snapshot
call. Application permission filtering and per-endpoint authorization remain.

The first Neon fixture run timed out; after timeout correction it exposed that
migration_owner cannot SET ROLE app_runtime. No Neon role grants were changed.
Automatic approval review blocked migration until the security gate passed.
With explicit user approval, an isolated PostgreSQL 18 cluster was created on
127.0.0.1:55438 with synthetic data and canonical migrations. All five snapshot
integration tests passed under app_runtime/FORCE RLS, including tenant/actor
isolation, expiry/revocation, caller-setting restoration and failure rollback.
The approved Neon migration then succeeded; its function is not SECURITY DEFINER
and app_runtime EXECUTE was verified. Runtime read probes succeeded.

895 unit tests, TypeScript and targeted ESLint passed before migration. Final
post-migration checks are recorded in the task report. Browser remeasurement was
blocked because local browser use was disabled in Work settings. No production
contact, commit, push, merge or deployment. No instant-navigation claim is made.

# Workplace all-stations default — 2026-10-18

Multi-station sign-in now offers All stations alongside individual stations.
The picker appears on each sign-in when more than one station is available,
including when a prior station context is remembered. A 10-second countdown
selects all stations for the remembered authorised organisation, or the first
authorised organisation when none is remembered. The existing `/api/context`
validation and reporting dashboard aggregation path remain in use; no auth,
permission, RLS, schema, or database behavior changed. Focused entry tests,
targeted ESLint, and TypeScript checking passed. Next route type generation could
not write `next-env.d.ts` in the managed worktree due filesystem permissions.
No production access, migration, merge, push, or deployment.

## Navigation redirect classification — 2026-10-18

Reproduced Daily Operations bouncing through login/workplace to Today in the
authenticated development browser. The shared shell no longer labels every
context/database/permission error as signed-out: only UNAUTHENTICATED redirects;
other failures are observed and thrown to the error boundary, without rendering
protected content. Clerk verification replaces the shell's unsuffixed-cookie
shortcut. Sidebar links use the server-verified remembered context when the URL
has no explicit scope; explicit URL selections never merge with old scope IDs.

Validated 880 unit tests, typecheck and targeted ESLint. In the live authenticated
browser, Bindura Daily Operations rendered its business day, shift board and
history and remained on its route. Other destinations share the corrected gate
but have not all been individually browser-verified. Database latency remains a
separate issue; no permission/RLS relaxation, migration or production change.

## Focused inventory valuation reads — 2026-10-18

The valuation page no longer starts a separate full management report for tank
cards. Its existing no-store valuation endpoint supplies tanks, cost streams and
revaluation history in one SQL statement. Tank data is restricted to the selected
station, uses station-local day boundaries, and excludes financial report sections
and movement/delivery identifier arrays. Exact numeric values are cast to text
before JSON aggregation. Tank cards consume this shared response; switching
stations remounts the workspace so prior-station data cannot remain visible.

The station lookup and authorized inventory snapshot share a tenant transaction;
legal-entity/station settings are applied after permission verification. This
reduces that portion from nine database exchanges to six (including transaction
boundaries), excluding identity/membership work, and eliminates the management
report request entirely. Commands, RLS, authentication and permissions are not
weakened. Context discovery and first connection latency still remain; no final
live page speedup is claimed.

Validation: 878 unit tests and eight valuation PostgreSQL integration tests pass,
including station isolation, persisted lineage and string-valued tank quantities.
Typecheck and targeted ESLint pass. Tests used a fresh isolated local database;
initial reruns against an older test database encountered retained fixture keys.
No migration or production change. Live authenticated browser timing remains to
be remeasured.

## Shared navigation read deduplication — 2026-10-18

All sidebar destinations share request/render-local reuse of verified identity
mapping and tenant membership reads. GET handlers receive isolated asynchronous
read stores; server renders use React request-local cache. No cross-request
authorization cache or command cache is introduced. Shell/context discovery also
reuses identical render inputs. Daily Operations obtains database time with its
station read and reuses a business day already loaded; daily reports authorize
and read within one scoped transaction instead of two. Permission checks and
tenant RLS remain enforced.

Validation: 878 unit tests passed; fresh PostgreSQL migration/integration run
passed 148 tests with 23 provisioning skips. Typecheck and targeted lint passed.
An explicitly opted-in read-only Neon development benchmark confirmed two
identical membership reads use 4 statements with reuse versus 8 without it.
This is a shared-read query budget, not a measured end-to-end navigation speedup.
Live authenticated timings across every sidebar destination remain unverified.
No production changes, database policy changes, merge or deployment.

Follow-up browser validation: all 10 account-menu/tablet-navigation fixture
checks passed, including keyboard/focus, mobile sizing and accessibility. The
first tablet run exposed the Next development badge covering the sidebar
control; it now renders bottom-right. These fixture tests do not establish
authenticated database latency or every destination's full data flow.

## Authentication/membership round-trip reduction — 2026-10-18

Clerk identity mapping now calls the existing explicit-argument SECURITY DEFINER
resolver as a single read, removing BEGIN/context-setting/COMMIT overhead. The
reviewed resolver does not consume those connection settings and its owner-only
RLS policy is unchanged. After verified membership and tenant context setup,
role assignments and temporary grants load via one UNION ALL query rather than
two sequential queries; expiry/revocation predicates and native timestamp types
are retained. Twenty focused tests, ten PostgreSQL isolation integration tests,
typecheck and targeted lint passed. No migration, policy/permission relaxation,
production access or deployment. Live station-switch timing remains unmeasured.

## Station-switch validation narrowing — 2026-10-18

The default context-switch validator now resolves membership for the requested
organisation directly and reads only the selected station/legal entity where
specified, rather than discovering every active company membership first.
It still filters rows through live permissions under tenant RLS and validates
the selection against route policy. The dependency-injected discovery path is
retained for existing tests. Spinner text now explains that access is being
checked before switching. Ten focused context tests, typecheck and targeted
lint passed. Live latency remains unmeasured; membership-resolution and server
navigation round trips still remain. No production or schema change.

## Consolidated Owner dashboard request — 2026-10-18

Dashboard cards/chart now load through one no-store /api/dashboard request.
An explicit AsyncLocalStorage scope reuses default tenant authority resolution
only for the identical Request object and tenant within that execution; injected
resolvers and time overrides bypass reuse. No global/cross-request identity
cache is introduced. Individual domain permission checks and RLS remain intact.
The chart reads only the existing authorized sales projection instead of all
management report sections. Independent section errors remain explicit, and
aborted station changes do not apply old results. Twenty-five focused tests,
typecheck and targeted ESLint passed. Live authenticated performance and database
integration for this new aggregate endpoint remain unverified; no speedup number
is claimed. Station selection/context-discovery waterfall is not yet optimized.
No migration, production contact, merge or deployment.

## Dashboard all-stations selector — 2026-10-18

The dashboard route now opts into the existing reporting all-stations context
policy. Its context selector can switch between All stations and individual
stations; the existing dashboard aggregate API path is used when no station is
selected. Station command routes remain station-required, and server report
authorization/RLS are unchanged. Twenty-two context/dashboard model tests,
typecheck and targeted lint passed. Live Owner browser aggregation was not
verified in this slice; permissions were not broadened and no data was invented.

## Tablet labeled navigation — 2026-10-18

Tablet icon rails now offer Expand menu, opening the existing accessible modal
with labeled navigation and expanded groups. Selecting a destination closes it;
Escape restores focus to the separate tablet trigger. Desktop collapse and phone
More controls are unchanged. The 1113px browser regression passed, including
label visibility, Escape/focus and navigation dismissal. Typecheck passed after
Next generated route files settled; no authorization or database changes.

## Automatic sign-in after manual activation — 2026-10-18

After successful activation, the browser attempts Clerk credential sign-in with
the password still in the submit handler's memory, activates completed sessions
and replaces the route with /workplace. Incomplete challenges go through Clerk's
SignIn component; failed automatic sign-in shows account-created messaging and
a login link without exposing the activation form for resubmission. No passwords
are persisted or logged. Three focused tests (success, fallback, second factor),
typecheck and targeted lint passed. Live employee activation was not repeated.
The existing workplace planner already skips choice for one available station.
Latency investigation found repeated sequential membership/context queries;
no cross-request authorization cache or security bypass was introduced.

## Staff-code regeneration verification handling — 2026-10-18

Regeneration now establishes existing PRIVILEGED_OPERATION Clerk assurance
before calling the command. A regression test also identified and fixed a missing
return of the transaction result: generated credentials had not reached the UI.
The verification takes place
before calling the membership.manage-protected command. The details sheet
remains open for errors and displays command feedback rather than hiding it
behind the backdrop; success closes details and opens the fresh code dialog.
Duplicate regeneration clicks are disabled while busy. MFA requirements remain
unchanged. Command regression for preserved staff number/new code/audit passed;
typecheck and targeted lint passed. Live authenticated UI acceptance remains
unverified; an Owner without MFA cannot satisfy the existing strict-MFA policy.

## Clerk manual activation name requirement repair — 2026-10-18

Actual development activation failed with Clerk form_data_missing: last_name is
required by this instance. Full names had been sent only as firstName. Provider
creation now splits a supplied full name into firstName and lastName while
preserving explicitly supplied names and never inventing a missing surname.
Provider failures log only stage, status and bounded error codes, not input,
credentials or raw provider messages. Activation UI distinguishes backend setup
failures from incorrect codes. Failed provider creation rolls back the attempt
transaction and does not spend an incorrect-code attempt. A disposable Clerk
development signup with the corrected name mapping succeeded and was removed;
no employee identity/password was changed. No migration or production action.

## Shareable staff invitation text — 2026-10-18

Copy invitation now produces labeled staff number, activation code, explicit
UTC expiry, the current application's /join link and password-setup instructions,
with one-time/five-failure and privacy guidance. Clipboard failures are surfaced
instead of silently ignored. No credentials are persisted or logged by formatting.

## Optional custom staff numbers — 2026-10-18

Staff invitation defaults to Staff number, with an optional number field;
blank input preserves automatic generation. The selector is now Invite using
with Staff number and Email options. Custom numbers normalize to uppercase,
accept 4–32 ASCII letters/digits/hyphens/underscores (starting alphanumeric),
and remain globally unique in the existing registry. Migration 0032 updates
registry constraints and reservation/activation capability validation without
changing ownership, grants or RLS. Duplicate numbers return a conflict.
Fourteen focused unit tests, typecheck and the PostgreSQL runtime-role custom
reservation/duplicate/activation regression passed. Real Clerk signup was not
exercised. Migration 0032 applied successfully to the configured Neon development
database. No production access or deployment.

## Settings account-context redirect repair — 2026-10-18

Settings now reads its authenticated account through a shared identity helper
that sets transaction-local actor context and clears tenant/scope context before
the self-only query. A mapped but missing account fails FORBIDDEN rather than
UNAUTHENTICATED, avoiding the Settings → login → workplace redirect cycle.
Audited other app.users reads/joins in Staff, Daily Operations, Operations
Overview and Costing: these already execute within authorized tenant
transactions. No equivalent unscoped account read was found there. Ten focused
unit tests, typecheck and targeted ESLint passed; live authenticated browser
verification is blocked because local browser use is disabled in Work settings.
No schema/security-policy change, production access, push, merge or deployment.

## Permanent activation lockout — 2026-10-18

The latest human decision supersedes the timed staff-number budget below:
five incorrect activation codes permanently burn that invitation's code hash.
Only issuing a replacement code starts a fresh attempt budget; time passing
does not unlock it. Migration 0031 stores the bounded failure counter, uses
row locking for concurrent attempts and an owner-only SECURITY DEFINER
capability under FORCE RLS. Incorrect attempts commit even when the command
returns an error. Existing manager replacement and audit flow is retained.
The per-client twenty-attempt/fifteen-minute throttle remains a separate layer.
Local fresh-migration, lockout/replacement/concurrency and runtime-capability
checks passed, as did historical upgrade tests, focused unit tests, typecheck,
ESLint and Drizzle metadata checks. Migration 0031 was applied to the configured
Neon development database; 32 migrations and the guard/counter were verified.
No production change or deployment.

## Friendly staff activation — 2026-10-18

New manual activation codes use eight unambiguous characters grouped as
`7K3M-9R2X`. Case, spaces and optional hyphens are normalized; existing 40-hex
codes remain valid until their existing expiry. Hash-only storage, 72-hour
expiry and one-time acceptance are unchanged. Activation now enforces persistent
limits in every environment: five attempts per staff number and twenty per
client address per fifteen-minute window, failing closed on database errors.
Login links directly to activation, with a return-to-login link on that form.
Focused domain/login/command/rate-limit tests passed (24 tests); the PostgreSQL
cross-client per-staff throttling regression passed, and browser navigation
login → activation → login passed. Real Clerk account creation/login was not
exercised by those browser checks. No schema migration or production action.

## Clerk-only development candidate — 2026-10-18

Human-authorized branch `codex/clerk-only-auth-20261017` replaces runtime
authentication with Clerk only. Candidate migration 0030 moves internal users
to `app.users`, preserves business relationships and removes disposable legacy
credentials and provider mappings. The hard-coded production Owner CLI is
removed; configurable development seeding supports preview and explicit apply.
See `docs/runbooks/clerk-only-cutover.md`. This is repository implementation,
not a production deployment or claim that Neon/provider acceptance is complete.
No production credentials, roles, data or deployments were changed by this work.

Local verification for this candidate: 857 unit tests passed; PostgreSQL
integration tests passed (145 passed, 23 explicitly opt-in provisioning tests
skipped); fresh migration and seeded upgrade rehearsals passed. Typecheck,
Drizzle consistency check, ESLint and production build passed.
Account-menu and business-day-lock browser UI checks passed (13 tests).
Authenticated
Clerk login/MFA browser acceptance still requires dedicated test users and fresh
MFA evidence; synthetic UI checks are not a substitute for that acceptance.
Neon development migration 0030 was subsequently applied with explicit human
approval: 31 journal entries verified and obsolete credential tables absent.
Username-only development Owner seeding now accepts NULL email, preserves the
Clerk identity mapping and records a signed audit event. The focused PostgreSQL
regression test, typecheck and targeted ESLint passed. No new migration was
needed: the existing user email column is already nullable.
Changes remain on the isolated branch and have not been pushed or deployed.

## 1. Snapshot

This file is a conservative status snapshot based on the latest project conversation. It is intentionally stricter than a progress report: discussion alone does not count as implementation, and implementation alone does not count as release completion.

Status labels:

- **VERIFIED COMPLETE** — directly validated by tests/review/production evidence.
- **REPORTED COMPLETE** — an implementation agent reported completion but final independent/integration evidence is not yet complete.
- **PARTIAL** — meaningful work exists, but a required gate remains.
- **NOT STARTED** — no implementation evidence.
- **UNKNOWN** — insufficient evidence.

## 2. Repository and release identity

### VERIFIED COMPLETE

- PR #95 merged the documentation-only canonical knowledge-base change.
- PR #96 merged the documentation-only canonical status synchronization at
  main `8b9d163763cb4fab52b96aed225f7553f0069e65`.
- The canonical knowledge base is `AGENTS.md`,
  `docs/PRODUCT_SPEC.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`,
  `docs/CURRENT_STATUS.md`, and `docs/IMPLEMENTATION_PLAN.md`.
- No competing active repository-wide source of truth remains, and the
  temporary nested knowledge-base copy is absent.
- The documentation merge did not change deployed application behavior.

### Current production security closeout — 2026-10-09

The current production Stage 1 security closeout is **PASS**. The historical
Stage 1 failure is preserved as historical evidence and is **SUPERSEDED** by
the current verified result recorded in
[`docs/release-readiness.md`](release-readiness.md).

Current production release SHA:

`2c7304916c191c66907d9582a3e7c26225c6eb59`

Current production evidence:

- The migration journal ends at `0024`.
- Migrations `0022`, `0023`, and `0024` were each verified once with their
  expected hashes.
- Migration `0025` is **NOT APPLIED** and remains intentionally deferred.
- An active `OWNER` exists and OWNER MFA enrollment is verified.
- The `T.E.I Oils` tenant is active and four active stations are confirmed.
- `app_runtime` least privilege is verified.
- All 67 app tables use RLS and `FORCE ROW LEVEL SECURITY`.
- `/api/health` returns HTTP 200 and `/api/readiness` returns HTTP 200 with
  database readiness `ok`.

Still open and not implied closed by this documentation update:

- `job_runtime` temporary quarantine is effective: its password was rotated,
  the replacement credential was not exposed, post-rotation sessions were `0`,
  the deployed web app uses `app_runtime`, no active `job_runtime` consumer was
  found, and health/readiness/normal authenticated app load passed.
- Controlled release may proceed with a documented security exception. This
  does not fully remediate `job_runtime`; provider-level permanent hardening is
  mandatory, and the role must remain unbound until that hardening completes.
- Authenticated final production smoke remains open.
- The #114, #113, and #111 release work remains open as applicable.
- Final production release readiness is not declared complete.

## 3. Production application baseline

### VERIFIED COMPLETE

- The historical production application release before the documentation-only merge was
  `53cf4382487271bed68160386cc41c447ab542e2`.
- The current verified production release is
  `2c7304916c191c66907d9582a3e7c26225c6eb59`.
- The production Vercel deployment for that application release was reported
  READY and the production alias `https://fuel.shandahr.com` was verified.
- Do not treat the documentation merge SHA as a deployed application release.
- PR #94, which added the PostgreSQL 18 provider-membership preflight recognition/tests, was merged before this release.
- Production migration `0021_security_first_user_provisioning.sql` is applied
  exactly once with approved SHA-256
  `a51bee68bbfec23cfeabaa7a54039aca3672b7e8b4e386a5d2c36b01bd5d7caa`.
- Production PostgreSQL is Neon PostgreSQL 18.6.
- Security checks after migration reported:
  - Force RLS checks passing,
  - helper ACL checks passing,
  - fixed security-definer search paths passing,
  - no PUBLIC bootstrap access,
  - no app_runtime bootstrap access,
  - bootstrap sentinel not consumed,
  - the historical pre-provisioning checkpoint recorded no real production
    user at that time; the current active OWNER state above supersedes that
    checkpoint.

### Important release constraint

Production migrations are not automatic. A deployed web release must not be assumed to imply a database migration occurred.

## 4. First-user production access

### VERIFIED COMPLETE

- Migration 0021 security model has been validated locally on PostgreSQL 18.6.
- Exact Neon/PostgreSQL 18 provider membership behavior has been reproduced and covered by preflight tests.
- The selected temporary credential model is an ephemeral password assigned to `first_user_provisioner` and restored to `PASSWORD NULL` afterward.
- The runbook/operator procedure includes mandatory cleanup on both normal and abnormal exit.
- Security evidence is intentionally split across migration owner, provisioner, runtime, and supplemental diagnostics principals.
- Production connection handling was corrected for the actual Homebrew `psql` 16 behavior:
  - URI parsed into process-local libpq environment variables,
  - URL/password excluded from argv/files/logs,
  - duplicate query keys rejected,
  - `ssl`/`sslmode` conflicts rejected,
  - malformed/empty/out-of-range ports rejected,
  - unsupported parameters rejected,
  - parser and secret handling received independent Access Review GREEN.
- The read-only production role-discovery runner received Access Review GREEN.
- Human role discovery was executed against production and returned zero eligible unrelated-role candidates.
- The former unrelated-role spot check has been replaced by strictly stronger
  exhaustive `pg_proc` ACL-grantee validation, and the final Access Review is
  GREEN.

Verified production role state before provisioning:

- `first_user_provisioner` has LOGIN, NOSUPERUSER, NOINHERIT, NOCREATEROLE,
  NOCREATEDB, NOREPLICATION, and NOBYPASSRLS; its password is NULL.
- The approved Neon membership is `migration_owner` →
  `first_user_provisioner`, granted by `cloud_admin`, with `admin=true`,
  `inherit=false`, and `set=false`.
- No temporary provisioner password was assigned by the historical failed
  Stage 1 run.

The actual operator client is Homebrew `psql 16.15`. Human local validation
against PostgreSQL 18.6 verified success exit code 0, deliberate failure exit
code 3, fail-closed `ON_ERROR_STOP=1` behavior, and no false PASS continuation.

### Historical Stage 1 attempt — superseded by current PASS

The following entries preserve evidence from a prior fail-closed Stage 1
attempt. They are not the current Stage 1 result; the current verified result
is PASS as recorded above.

- The latest Stage 1 production run passed exact checkout/SHA and local
  migration-hash checks, migration-owner identity, provisioner attributes,
  password-NULL state, provider membership/capability checks, DB/schema
  capability checks, runtime-role assertions, migration 0021 exactly once,
  and nine expected relations with RLS plus FORCE RLS enabled.
- The run printed the production policy catalog and then failed closed with
  `FAIL: RLS/policy preflight failed` and `ERROR: division by zero`.
- Predicate-level evidence established nine valid policies, zero exact
  policies under the historical assertion, and zero unexpected prefixed
  policies. The historical assertion compared normalized `pg_policies.cmd`
  with raw `pg_policy.polcmd`: raw `'*'` is exposed as normalized `'ALL'`,
  so the exact-policy count was zero. This is a verified preflight
  normalization bug, not observed policy drift.
- The repository-local diagnostic now asserts `pg_policies.cmd = 'ALL'` and
  has regression coverage. The external operator helper was not modified;
  its owner must apply and review the one-line correction before a human
  Stage 1 retry.
- The failed run stopped before temporary provisioner password assignment.
  No cleanup is required from that historical run. Stage 2 had not run in
  that checkpoint, real-provisioning approval was not recorded there, and
  authenticated production smoke had not happened at that time.
- Stage 2 has **not** been run against production.
- The historical pre-provisioning snapshot recorded no real first production
  user; the current active OWNER is verified, while authenticated production
  smoke remains open.
- Authenticated production smoke (login/context/protected route/logout/re-login)
  has not been completed.

## 5. UI shell / PR #92 work

### REPORTED COMPLETE / PREPARED FOR INTEGRATION

A local integration candidate includes the reviewed PR #92 UI polish behavior, including:

- shared shell headings,
- removal of duplicate body titles where the shell owns the title,
- navigation groups closed by default,
- operation-child opening behavior,
- hidden children inert,
- route-title consistency,
- account-context clipping/wrapping fixes,
- responsive light/dark behavior.

Known test-only fixes from the earlier simulation were incorporated into local candidates.

### Not yet production-complete

PR #92 has not been treated as finally integrated/deployed in the latest production release state described here. Final integration must preserve current main’s first-user/security files and safeguards.

## 6. Customers Phase 0

### VERIFIED FUNCTIONAL BEHAVIOR

Customers Phase 0 implementation exists and has been exercised in local integration candidates with:

- Finance navigation entry,
- command/search entry,
- responsive list/detail,
- search,
- type/status,
- balances,
- prepaid litres,
- reservations,
- recent ledger/activity,
- tenant-authorised read API,
- loading/empty/no-match/permission/error handling.

Security/database evidence:

- tenant isolation passed,
- no cross-tenant leakage was observed,
- no new migration/RLS/auth/write semantics were introduced for Customers.

### A8 decimal-contract issue — VERIFIED FIX

A Customers summary integration assertion exposed monetary scale behavior.

Current confirmed contract:

- money uses `NUMERIC(20,4)`,
- derived balances serialize with four decimal places,
- verified example: `"125.3750"`.

Verification after the product fix reported:

- PostgreSQL 18.6 dedicated cluster used,
- 22 migrations passed,
- A8 integration: 1/1 PASS,
- real PostgreSQL customer summary coverage: PASS,
- tenant isolation: PASS,
- broader non-provisioning integration suite: 96 passed / 0 failed / 17 intentional provisioning skips,
- Customers unit tests: 15/15 PASS,
- lint: PASS,
- direct TypeScript check: PASS.

### PARTIAL integration state

The A8 product fix exists in the clean candidate worktree but final release integration/commit/deploy evidence is still pending. An unrelated existing edit in `src/platform/db/client.ts` was observed and must not be accidentally included unless separately justified/reviewed.

## 7. A3 meter-exception behavior

### VERIFIED COMPLETE — no product defect

Initial A3 failures (HTTP 500) were reproduced on both the candidate and exact main under a bad local harness.

Root cause:

- local migrations had been applied under the wrong role,
- a security-definer meter-exception trigger therefore had the wrong owner,
- PostgreSQL correctly rejected the operation.

With the expected PostgreSQL 18.6, UTC, bootstrap-role, migration-owner, and fixture setup:

- candidate focused A3: 5/5 PASS,
- exact main focused A3: 5/5 PASS.

Classification: **HARNESS/ENVIRONMENT**, not a candidate regression. No product fix is required.

## 8. Daily Operations Phase 0

### VERIFIED scope alignment

The Phase 0 Daily Operations scope is primarily UI/composition/workflow alignment, not new schema/accounting/ledger behavior.

The owner-workflow crosswalk includes:

- station/date/shift,
- supervisor/attendants,
- pump readings/litres/price,
- account/POS/EcoCash/approved fuel,
- expenses,
- dips/deliveries,
- reconciliation/variance,
- cash/banking/sign-off.

### Timezone correctness P0 — FIX READY / VERIFIED IN ISOLATION

A genuine P0 correctness issue was identified: shift times used browser-local `toLocaleTimeString` rather than station timezone.

A scoped fix was implemented and verified in isolation using the existing
`operation.station.timezone` / `app.stations.timezone` source.

Reported verification:

- no schema/migration change,
- no guessed timezone,
- invalid/missing timezone renders `—`,
- adjacent timestamps audited,
- focused tests 12/12 PASS,
- Daily Ops E2E 2/2 PASS,
- typecheck PASS,
- lint PASS,
- build PASS.

### PARTIAL

A clean timezone-only integration review/cherry-pick step is still required so
unrelated worktree edits do not leak into the release candidate. It is not
merged or deployed.

## 9. Clean Phase 0 integration candidate

### REPORTED COMPLETE / LOCAL CANDIDATE

A clean isolated candidate was created at documented HEAD:

`06447e1812d30d85532a593389bf35ab10e82422`

Base:

`53cf4382487271bed68160386cc41c447ab542e2`

It was reported to contain:

- PR #92 product work,
- the two known PR #92 test-only fixes,
- Customers implementation,
- Customers-present shell expectations,
- Daily Ops stale E2E expectation fixes,
- real PostgreSQL customer-summary coverage,
- no unrelated A12 delta.

Reported local checks at candidate creation:

- Prettier PASS,
- ESLint PASS,
- TypeScript PASS,
- focused unit PASS,
- full unit suite 513 tests PASS,
- build PASS.

### Important caveat

Subsequent verified A8 and timezone changes are newer than the clean candidate HEAD above unless/until they are deliberately integrated and committed. Do not assume that SHA alone contains every latest fix.

## 10. Integration/browser validation

### VERIFIED

Across the prepared candidate work:

- UI/navigation checks passed,
- shell consistency passed 14/14,
- Customers E2E passed 2/2,
- accessibility checks passed,
- mobile/responsive checks passed,
- A8/database verification passed after the decimal fix,
- broader non-provisioning integration suite passed 96/0 with 17 intentional provisioning-only skips.

### PARTIAL / CI browser gate pending

The combined Phase 0 candidate has passed the local unit, integration,
typecheck, lint, format, build, browser, accessibility, mobile, runtime-role,
and PostgreSQL 18.6 lifecycle checks. The remaining release gate is the
authoritative GitHub Actions quality job: its browser run continues to show
non-deterministic Next development-server/error-page and DB-backed E2E
failures despite local reproduction passing and the configured CI retry policy
being enabled.

## 11. Owner readiness

### VERIFIED assessment

A read-only Owner Gate audit found the Phase 0 owner journey complete enough for final QA.

Covered areas include:

- dashboard/navigation,
- Daily Operations,
- Customers,
- Finance/reporting surfaces,
- empty/context-required states,
- responsive shell.

### BLOCKED for handoff

Final owner handoff is not green because the following remain open:

1. keep `job_runtime` unbound and complete provider-level permanent hardening
   after controlled release under the documented security exception,
2. complete authenticated final production smoke,
3. complete the #114, #113, and #111 release work as applicable while keeping
   `0025` deferred,
4. integrate PR #92 and Customers plus the verified A8 fix,
5. integrate and review the Daily Operations timezone fix,
6. run final release gates, deploy, and verify the exact production SHA,
7. complete owner acceptance and remediate any P0/P1 finding.

Owner handoff must use only:

`https://shandafuel.com`

## 12. Observability

### PARTIAL / temporary release exception

- Local observability definitions/panels/tests are reported PASS.
- Desired native production semantics remain constrained by the current Vercel plan.
- A paid alternative was declined.
- Technical status remains blocked/exception, not PASS.

## 13. Rate limiting

### PARTIAL / evidence exception

- Implementation is reported PASS.
- A staging E2E path is blocked because an upstream provider intercepts the relevant request before the application’s target behavior can be observed.
- This must remain an evidence exception, not be relabelled PASS.

## 14. Dependency advisory

### VERIFIED FOR THE CURRENT PHASE 0 CANDIDATE / time-bounded exception

The release-candidate dependency remediation updates the production-reachable
`source-map-js` and `sharp` dependency paths and moves Vitest to the patched
major line that removes the reported `tinypool` findings. The repository audit
script passes with the existing, explicitly scoped dev-only `braces@3.0.3`
exception; that exception remains time-bounded and is not a production waiver.

## 15. Known bugs/issues

### Active

1. **Historical production Stage 1 attempt (SUPERSEDED):** it failed closed in
   the RLS/policy preflight with a division-by-zero error caused by the
   historical `pg_policies.cmd = '*'` assertion. The current production Stage 1
   result is PASS; the historical evidence remains preserved above.
2. **`job_runtime` temporary quarantine is effective; provider-level permanent
   hardening remains open and is not a current role-specific release blocker
   under the documented security exception.**
3. **Daily Operations timezone and A8 decimal corrections are present in the
   overnight Phase 0 integration candidate;** final release evidence remains
   dependent on the combined-candidate gates below.

The frozen Phase 0 candidate also had an authorization-projection blocker:
the client shell received an all-visible synthetic navigation projection. The
current release candidate replaces that with a server-derived projection from
the authenticated actor and validated tenant/legal-entity/station context,
fails closed to an empty projection, and limits the synthetic projection to
the explicit non-production `APP_ENV=test` test fixture. This correction was
independently reviewed GREEN on the final candidate; that review did not
approve production release by itself. The CI quality/browser gate remains
open.

### Closed / not product bugs

- A3 meter-exception 500s — closed as harness/ownership issue.
- psql 16 URI-via-PGDATABASE behavior — fixed by reviewed process-local libpq parsing.

## 16. Technical debt / documentation debt

- Existing owner-readiness documents contain stale historical SHAs and pre-candidate status.
- Some implementation-status/parallel-execution/traceability documentation references older base SHAs.
- Local integration harness setup is ownership-sensitive and should be documented clearly to avoid future false regressions.
- The historical Stage 1 RLS/policy preflight normalization bug is diagnosed
  and preserved as superseded evidence; the current production Stage 1 result
  is PASS. The exhaustive function ACL-grantee validation is already Access
  Review GREEN.

## 17. Owner-resolved product decisions

The owner has resolved the previously open Daily Operations, account-sale,
approved-fuel, cash-custody, customer-account sequencing, workflow,
close-summary, and Phase 1 customer-lifecycle questions. Durable decisions
are recorded in DEC-032 through DEC-039 and DEC-041 and integrated into
`PRODUCT_SPEC.md` and `ARCHITECTURE.md`.

The fixed semantics include distinct operator/submitter and Supervisor
approver actors, required customer identity for account sales, auditable
approved-fuel attribution, core cash custody evidence, exception-first close
summaries, the stated Phase 1 customer-account priority order, and the
operational-control purpose and authorized scope of the home dashboard. The
home-dashboard decision is recorded in DEC-039.

DEC-041 now fixes customer credit, prepaid-value, statement, pricing,
vehicle/driver, benefits, tax-metadata, currency, lifecycle, and
customer-specific authorization semantics. The initial implementation slice
enforces positive hard-capped CREDIT accounts and blocks new account
transactions for non-active customers/accounts. No new accounting, tax, FX,
or broad role-grant behavior has been invented.

## 18. Remaining product and technical decisions

The following remain unresolved and must not be silently invented:

- complete human application role/permission matrix;
- detailed accounting/ledger behavior not already covered by the A8 customer
  contract; exact customer permission-code and migration alignment; and
  detailed authorization contracts for approved-fuel, cash, and close
  workflows;
- formal performance/SLO targets;
- which Phase 1 provider integrations are required first and their exact
  contracts;
- historical cause of the Stage 1 RLS/policy preflight division-by-zero failure
  and the exact predicate result that selected its intentional failure branch;
- current production release SHA is verified above as
  `2c7304916c191c66907d9582a3e7c26225c6eb59`.

### Newly unblocked planning work

- M3-T03 owner-decision documentation is VERIFIED COMPLETE.
- M4-T02 is READY FOR A BOUNDED FIRST SLICE: DEC-039 fixes the operational
  headline/status areas, audience, authorized scope, and bounded
  configurability. Existing A10 contracts support the initial read-only sales,
  cash-evidence/variance, account-credit, and fuel/stock variance facts.
  Unresolved-exception and shift approval/close presentation must use
  authoritative source state or remain truthfully unavailable until a reviewed
  read-model extension exists.
- M4-T03 has a bounded contract decomposition in
  `docs/architecture/phase1-contract-decomposition.md`; individual slices
  still require reviewed command/read-model contracts before implementation.
- M5-T01 is accepted for the DEC-041 customer lifecycle semantics. Its
  remaining sub-contract gates are exact permission/migration alignment,
  lifecycle transition commands, monthly statement read-model details, and
  later pricing, vehicle/driver, benefits, tax, and FX contracts.
- M5-T02 is IN PROGRESS for a bounded credit-guard slice: positive CREDIT
  limits are required and treated as hard caps, and suspended/closed
  customers or inactive accounts cannot initiate new account transactions.
  Full lifecycle writes remain gated by reviewed command, audit, permission,
  and migration contracts.

These decisions do not alter the historical M0-T03 production diagnostic
evidence. The current Stage 1 closeout is recorded above.

## 19. Open technical questions

### UNRESOLVED / needs verification

- Provider-level permanent hardening of `job_runtime` and its post-change
  verification; keep the role unbound until complete.
- Authenticated final production smoke and owner handoff.
- Whether the dev-only dependency advisory now has an upstream fix.
- Whether hosting/plan changes alter the observability exception.
- Full background-job topology and current production `job_runtime` presence.

## 20. Not started / deferred Phase 1 work

The following are explicitly not Phase 0 completion requirements unless promoted by a new human instruction:

- full customer lifecycle/write command set and permission/migration alignment,
- richer approved-fuel approval policy,
- complete expense approval/allocation lifecycle,
- full cash custody/banking workflow,
- provider integrations,
- interrupted delivery/calibration/transfer workflows,
- broader profitability/exports/Action Center work beyond the bounded finance
  backend candidate above,
- offline sync/interrupted drafts,
- alerts,
- full editable settings behavior,
- general ledger,
- tax treatment.

## 21. Current critical path / next recommended work

The Phase 1 customer lane may proceed in parallel with the parked M0-T03
production gate. The next customer steps are to independently review the
bounded credit/activity guard diff, integrate it through the A0 migration and
permission ownership process if needed, then specify lifecycle transitions and
the monthly statement read model separately. Do not invent accounting, tax, FX,
or customer-specific pricing behavior.

Use this order unless a current human instruction changes it:

1. Proceed with controlled release under the documented `job_runtime` security
   exception; keep the role unbound and complete provider-level permanent
   hardening post-launch.
2. Complete authenticated final production smoke and owner handoff.
3. Complete the #114, #113, and #111 release work as applicable; keep `0025`
   intentionally deferred.
4. Run final release gates, deploy through the approved workflow, verify the
   exact production SHA, and complete owner handoff.

## 22. Things agents must not assume

- Do not assume a discussed feature is implemented.
- Do not assume the clean candidate HEAD includes later uncommitted A8/timezone fixes.
- Do not assume an intentionally skipped provisioning suite is a passing provisioning suite.
- Do not assume `job_runtime` is fully remediated: the temporary quarantine is
  effective, but provider-level permanent hardening remains mandatory and the
  role must remain unbound until complete.
- Do not treat the historical Stage 1 fail-closed attempt as the current
  result; current verified Stage 1 status is PASS and the historical failure
  is superseded.
- Do not assume a temporary provisioner password was set by that historical
  failed Stage 1 run.
- Do not treat the earlier `\\quit 1`-ignored run as valid evidence.
- Do not assume a Vercel deploy runs database migrations.
- Do not assume environment-specific HTTP 500s are product defects without baseline/harness comparison.
- Do not mark observability or rate-limit evidence exceptions as PASS.

## Daily Operations Activity removal — 2026-10-18

Removed the Activity card, its overview audit-history query and response fields, and unused timeline styles. Updated integration assertions and browser fixtures. Audit recording and stored security events remain unchanged. No schema or authorization changes.
Validation: 91 forecourt unit tests and 6 local PostgreSQL integration tests passed; TypeScript and targeted ESLint passed. No production access, push, merge, or deployment.

Daily Operations heading cleanup: removed the repeated shift-board date and side-panel date/status; the side panel is now labelled “Day controls”. Timestamps and privileged actions are unchanged. Added browser regression assertions (not executed in this slice); 91 forecourt unit tests, TypeScript, and component lint passed.

Lock interaction: removed the separate Clerk verification button. The single Lock business day action confirms the irreversible operation, establishes provider-managed identity assurance, then posts the existing versioned command only after an active step-up response. Cancellation/failure prevents posting; server permission/assurance checks remain unchanged. Updated browser tests for the new entry point and failed-verification refusal; browser suite not run against a real Clerk verification challenge. 91 forecourt unit tests passed; component lint and TypeScript passed. No real business day was locked during verification.

Intermittent re-login investigation: the login form previously labelled all exceptions (including session activation/network errors) as rejected credentials. Separated credential, rate-limit, session-activation and other failures; added an immediate duplicate-submit guard. Seven focused tests, TypeScript and targeted lint passed. The reported intermittent failure has not been reproduced with current credentials and its root cause is unconfirmed; no password or Clerk configuration was changed.

Daily Operations simplification: removed the Needs Attention section and the Shifts / Waiting for review / Returned for changes summary cards, including their unused client-side calculations. The shift board, reconciliation workflows and server authorization remain unchanged. Browser regression assertions updated but not executed; 91 forecourt unit tests, TypeScript, targeted lint and CSS parsing passed. No production access, push, merge or deployment performed.


## 2026-10-18 — Server-loaded dashboard page data (local candidate)

Implemented in `codex/clerk-only-auth-20261017`, without contacting Neon or production:

- The main dashboard, Cash, Settlements, Customers list/detail, Suppliers list/detail,
  Operations overview/reconciliation list, Daily Operations, My Shift, valuation
  overview/stream/revaluation detail, and reporting pages load primary initial data
  through shared server query services. Client workspaces receive serialized initial
  results and skip duplicate mount-time data requests. Existing API refreshes and
  command endpoints remain available.
- A shared server page boundary validates URL context against the authorized tree,
  keeps navigation/context on the same selection, streams loading states, and keys
  boundaries by scope to prevent previous-station content persisting on navigation.
- Dashboard aggregation is shared between the server page and API. Chart range
  changes use `/api/dashboard/sales` and do not reload daily/customer/operations
  sections. Reporting station authorization reuses validated request snapshots;
  missing stations retain an RLS-backed lookup. Daily totals retain their existing
  date semantics independently of chart range.
- Request render caching now remains available after shell access resolves.
  Finance forwards its already-resolved actor into its existing request scope.
- No migrations, ACL/RLS changes, dependency changes, command semantics, or monetary
  calculation changes were introduced by this server-loading conversion.

Validation: 991 unit tests passed; 10 focused local `app_runtime` database checks
passed, including dashboard loading and foreign-station rejection; the combined
browser run passed 68 checks and intentionally skipped four authenticated reporting
checks without configured fixture credentials. TypeScript, production build and
focused lint passed. Browser fixtures were updated from obsolete individual
Dashboard endpoints to the existing bundled API and new chart-only refresh route.
The disposable local PostgreSQL cluster was stopped after testing.

Limits: these are synthetic browser checks plus real local runtime-role query
checks, not signed-in Neon latency measurements. The browser tool still reports
local browser access disabled, so no new time-to-data improvement is claimed.
Supplemental reconciliation-board detail reads still load in the browser; primary
operations overview loading moved to the server. The previously reported stream
closure was not reproduced or declared fixed. Earlier broad command-suite database
prerequisites remain as documented above. At initial local validation, no commit, push, merge or deployment had been
performed for this candidate. Independent review remains a release gate.


### PR #146 integration validation

Prepared this performance update on top of `8f25ac2a65faf189970b8a9c3484367c671ab1ed`,
preserving the eight intervening PR commits. The merged implementation keeps credit-limit
warnings, station-required Finance context, saved organisation reporting behavior, and
read-only approval visibility without a fresh step-up. Batched reconciliation sign-off
facts retain business-day/shift identifiers needed by the existing destination links.
Approval commands retain their existing assurance requirements.

The combined candidate passed 1,002 unit tests, 10 local runtime-role database checks,
and 68 browser checks (four authenticated reporting cases intentionally skipped without
fixture credentials). TypeScript, production build, targeted lint, formatting and
`git diff --check` passed. No Neon or production operation, migration, merge or deployment
was performed during this integration. This update is intended for the existing draft
PR #146; independent release review and live navigation latency verification remain open.


### 2026-10-18 — All stations viewing candidate (not pushed)

The clerk-only-auth worktree now preserves explicit All stations navigation and keeps the selector option visible on station record screens. Operations/reconciliation, Finance, Cash, Settlements and Valuation overviews stream station-labelled results through existing authorized query services. Customers retain tenant-wide reads; Suppliers show balances once per legal entity. Station record/action routes still require a station. Existing single-station server initial-data loaders, command handlers, RLS and schema remain unchanged. Station and legal-entity portfolio reads are limited to three concurrent loads per overview; larger portfolios still require live latency evaluation and potentially dedicated batched portfolio queries.

Validation: 1,026 unit tests passed, plus 70 synthetic browser checks; four authenticated reporting tests intentionally skipped without fixture credentials. New browser tests cover All → station → All on phone/desktop, including returning from station Cash to the All stations Cash overview. Type checking and focused lint passed. Signed-in live performance and the new portfolio screens against real development data remain unverified. No database migration, production contact, commit, push, merge or deployment was performed for this candidate.


### 2026-10-18 — Cross-station Operations presentation refinement

Replaced the tall raw-definition-list station cards on Daily Operations and Reconciliations with the existing shared table, status badges, formatted business dates and row links. The phone layout groups each station into two compact label/value columns. Other station overview cards now use explicit fact spacing rather than browser-default definition-list margins. Existing station/record links, server reads, concurrency limits, schema, authorization and commands are preserved. Populated synthetic fixtures were visually inspected at desktop/phone widths; all four light/dark layout checks passed. These screenshots verify presentation, not signed-in live-data performance.


### 2026-10-18 — Navigation context retention candidate

Explicit station or All stations scope is forwarded by shell and dashboard/report links. Same-organisation partial links retain the validated selection; generic requests can restore the persisted preference. Selector refresh failures retain the display selection and offer retry; expired sessions redirect to login. Retained display state grants no data access. Unit suite: 1,038 passed; type checking, targeted lint and production build passed. Synthetic phone/desktop browser coverage validates All stations switching, navigation and refresh recovery; live authenticated acceptance remains separate. No migration, production operation or push performed.


### 2026-10-18 — Responsive settings and record lists

Settings now uses available-width container queries for its section navigation and Staff rows. Customer/Supplier lists and supplier statement rows stack when their own panel is narrow, including tablet widths above the existing phone breakpoint. Existing visual tokens and all data/actions remain intact. Four isolated populated layout checks passed at 390/824/1024/1440px using production styles; these are synthetic CSS checks, not authenticated workflow coverage. Unit suite: 1,038 passed; type check and focused lint passed. No database, production or release operations.


### 2026-10-18 — Settings section menu and staff controls

Narrow Settings workspaces now replace wrapping section buttons with a labelled native section menu. Staff details use a profile header, outlined facts and a separated account-actions section. Staff role filtering combines with existing status/search controls and a clear action; counts reflect selected station and role. Existing staff SELECT now returns structured role/scope assignments in the same exchange, allowing display filtering to include tenant-wide and matching legal-entity/station assignments without parsing scope labels. No schema or authorization policy changes. Four synthetic populated browser layout checks and production build passed; actual-component tests cover menu permissions and matching/nonmatching station staff. Live signed-in workflow and development DB query execution are not claimed by these checks.


### 2026-10-18 — Final Settings navigation scope correction

The styled icon/name/chevron section disclosure is mobile-only (viewport <= 48rem). Above that breakpoint, original desktop section navigation is retained. Four responsive checks assert mobile disclosure visibility and desktop navigation preservation. Combined unit suite: 1,046 passed; type checks and focused lint passed. Production build passed before the final CSS-only desktop correction; the release validation reruns it. These fixture checks do not replace authenticated acceptance or development-database validation of the staff query.


### Settings authorized stations and section capabilities — 18 October 2026

Settings now projects the authorized context station tree into its existing DTO, listing stations when no individual station is selected and retaining selected-station details. Station metadata remains read-only in this screen; generic instructions to ask an administrator were removed, including the account profile guidance. Readiness and Payments tab visibility reuse the setup service's existing permission projection rather than membership invitation rights. No schema, role grants, or database changes were made; no extra database request was introduced. Focused Settings/setup/staff tests (40) and TypeScript/lint checks passed. Live signed-in grant verification and database isolation execution were not performed; source inspection of related endpoints is not a complete authorization audit.


### Collapsed sidebar tooltip clipping — 18 October 2026

Navigation labels in rail mode now render through a body portal beyond the sidebar frame, avoiding the navigation scroll container's clipping. Expanded navigation retains its normal inline labels. Hover and keyboard focus show labels; Escape, blur, pointer departure, wheel/touch movement, resize and clicks dismiss them. Browser fixture checks passed at 1113px and 1440px; TypeScript, focused lint and diff checks passed. No authorization, database or navigation destination changes. No production contact or push.


### Collapsed rail active-item inset — 18 October 2026

Rail mode now removes expanded-navigation horizontal padding and reserved scrollbar gutter, centres 44px destination surfaces within available width, and preserves an inset from the frame and scrolling region. Expanded desktop and mobile navigation are unchanged. Browser regression checks passed at 1113, 1213 and 1440px, covering active-item bounds plus existing hover/focus tooltip behavior. Focused lint and diff checks passed. No production contact, commit or push.


### Unified expense integration — 2026-10-19

Unified expense integration is an incomplete isolated candidate based on 186f66d. Separate local database created and incoming 0000–0040 plus 0047/0048 applied with approval. Five focused runtime-role version/correction/API tests pass, including concurrent correction serialization; the full incoming-plus-candidate unit suite passed 171 files / 1,199 tests. TypeScript, focused lint, formatting and diff checks passed. The wider expense suite has unresolved self-approval, recurring-fixture and dependent audit failures. These also reproduce using unchanged incoming test assertions on this test environment; no clean-baseline production-code proof is claimed. Original worktree/local DB preserved. No Neon/production contact, merge, commit, push or deployment. Full refactor conversion and report-submission wiring remain outstanding.
