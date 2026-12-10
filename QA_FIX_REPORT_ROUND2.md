# QA fix report, round 2

Branch `qa-fixes-2026-12` (the worktree that serves port 3100). One commit per group. Nothing was
pushed, merged or deployed in this round. No migration files, no schema change, no new screens,
buttons or actions. The only new files are the shared limits file, the amount checker, the litres
formatter (an addition to the existing formatter file), the file-type-word map, tests, the cleanup
script and this report.

## Shared pieces

| Piece                  | Where                                                                      |
| ---------------------- | -------------------------------------------------------------------------- |
| Limits (D4)            | `src/platform/validation/limits.ts`                                        |
| One amount check (D3)  | `src/platform/validation/amount-check.ts`                                  |
| Default-maximum helper | `src/platform/validation/money-limit.ts`                                   |
| Litres (D5)            | `formatLitres`, `formatLitresSpelled` in `src/design-system/formatters.ts` |
| File-type words        | `src/modules/audit/ui/file-type-words.ts`                                  |

The check order is the one in D3: empty or not a number, then below the minimum, then too many
decimals, then above the maximum. The screens and the server run the same functions, so the words
are identical.

## Items

### Group A (commit `fix(qa-r2): money limits, expense date, supplier duplicates`)

| #   | Item                        | Status | Files                                                                                                                                                                                                                                                                                  | How I verified                                                                                                                                                                                                                                                                    |
| --- | --------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Money limits                | Done   | `customers/payment-checks.ts`, `customers/validation.ts`, `customers/ui/customer-actions.tsx`, `expenses/amount-limit.ts`, `expenses/contracts.ts`, `expenses/new-expense-checks.ts`, `purchasing/po-litres-check.ts`, `purchasing/contracts.ts`, `purchasing/ui/purchasing-format.ts` | Unit tests for every boundary (0.01, 1,000,000, 1,000,000.01, 0, -5, abc, 12.345); each limit also tested by calling the server action directly and expecting the rejection (no database is reached).                                                                             |
| 1.4 | Audit of other money inputs | Done   | See the table below                                                                                                                                                                                                                                                                    | Each helper tested once; every server schema takes the shared helper.                                                                                                                                                                                                             |
| 2   | Expense date in the future  | Done   | `expenses/new-expense-checks.ts`, `expenses/domain.ts`, `expenses/ui/expense-wizards.tsx`, `expenses/ui/expense-format.ts`                                                                                                                                                             | Unit tests for the message and for the server rule; the echo line reads "That is 15 Jan 2030." through the existing `formatFriendlyDate`.                                                                                                                                         |
| 3   | Duplicate suppliers         | Done   | `creditors/supplier-duplicates.ts`, `creditors/new-supplier-checks.ts`, `creditors/persistence.ts`, `creditors/ui/add-supplier-wizard.tsx`, `creditors/ui/supplier-workspace.tsx`                                                                                                      | Tests for an exact duplicate, a different case, extra spaces, the same code in a different case and editing your own record (passes).                                                                                                                                             |
| 7   | Credit limit 1000.555       | Done   | `customers/new-customer-checks.ts`, `customers/validation.ts`, `customers/ui/customer-actions.tsx`                                                                                                                                                                                     | Reproduced by reading the code: the old check had one message for everything, so 1000.555 showed the range message. Now it shows the decimals message; 0, -5, 0.5 and 1000000.01 show the range message; the server uses the same function (also for the override-limit command). |

Notes on Group A:

- **Item 1, payments.** 0.01 to 1,000,000.00, two decimals, exact messages as briefed. Payment
  reversal was not touched.
- **Item 1, litres on a purchase order.** One shared check, 1 to 100,000, up to 3 decimals. 100,000.001
  has three decimals, so it is "above the maximum" and shows the range message (the decimals message
  is for four or more decimals). For a fuel measured in kilograms the word in the message is
  "kilograms".
- **Item 2, the date.** "Future" means later than today in Africa/Harare, the same business time zone
  the screens already call today. The old server rule allowed one extra day; it is now exact.
- **Item 3, suppliers.** Comparison is trim, collapse spaces, ignore case, inside the tenant. The name
  message has a "View {name}" link to `/suppliers/{id}`. The create action checks it in application
  code only. **The edit flow:** no screen or command in the app changes a supplier's name or code
  (the update command only changes contacts, credit days and what they do), so there is no edit flow
  to guard. The check itself takes the supplier being edited, and a test proves it ignores that one.
- **The suppliers list the wizard checks against** is the one already loaded on the page (all
  suppliers of the business). The server check is the one that always holds.
- **Item 7.** A comma in the credit limit is treated as "not a number" (it was already refused).

#### Other money inputs given the default maximum (Item 1, step 4)

Every one now rejects an amount above 1,000,000 on the server with "Enter a number between {min} and
1,000,000, for example {example}." Where a screen already has a field check it shows the same words
(marked "screen").

| Input                                                                                        | File                                                 |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Prepaid top-up amount (screen)                                                               | `customers/validation.ts`, `customer-actions.tsx`    |
| Staff benefit monthly limit (screen)                                                         | `customers/validation.ts`, `staff-benefit-checks.ts` |
| Expense payment amount                                                                       | `expenses/contracts.ts`                              |
| Recurring cost amount (screen), recognition adjustment amount                                | `expenses/contracts.ts`, `new-expense-checks.ts`     |
| Expense approval thresholds (step-up, second approval, supervisor limit)                     | `expenses/contracts.ts`                              |
| Supplier invoice: total, net, VAT, line amount, line price, VAT amount, delivery link amount | `creditors/commands.ts`                              |
| Supplier payment amount and each allocation                                                  | `creditors/commands.ts`                              |
| Supplier credit limit, purchasing amount tolerance                                           | `creditors/commands.ts`                              |
| Confirmed bank amount (screen), counted cash at handover                                     | `cash/commands.ts`, `cash/cash-sheet-checks.ts`      |
| Card and mobile payment settlements: gross, fee, deduction, reported net, fixed fee, amount  | `settlements/commands.ts`                            |
| Price per litre, bank balance, cash shortage minimum                                         | `setup/commands.ts`                                  |
| Opening stock cost and landed cost amounts                                                   | `inventory/commands.ts`                              |
| Loss claim expected and recovered amounts                                                    | `deliveries/commands.ts`                             |
| Shift cash declaration amounts                                                               | `forecourt/commands.ts`                              |
| Quotation and invoice discount amount                                                        | `sales-documents/contracts.ts`                       |

Left alone on purpose: customer credit limit on a new account (already 1,000,000), the bank cash
banking and collection amounts (already limited by the cash available), the quotation and invoice
line price (already 1,000,000), litres and quantities, and CSV opening-balance imports (a file, not
a typed field).

**Screens that rely on the server message.** Only the inputs marked "screen" above check the maximum
on the page. The others (supplier invoices and payments, settlements, setup, inventory cost, loss
claims, discounts, thresholds) have no per-field message on the page yet: the server refuses the
amount with the briefed words and the form shows that as its general error. Giving each its own
under-the-field message needs a change to that screen and is left for a later round.

### Group B (commit `fix(qa-r2): staff table breakpoints, radio defaults, validation copy, reminders skeleton`)

| #   | Item                        | Status | Files                                                                                                                                                     | How I verified                                                                                                                                                                                                                                                  |
| --- | --------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4   | Staff table at tablet width | Done   | `settings/ui/settings-workspace.module.css`                                                                                                               | In a real browser at 640, 770, 900, 1023, 1024, 1099, 1100 and 1280px: no sideways scroll at any width, no column outside the window; cards below 1100 and a table from 1100; the Settings section list is the dropdown below 1024 and the side list from 1024. |
| 5   | Radio defaults              | Done   | `sales-documents/ui/document-editor.tsx`, `sales-documents/recipient-checks.ts`, `settings/ui/staff-invite-wizard.tsx`, `settings/staff-invite-checks.ts` | Unit tests for the "Pick one to continue." message and for "Other" still asking for their name. Not clicked through in a browser.                                                                                                                               |
| 6   | Payment error text          | Done   | Covered by item 1                                                                                                                                         | See item 1.                                                                                                                                                                                                                                                     |
| 7   | Credit limit                | Done   | Covered in Group A                                                                                                                                        | See item 7 above.                                                                                                                                                                                                                                               |
| 8   | PO litres error             | Done   | Covered by item 1                                                                                                                                         | See item 1.                                                                                                                                                                                                                                                     |
| 9   | Reminders loading           | Done   | `setup/ui/alert-settings-panel.tsx`                                                                                                                       | By reading the component: heading block, three label-and-box rows, `aria-busy`, hidden "Loading reminder settings". Not captured while loading in a browser.                                                                                                    |

Notes on Group B:

- The staff cards sit in the same markup as the table; below 1100px the header row is hidden and each
  person is a card with Email, Role, Scope and Status on their own lines. The email wraps with
  `overflow-wrap: break-word`, which splits a word only when that one word is wider than the line.
- **Other wizards checked for a pre-selected first group (Item 5):** the add-supplier wizard (done in
  round 1), the add-customer wizard (opens on the kind the button asked for, on purpose), the station
  set-up wizard (first group, the kind of fuel, is empty already), the staff-access wizard (editing:
  it shows what is saved). One group was seen and **not** changed: "Does this station use shifts?" in
  the station set-up wizard starts on Yes. It is not the first group, and changing a set-up default
  is a product call, so it is listed here instead.

### Group C (commit `fix(qa-r2): litres format, capitalisation, 404 shell, dark summary cards`)

| #   | Item                 | Status | Files                                                                                                                                                                                                                                                                                                                                                                                                                         | How I verified                                                                                                                                                                                                               |
| --- | -------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 10  | Litres format        | Done   | `design-system/formatters.ts`, `reporting/format.ts`, `reporting/statements.ts`, `purchasing/ui/purchasing-format.ts`, `inventory/ui/tank-detail-model.ts`, `deliveries/record-delivery.ts`, `forecourt/ui/reconciliation-statement.ts`, `forecourt/ui/daily-tank-dips.tsx`, `invariants/checks.ts`, `costing/queries.ts`, `customers/ui/staff-benefit-expense-workspace.tsx`, `app/_overview/dashboard-figures.ts` (comment) | Tests on the formatter and on each place that had its own format; the chart axis in a browser reads "4,000 L".                                                                                                               |
| 11  | Capitalisation       | Done   | `design-system/notifications-bell.tsx`, `audit/ui/audit-row-text.ts`, `audit/ui/file-type-words.ts`                                                                                                                                                                                                                                                                                                                           | Tests for each file-type word, and for later words being left alone.                                                                                                                                                         |
| 12  | 404 inside the shell | Done   | `app/not-found.tsx`, `app/not-found-today-link.ts`                                                                                                                                                                                                                                                                                                                                                                            | In a real browser: `/this-page-does-not-exist` answers 404 and shows the sidebar, search, station switcher, notifications and account, one h1 "Page not found", and a "Go to Today" button that carries the signed-in scope. |
| 13  | Dark summary cards   | Done   | `design-system/styles/shell-phase1.css`                                                                                                                                                                                                                                                                                                                                                                                       | In a real browser in dark mode; contrast worked out for every text colour on each tinted card (at least 6:1; the weakest is the faint caption). Light mode is not touched (all new rules start with the dark selector).      |

Notes on Group C:

- **Litres.** `formatLitres` now gives "8,470 L", at most 3 decimals, trailing zeros trimmed, and
  "kg" gets the same space. Sentences use `formatLitresSpelled` ("Excess of 59,000 litres"). The
  tile figures on Today round to whole litres as before but now carry the space. A tile that is too
  narrow can wrap the "L" onto a second line, the same way "USD 2,096.72" can wrap at its space.
  Price rates ("per L") and raw meter reading boxes were not changed. A few import-validation
  sentences in `forecourt/shift-message.ts` still print litres with two plain decimals; they are
  messages for pasted text, not screens, and were left.
- **Capitalisation.** "More Items" is now "More items". File-type words (pdf, csv, xlsx, docx, zip,
  json) are upper-cased when they start an Activity-log label ("PDF downloaded"). I found no other
  place that builds a "downloaded" label. **Other Title Case wording noticed, not changed:** the
  "Previous Items" button in the notifications panel, and the screen-reader label "Choose Settings
  section". This was a search, not a complete audit.
- **404.** The old not-found page drew an empty shell from fixed data. It now reads the signed-in
  person's real access, so it shows the full navigation and the real station switcher. A catch-all
  route was tried first and gave a 200 status (the app's loading boundary has already started
  sending the page), so the root `not-found.tsx` is used instead and keeps the correct 404 status.
  The shell's own page title is the one h1; the heading in the middle is an h2. The "Go to Today"
  link keeps the company, legal entity and station of the signed-in scope. When the page is opened
  by someone who is not signed in they are sent to Sign in, as every other page does.
- **Dark cards.** The four card accents are the same four colours as light mode. In dark mode the
  background is 14% of the accent mixed into the dark surface, the border 28%, the title, number and
  caption use the normal text colour, a shortage uses the critical text colour, and the icon keeps
  the full accent. They share one set of rules, so no card was edited by hand.

### Group D (commit `chore(qa-r2): remove QA test data (local only)`)

| #   | Item                         | Status      | Files                                         | What happened                                                                                                                                                                                                                                                                                                                                                      |
| --- | ---------------------------- | ----------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A   | Remove the junk payment      | **Blocked** | `scripts/qa-cleanup/remove-junk-payment.ts`   | Dry run found exactly 1 payment (`2e6b9a07-…`, 99,999,999,999,999.00) plus 1 saved command answer and 1 activity-log event; no ledger details, no reversals. The balance is not stored, it is worked out from the ledger. The real run was refused by the database: "forecourt idempotency records are append-only". The transaction rolled back, nothing changed. |
| B   | Remove the junk release note | **Blocked** | `scripts/cleanup-qa-data.ts` (existing, used) | Dry run confirmed it is still a draft (truck "ytury", driver "mcndj", 1 line). The real run was refused by the database: "release note lines are immutable". Rolled back, nothing changed.                                                                                                                                                                         |

Both deletes are stopped by append-only triggers. The only way past them is to switch the triggers
off for a transaction (`session_replication_role = replica`, which the local owner role can do).
That bypasses an integrity protection, and the tool I run under refused it, so I did not do it. The
payment is still on City Council Fleet (still "Paid more than they owe"), and the Msasa draft note is
still there.

How to finish, if you want it done: run both scripts yourself with that one line added at the top
of the transaction, on the local database only, or tell me to add it and run them. Before figures
for the payment: owed -99,999,999,999,999.00 (overpaid), credit limit 12,000.00. After the delete the
balance is whatever the remaining ledger entries add up to; the script prints it.

## What did not change

- No schema, migration, index, constraint or enum. No new table, column, button, page, dialog or action.
- The Zuva Petroleum figure and the reconciliation notification seed data were left as they are.
- Round 1 behaviour (staff and account settings, close-shift panel, discard dialog, delivery
  capacity and date rules, customer duplicate and phone checks, search, date format) was not touched.
- Light-mode appearance.

## Checks

Run on the combined branch (Groups A to C), all passing:

- `pnpm exec tsc --noEmit`: clean.
- `pnpm lint`: clean.
- `pnpm exec vitest run`: 380 files, 3,032 tests passed.
- `pnpm build`: passed after Group A and again after Group C. (Group B was not built on its own.)
- Browser checks against the app on port 3100: the staff table at eight widths, the 404 page in light
  and dark, the dark Today cards.
- Not run: Playwright end-to-end tests (they need the CI fixture). I updated the three e2e
  expectations the changes affect (`overview-shell.spec.ts`: litres with a space and "More items").
  The existing 404 e2e test expects status 404, a level-1 "Page not found" heading and a "Go to
  Today" link to `/`; the page keeps all three when no scope is chosen.
- Not checked in a browser: the invoice, quotation and invite-staff radio defaults, the reminders
  skeleton while loading, and the supplier duplicate wizard.

Group D deleted nothing (see above).
