# v1 migration runbook and release checklist (DRAFT, not executed)

**Updated 2026-11-01** for `main` at `6e4bb214`: 95 migrations, 0000 to 0110 (no 0104) (0098 to 0102 added 2026-11-02, 0103 on 2026-11-11, 0105 to 0108 on 2026-11-16/17, 0109 and 0110 on 2026-11-18 with the sales-documents module). Production's own count is not known from the repository: read it first (section 4, step 2).

> **Status 2026-12-03: production is migrated through 0127.** A read-only check of production `main` found `drizzle.__drizzle_migrations` at 110 rows (journal idx 0-109, so 0122-0125 were already applied) and `app.release_notes` present with 0 rows. The operator then applied 0126 and 0127 from a clean checkout of release commit `501e1ea0f5de2a9275894e774707071d15096e11` with `pnpm db:migrate` (`DATABASE_DIRECT_URL` typed at a hidden prompt and unset afterwards); drizzle reported success. Post-apply check: 112 rows (last id 112); `app.release_note_depots` exists; 0 release notes; `app_runtime` cannot DELETE on `release_note_depots`; `release_notes_state_guard` is owned by `migration_owner`. A branch dry run of 0126 + 0127 (rolled back, with a throwaway issued note) passed first, including the four freeze attempts. Release Notes pages load in production with no errors. The "Pending" notes below for 0122-0127 are kept as the historical record of what each migration does; they are no longer pending.
>
> **Open finding 2026-12-03 (not caused by 0126/0127): `diagnostics_readonly` can read more than its column grants allow.** The column ACLs are correct (on `release_note_signatories` it is granted only id, tenant_id, legal_entity_id, status, version, created_at, updated_at; the table ACL grants it nothing), but on Neon the role is a member of `neon_superuser`, so it inherits `pg_read_all_data` and `has_column_privilege` is true for `membership_id`, `contact_number`, `board_members` and the picture columns. The "diagnostics cannot read X" checks below therefore cannot pass on Neon as written; verify the column ACLs in `pg_attribute.attacl` instead, and treat the inherited access as a separate, reviewed role change (do not alter provider-managed roles ad hoc, AGENTS.md 7.2).

> **Fix prepared 2026-12-03 (not applied anywhere): `ops/db/diagnostics-no-inherit.sql`.** It restates each role membership of `diagnostics_readonly` as `INHERIT FALSE, SET FALSE`, so the role keeps its column ACLs and loses the inherited `pg_read_all_data`. It does not touch `neon_superuser`, drop or recreate any role, or run on deploy. `ALTER ROLE ... NOINHERIT` alone does not work on PostgreSQL 16+ (the grant keeps its own inherit option), which was confirmed on a throwaway local PostgreSQL 18.6. Steps for the operator: (1) run with the default `mode=check` and read the notices (the grantor shown is the role that must run `mode=apply`, normally the Neon project owner); (2) get explicit approval; (3) run `-v mode=apply`; (4) confirm the final line reads `pg_read_all_data via membership: false`. Credentials only through a hidden prompt, never argv. Rollback: `GRANT neon_superuser TO diagnostics_readonly WITH INHERIT TRUE, SET TRUE;`. After it is applied, the "diagnostics cannot read X" checks below become valid on Neon. Exposure until then is limited: the holder needs the diagnostics login, and row-level security still applies (no `BYPASSRLS`), so rows stay hidden without a tenant and active-member context.

> **How to apply 0128-0131 (prepared, not run):** `scripts/production/apply-signup-migrations.sh`, run by the operator from a clean checkout of the release commit after a backup or restore point. It reads `DATABASE_DIRECT_URL` at a hidden prompt, runs the read-only pre-check (`signup-migrations-check.ts pre`: connected as `migration_owner`, 112 rows, none of the new objects), waits for the word APPLY, runs `pnpm db:migrate`, then the read-only post-check (116 rows, all new functions and the sales table, the plan guard trigger, `app_runtime` cannot read sales enquiries). It stops on the first failure and clears the credential on exit. Tested locally only: the post-check passes on a fully migrated scratch database, the pre-check correctly refuses one.

> **Pending 2026-12-06: `0131_suspended_organisation_no_new_access` (branch `feat/saas-signup`, not applied anywhere but local databases).** Adds trigger `memberships_guard_suspended_activation` (function `app.guard_membership_activation_while_suspended`, SECURITY DEFINER, owned by `migration_owner`, no grants) so no membership can become ACTIVE while its organisation is SUSPENDED, and re-creates `platform.restore_organisation` to reopen the organisation before restoring its members. Additive only. Apply after 0130. After applying, check: with a suspended throwaway organisation, an `ACTIVE` membership insert fails with `42501`, and after restore it succeeds.

> **Pending 2026-12-06: `0130_sales_enquiries` (branch `feat/saas-signup`, not applied anywhere but local databases).** Adds `platform.sales_enquiries` (Force RLS, migration-owner policy only), `app.submit_sales_enquiry` (SECURITY DEFINER, execute granted to `app_runtime`) and `platform.handle_sales_enquiry` (operator-only) (DEC-064 item 8). Additive only. Apply after 0129. After applying, check: `app_runtime` cannot select, update or delete `platform.sales_enquiries` and cannot execute `platform.handle_sales_enquiry`. Optional env: `SALES_NOTIFY_EMAIL` (where enquiries are emailed; unset = stored only).

> **Pending 2026-12-05: `0128_self_service_organisation_signup` (branch `feat/saas-signup`, not applied anywhere but local test databases).** Adds `platform.organisation_signups` (Force RLS, migration-owner policy only, no runtime grants), `app.create_self_service_organisation` and `app.read_organisation_signup_state` (SECURITY DEFINER, execute granted to `app_runtime` only) and `platform.decide_organisation_signup` (operator-only, no runtime grant) (DEC-060). Additive only. Apply after 0127. After applying, check: `app_runtime` cannot insert into `app.tenants`, cannot execute `platform.decide_organisation_signup` and cannot read `platform.organisation_signups`. Approval steps: `self-service-signup-approval.md`.

> **Pending 2026-11-30: `0125_release_notes` (branch `feat/release-notes`, stacked on 0124, not applied anywhere but local test databases).** Adds the release notes tables (`release_note_settings`, `release_note_signatories`, `release_note_trucks`, `release_note_drivers`, `release_note_counters`, `release_notes`, `release_note_lines`), their Force RLS policies, the freeze guard on an issued note, append-only lines, seven `release_note.*` permissions and their role grants (DEC-059). Additive only: no existing table or column changes, and nothing is posted to stock, cash or accounts. Apply after 0124. After applying, check the grants: `app_runtime` has no DELETE on any of the seven tables and no UPDATE on `release_note_lines`; `diagnostics_readonly` cannot read the picture columns (`stamp_jpeg_base64`, `signature_jpeg_base64`, `authority`, `letterhead`).

> **Pending 2026-12-10: `0135_navigation_snapshot_parity` (branch `speed`, applied only to local databases; not applied to production).** Restates `app.read_navigation_context(uuid)` from 0034 (its only definition) with three changes inside the `context_rows` subquery only: stations with status `ONBOARDING` are included (as on the default context path), and each row also carries `station_status` and `organisation_slug`. Same signature, `SECURITY INVOKER`, `search_path`, membership/role/grant filters, settings restore and grants. Safe to apply before or after deploying the code (the app accepts rows with or without the new fields). Once it is applied, the app turns the one-request lookup on by itself when `CONSOLIDATED_CONTEXT_READS` is unset (it checks the function's version in the catalogue); `=0` keeps it off, `=1` forces it on. Before 0135 the unset setting keeps it off. After applying, check the function is still owned by `migration_owner`, is not `SECURITY DEFINER`, and `app_runtime` still has EXECUTE.

> **Pending 2026-12-08: `0134_cancel_waiting_price` (branch `feat/saas-signup`, applied only to local databases; not applied to production).** Restates `app.enforce_forecourt_state_transition()` from its only definition (0005) with exactly one more allowed selling-price move: `PENDING_STATION_ACTIVATION` -> `CANCELLED`. Nothing else in the function changed (checked by a line diff against 0005 and by an integration test that tries every pair of price states). **Order: apply the migration BEFORE deploying the code**; the new "Cancel this price" action fails on an un-migrated database with the trigger's `forbidden direct forecourt workflow transition` error for a price waiting to start (it works for a price waiting for approval or approved). After applying, check the function is still owned by `migration_owner` and that `pg_get_functiondef` differs from 0005 only by that one pair.

> **Pending 2026-12-07: `0133_release_note_draft_without_sord` (branch `feat/saas-signup`, applied only to local databases; not applied to production).** Lets a release note be saved as a draft with a line's S-ORD number left blank, so a draft can be finished later. It drops and re-adds `release_note_lines_text_ck` without the non-blank S-ORD rule (the 40-character limit stays) and restates `release_notes_state_guard` (owner `migration_owner`) from the 0127 definition plus one block that refuses `status = 'ISSUED'` while any current-revision line has a blank S-ORD. **Order: apply the migration BEFORE deploying the code.** The migration is a relaxation, so the previous release keeps working on the migrated database; the new code on an un-migrated database fails to save a draft with a blank S-ORD (the old check rejects it). After applying, check the guard function is still owned by `migration_owner` and that it differs from 0127 only by the S-ORD block (compare `pg_get_functiondef` with the 0127 text). A local dry run showed an issued attempt on a blank-S-ORD draft is refused by the database itself.

> **Pending 2026-12-03: `0127_release_note_more_signers` (branch `feat/1st-live`, stacked on 0126, not applied anywhere but local databases; sha256 `4e87b516d79f4e5a9d4e65b99522848fe13f7082e69297341acc2ffe57d42c61`).** Adds `signatory3_id`, `signatory4_id`, `sig3_approved_by/at` and `sig4_approved_by/at` to `release_notes` with their foreign keys, restates the order, distinctness and approval checks for four signers, and restates `release_notes_state_guard` (owner `migration_owner`) so slots 3 and 4 are frozen once issued and approvable only by their own linked login (DEC-063). Additive: existing notes are unchanged. Apply right after 0126, in the same operation. After applying, check the guard function is still owned by `migration_owner`. The branch dry-run script `scripts/production/release-notes-0126-branch-dry-run.ts` now applies 0126 then 0127; re-run it on a fresh Neon branch before production.

> **Pending 2026-12-02: `0126_release_note_depots_signers` (branch `feat/1st-live`, stacked on 0125, not applied anywhere but local test databases; sha256 `7149d5e644e5bb294dbe179ffa061c1169a75c4fc6e7f3efc69d877f6c00600e`).** Adds `release_note_depots` (Force RLS, no DELETE for `app_runtime`), `default_attention` and `board_members` on `release_note_settings`, `contact_number` and `membership_id` on `release_note_signatories`, and depot, letterhead tick, board snapshot, second signer and per-signer approval columns on `release_notes`; makes `buyer_name` optional; restates `release_notes_state_guard` (owner `migration_owner`) so the new printed columns are frozen once issued and an approval must come from the signer's own login (DEC-062). Additive: existing notes read as before (letterhead on, no board band, one signer). Apply after 0125. After applying, check `app_runtime` has no DELETE on `release_note_depots`, the guard function is still owned by `migration_owner`, and `diagnostics_readonly` cannot read `membership_id`, `contact_number` or `board_members`. Note `feat/saas-signup` also holds an uncommitted 0126: renumber whichever lands second.

> **Pending 2026-11-26: `0124_tank_cost_pool` (branch `feat/one-cost-pool-314`, stacked on 0123, not applied anywhere but local test databases).** Adds `app.tanks.cost_pool_tank_id` (every existing tank is its own pool, so existing single-tank stations behave exactly as before), a trigger that puts a tank added later into its fuel's pool, a guard that keeps a pool to one station and fuel, and moves the "stock may not go below zero" trigger from per tank to per pool (#314, DEC-058). Lets a station hold more than one tank of a fuel, with one cost pool and one price per fuel. Apply after 0123. **Before applying, run (read-only) to see which stations already have two or more tanks of one fuel (expected: none, the app refused them until now):** `select station_id, product_id, count(*) from app.tanks where status <> 'RETIRED' group by 1,2 having count(*) > 1;`.

> **Pending 2026-11-26: `0123_company_tin_registration` (branch `feat/company-tin-reg-308`, stacked on 0122, not applied anywhere but local test databases).** Adds two optional text columns, `tin` and `registration_number` (each at most 60 characters), to `app.sales_doc_profiles` so the company's TIN and registration number print on the letterhead of quotations, invoices and receipts (#308). Additive only: no new table, grant, policy or trigger, and issued documents keep the letterhead they were issued with. Apply after 0122.
>
> **Pending 2026-11-26: `0122_unused_equipment_delete` (branch `fix/setup-equipment-edit-315`, not applied anywhere but local test databases).** Grants `DELETE` to `app_runtime` on `products`, `tanks`, `tank_calibration_points`, `pumps`, `nozzles`, `meters` and `meter_installations` only, so setup can delete a fuel, tank, pump or nozzle that was never used (#315). No schema change. Every history table refers to these through NO ACTION foreign keys and tanks keep `tanks_history_delete_guard`, so a used row still cannot be deleted. Without it, "Delete this fuel" (existing since #233) fails for real users, because migration 0020 removed `DELETE` from `app_runtime`. CI's `assert-ci-runtime-role.sh` and `db.smoke.test.ts` list the new measured set.
>
> **Update 2026-11-23: 0120 and 0121 are applied, production is at 106 migrations, ending at `0121_owner_self_approval` (see the 0120 to 0121 record in section 7).** Production's earlier count of 104 (through 0119) was read on 2026-11-23 from the production database before the run, and 106 after it.
>
> **Update 2026-11-19: 0111 is applied, production is at 96 migrations (see the 0111 record in section 7).**
>
> **Production state, reported 2026-11-18** by the project owner after running the migrations themselves (this repository has no connection to production, and the row count and hashes below were not read back by the assistant): **0106 to 0110 are applied, so production is at 95 migrations, ending at 0110**. Before that run it was at 90, ending at 0105 (read 2026-11-17, Neon console; ids 85 to 90 carried the hashes of 0099, 0100, 0101, 0102, 0103 and 0105). Release record: section 7 should hold the restore point, the times and the verified count and newest hash (`042ff5b6…`) once the owner fills them in. 0104 does not exist.

> **Sales documents (merged 2026-11-18 as PR #241, commit `ad36e109`).** Vercel deployed that commit to production at 15:58 UTC, before the migrations ran, so the Sales Documents screens had no tables until 0109 and 0110 were applied. This is the reverse of the intended order (migrate, then deploy); a merge to `main` **does** auto-deploy to production, so for any future migration the migration must be applied from the pull-request branch **before** merging.

**Written for:** the person who will run the production release (the owner or the operator they name).
**Status:** draft for review. Nothing in this file has been run. No production system was contacted.
Every production step below is performed by a human, with credentials entered at a hidden terminal
prompt. Follow it together with [`deployment.md`](deployment.md) and
[`production-configuration.md`](production-configuration.md); this file adds the v1 migration list and
the release record.

## 1. Ground rules

- Migrations are forward-only. There are no down-migrations. The rollback for a bad migration is a
  restore from the pre-migration backup (see [`backup-restore.md`](backup-restore.md)), not a reverse script.
- Migrations are applied through the restricted direct path (`DATABASE_DIRECT_URL`, acting as
  `migration_owner`), never from the browser, never on app start-up, never as `app_runtime`.
- Production migration state must be read from the production database itself. A successful web
  deployment says nothing about it.
- Do not put database URLs or passwords in chat, files, logs or command arguments.
- The app must not start with migration-owner credentials. `DATABASE_URL` is the pooled `app_runtime`
  connection.
- Nothing here is run until the owner says so for that step.

## 2. What the migrations do

Production's current migration state is **not known from the repository**. Older release notes say
production was at `0025` at one point; confirm by reading the migration table (step 4.2) before you
trust any row below. Rows already applied are skipped.

None of the migrations from `0025` onward drops a table, schema or column (checked by searching
the files). `0030` removes the old `auth.*` login tables after moving users to `app.users`, so it is the one to
read twice. The SHA-256 of each file is in section 6 so the file you run can be matched to the file
that was reviewed.

| No. | File | What it does (plain words) | Care |
| --- | --- | --- | --- |
| 0025 | customer_credit_station_scope | Lets customer credit be used at any station; new link table | Has its own preflight: [`customer-credit-0025-preflight.md`](customer-credit-0025-preflight.md). Locks 3 tables briefly |
| 0026 | staff_invite_onboarding | Staff invitations | |
| 0027 | clerk_staff_number_auth | Staff numbers for Clerk sign-in | Part of milestone A: see [`milestone-a-release.md`](milestone-a-release.md) |
| 0028 | clerk_target_identity_revocation | Revoking a sign-in identity | Milestone A |
| 0029 | staff_number_registry_rls | Row security on the staff-number list | Milestone A |
| 0030 | clerk_only_application_users | Moves users to `app.users`, removes old local-login tables | **Read first.** Do the Clerk cutover steps in [`clerk-only-cutover.md`](clerk-only-cutover.md) before it. Old sessions end |
| 0031 | manual_activation_attempt_limit | Locks an activation code after 5 wrong tries | |
| 0032 | custom_staff_numbers | Staff numbers can be chosen | |
| 0033 | finance_reconciliation_return | Finance can send a reconciliation back | |
| 0034 | navigation_context_snapshot | Remembers navigation context | |
| 0035 | expenses | Expenses | |
| 0036 | purchase_orders | Purchase orders | |
| 0037 | supplier_invoice_lines_and_policy | Supplier invoice lines and rules | |
| 0038 | supplier_document_reference_reuse | Stops the same supplier document being booked twice | |
| 0039 | expense_attachments | Receipts on expenses | |
| 0040 | recurring_cost_adjustments | Recurring costs and their adjustments | |
| 0041 | responsible_supervisor | One responsible supervisor per station | |
| 0042 | payment_customer_and_beneficiary | Customer on a payment; beneficiary on approved fuel | |
| 0043 | cash_handover_resolution | Cash handover short/over resolution | |
| 0044 | tank_calibration_versions | Versioned tank calibration charts | |
| 0045 | supplier_credit_limit | Supplier credit limit warning | |
| 0046 | alert_settings | Reminder thresholds (Settings > Reminders) | |
| 0047 | unified_expense_evidence | Expense evidence | |
| 0048 | unified_expense_corrections | Expense corrections | |
| 0049 | documents | Private file attachments (photo, PDF, DOCX) | Needs the R2 bucket configured before uploads work |
| 0055 | supplier_invoice_credit_terms | Cash or credit on every supplier invoice, with days or a due date | |
| 0060 | customer_entry_details | Vehicle, voucher and driver on credit sales | |
| 0061 | customer_credit_limit_overrides | Recorded approval to go over a credit limit | |
| 0065 | delivery_compartment_detail | Compartments, seals, water test and driver confirmation on deliveries | |
| 0066 | supplier_payment_proof_documents | Proof of payment on supplier payments | Needs the R2 bucket (documents) |
| 0070 | staff_benefit_accounts | Staff fuel benefit accounts with a monthly USD limit | |
| 0071 | alert_email | Alert email settings, switched off by default | Email stays off until ADR-020, DNS and the owner's switch |
| 0072 | bank_balance_statements | Bank statement balances typed in per account (append-only, tenant RLS) |  |
| 0073 | supplier_contact_and_terms | Supplier contact person and usual credit period (nullable) |  |
| 0074 | customer_credit_days | A credit customer's usual days to pay (nullable, informational) |  |
| 0075 | supplier_document_returned | A submitted supplier invoice or credit note can be returned before posting | Adds a RETURNED state |
| 0076 | supplier_invoice_station_and_line_type | Optional station on a supplier invoice and a type on each line (nullable) |  |
| 0077 | expense_payment_mobile_money | Mobile money added to the expense payment sources | Replaces a check constraint |
| 0078 | price_changeover | Price overlap rule covers ACTIVE prices only; an ACTIVE price may have its end date set once | Merged to `main` (PR #166); applied to production. Replaces a constraint on `selling_prices` and the shared trigger function `reject_authoritative_forecourt_mutation` |
| 0079 | delivery_no_po_reason | Reason a fuel delivery has no purchase order (`no_po_reason`, `no_po_note`) | Merged to `main` (PR #166); applied to production. Confirming a delivery now needs a PO link or a reason |
| 0080 | supplier_document_files | Files can be attached to a supplier invoice (`SUPPLIER_DOCUMENT` document subject) | Merged to `main` (PR #167); applied to production 2026-10-27 |
| 0081 | expense_payment_method | How an expense was paid (`payment_method`) | Merged to `main` (PR #167); applied to production 2026-10-27 |
| 0082 | tank_variance_red | Red variance limit per tank (`variance_red_litres`) | Merged to `main` (PR #167); applied to production 2026-10-27 |
| 0083 | provider_account_fees | Fee percent and fixed fee per payment account; expected fee on settlements | Merged to `main` (PR #167); applied to production 2026-10-27 |
| 0084 | opening_balance_import | Go-live opening balances: a reviewed, approved, then locked CSV batch (`opening_balance_batches`, `opening_balance_lines`) | Applied to production (production holds 90 migrations as read 2026-11-17, so these are present; the owner's 2026-11-03 record in PR #214 checked every hash). New tables only, with RLS |
| 0085 | supervisor_permissions | Supervisor role: `report.finance.view`, `expense.approve.any_amount`, station-level staff and activity views, supervisor expense approval limit, `app.station_staff_directory` | Applied to production (production holds 90 migrations as read 2026-11-17, so these are present; the owner's 2026-11-03 record in PR #214 checked every hash). Adds permission rows, one nullable column and one definer function |
| 0086 | supplier_payment_bank_account | Supplier payment method and optional tenant-scoped bank account for bank payments | Applied to production (production holds 90 migrations as read 2026-11-17, so these are present; the owner's 2026-11-03 record in PR #214 checked every hash). Additive nullable field, validation constraint, foreign key and index |
| 0087 | reconciliation_approver_notes | Approval note on a reconciliation (needed for a red stock variance); a tank dip can be voided with who, when and why | Applied to production (production holds 90 migrations as read 2026-11-17, so these are present; the owner's 2026-11-03 record in PR #214 checked every hash). Additive nullable columns and a foreign key |
| 0088 | reconciliation_metric_snapshot | The computed figures are stored with a submitted reconciliation so approval can detect stale source facts | Applied to production (production holds 90 migrations as read 2026-11-17, so these are present; the owner's 2026-11-03 record in PR #214 checked every hash). One nullable column |
| 0089 | hardening_guards | Database refuses: confirming a deposit without a slip, editing meter boundaries (except linking a price change), moving a shift to another station or day | Applied to production (production holds 90 migrations as read 2026-11-17, so these are present; the owner's 2026-11-03 record in PR #214 checked every hash). No new tables or columns; replaces/adds trigger functions. Existing rows must already satisfy these rules |
| 0090 | station_attendants | Lists attendants at a station for supervisors, who cannot read membership rows under RLS | Applied to production (production holds 90 migrations as read 2026-11-17, so these are present; the owner's 2026-11-03 record in PR #214 checked every hash). New definer function |
| 0091 | other_station_attendants | Lists attendants assigned to the organisation's other stations, for cover shifts | Applied to production (production holds 90 migrations as read 2026-11-17, so these are present; the owner's 2026-11-03 record in PR #214 checked every hash). New definer function |
| 0092 | shift_no_duplicates_or_overlap | Database refuses duplicate or overlapping shifts | Applied to production (production holds 90 migrations as read 2026-11-17, so these are present; the owner's 2026-11-03 record in PR #214 checked every hash). **Check production for existing duplicate or overlapping shifts first**; the migration can fail on them |
| 0093 | deposit_confirmation_details | Optional bank date and difference reason on deposits | Applied to production (production holds 90 migrations as read 2026-11-17, so these are present; the owner's 2026-11-03 record in PR #214 checked every hash). Nullable columns; existing deposits keep NULL |
| 0094 | extra_roles | Three new roles, including a read-only AUDITOR, built from existing permission codes | Applied to production (production holds 90 migrations as read 2026-11-17, so these are present; the owner's 2026-11-03 record in PR #214 checked every hash). Adds role and permission-grant rows, no new permission codes |
| 0095 | delivery_draft_edit | The app role may update a draft delivery's single allocation row (tank, litres) | Applied to production (production holds 90 migrations as read 2026-11-17, so these are present; the owner's 2026-11-03 record in PR #214 checked every hash). Grant change only |
| 0096 | reconciliation_submitter | Lets Finance and the owner see who submitted a day (name and time only, to people who can view reconciliations) | Applied to production (production holds 90 migrations as read 2026-11-17, so these are present; the owner's 2026-11-03 record in PR #214 checked every hash). New SECURITY DEFINER function owned by `migration_owner` |
| 0097 | approval_trigger_locks | Six validation trigger functions become SECURITY DEFINER (fixed search path, owned by `migration_owner`) | **Required.** Without it no reconciliation with pump readings can be approved as `app_runtime`. Needs the `migration_owner` role (stops with an error if absent). No new table rights for `app_runtime` |
| 0098 | attendant_eligibility | New yes/no SECURITY DEFINER function `app.is_station_attendant` (fixed search path, owned by `migration_owner`, EXECUTE for `app_runtime` only) so a station supervisor can name another attendant | **Required for station supervisors/administrators** to hand over shifts, capture meter boundaries and report meter exceptions naming someone else. Changes no row visibility and no table rights |
| 0099 | deposit_confirmation_grants | `GRANT UPDATE (bank_date, confirmation_reason) ON app.bank_deposits` to `app_runtime` | **Required.** Without it no bank deposit can be confirmed as `app_runtime` (0093 added the columns without the grant) |
| 0100 | member_directory | New SECURITY DEFINER function `app.member_directory(tenant)` (fixed search path, owned by `migration_owner`, EXECUTE for `app_runtime` only): member id, display name, status and "can sign in" for the caller's own organisation, to active members only. No email | **Required for station-level staff** to see people's names, pick an owner/administrator as customer approver, and for a station-level owner not to be treated as sole owner. Changes no row visibility and no table rights |
| 0101 | staff_access_replace | New SECURITY DEFINER function `app.clear_membership_assignments(tenant, membership)` (fixed search path, owned by `migration_owner`, EXECUTE for `app_runtime` only); callable only by a tenant-wide owner or administrator of that organisation; removes one member's assignments there. No table DELETE right is granted | **Required.** Without it "Change access" for a staff member fails with "permission denied" for everyone (the command replaces assignments by delete and insert). `db.smoke` still asserts the application role has no other deletes |
| 0102 | staff_remove | New nullable column `app.memberships.removed_at`; new SECURITY DEFINER function `app.remove_staff_membership(tenant, membership)` (fixed search path, owned by `migration_owner`, EXECUTE for `app_runtime` only); callable only by a tenant-wide owner or administrator, for a deactivated member other than themself; erases a member with no records, otherwise sets `removed_at` to hide them. No table DELETE right is granted | **Required for the Remove button** on deactivated staff. Without it, Remove fails; nothing else is affected |
| 0103 | staff_invitation_roles | Replaces one check constraint, `staff_invitations_scope_ck`, so invitations accept AUDITOR (company-wide) and AREA_MANAGER / CASH_COLLECTOR (selected stations). No table, policy, grant or data change | **Required for inviting those three roles.** Without it the invite fails with a check violation (500). Applied to the Neon development database on 2026-11-11; not applied to production |
| 0105 | supervisor_price_request | Grants `price.change.request` to SUPERVISOR and AREA_MANAGER in `platform.role_permissions` (supervisors ask for a price change; owner/administrator still approve and activate). Data only, `ON CONFLICT DO NOTHING` | Applied to production (confirmed 2026-11-17: migration table id 90 has this file's hash, and `price.change.request` is held by SUPERVISOR and AREA_MANAGER). Recorded as DEC-052 (merged in PR #233) |
| 0106 | product_unit | Adds `unit text NOT NULL DEFAULT 'LITRES'` to `app.products` with check `products_unit_check` (LITRES or KILOGRAMS). Existing rows take the default; RLS/grants/triggers unchanged | Applied to production (reported by the owner, 2026-11-18). Merged in PR #234 |
| 0107 | finance_no_day_lock | Deletes the FINANCE `business_day.lock` row seeded by 0003 from `platform.role_permissions`, matching `permissions.ts`. Data only | Applied to production (reported by the owner, 2026-11-18). Merged in PR #234 |
| 0108 | product_kind_order | Adds nullable `kind`, `blend_percent`, `display_order` to `app.products` with three check constraints, so fuels list Diesel, Petrol/Blend, Gas. Existing rows stay NULL; no backfill, RLS/grants/triggers unchanged | Applied to production (reported by the owner, 2026-11-18). Additive nullable columns |
| 0109 | sales_documents | Quotations, invoices and receipts: new tables `sales_doc_profiles`, `sales_doc_counters`, `sales_documents`, `sales_document_lines`, a state-guard trigger and an append-only trigger on lines, Force RLS with tenant-context policies, grants to `app_runtime`, ownership to `migration_owner`. Inserts five `sales_document.*` permission definitions and grants them to OWNER, ADMINISTRATOR, FINANCE (no void or profile edit) and AUDITOR (view only), with `ON CONFLICT DO NOTHING` | Applied to production (reported by the owner, 2026-11-18). New tables and permission rows only; no existing table is changed |
| 0110 | sales_doc_branding | Adds nullable `logo_jpeg_base64` and `brand_colour` to `app.sales_doc_profiles` with two check constraints (`sales_doc_profiles_logo_ck`, `sales_doc_profiles_colour_ck`). Existing rows stay NULL | Applied to production (reported by the owner, 2026-11-18). Additive nullable columns on a table created by 0109 |
| 0111 | expense_payment_other | Lets an expense be paid with Other: replaces `expenses_payment_method_ck` to also allow `OTHER`, adds nullable `payment_method_other` (text, max 60) with `expenses_payment_method_other_ck` (required when OTHER, null otherwise). Existing rows unchanged | **Applied to production 2026-11-19** by the owner from a clean checkout of `38f971c6`; count 96, hash verified, RLS forced, owner `migration_owner`. Additive, so the previous release keeps working until the merge |

The journal in `src/platform/db/migrations/meta/_journal.json` lists 95 entries, 0000 to 0110 (no 0104) (the
numbers 0050 to 0054, 0056 to 0059, 0062 to 0064 and 0067 to 0069 were reserved and not used; that is
expected). Migration `0047` to `0049` were renumbered during consolidation; none had been
applied anywhere, so no environment holds the old numbers. If a staging database was ever migrated
from the old branch, rebuild it rather than patching it.

## 3. Before the release window

Tick each box and write who ticked it and when in the record (section 7).

1. [ ] The exact commit to release is chosen and recorded. It is a commit on `main` (after the
   integration branch merges), not a branch name.
2. [ ] Required GitHub checks are green on that commit. The Clerk test secret and variable are now set
   in GitHub, so the `quality` and runtime-role jobs run. Dependabot runs do not get that secret, so
   dependency bumps are verified on a maintainer branch instead.
3. [ ] Unit, database-integration and tenant-isolation tests passed on that commit. Any suite that was
   skipped is listed as a skip, not a pass.
4. [ ] `pnpm db:check`, typecheck, lint, format check and production build are green.
5. [ ] The browser (Playwright) and accessibility suites ran against a real Clerk test instance and are
   green. If they have not run, that is a blocker to write down, not a pass.
6. [ ] A restore point exists and has been proven: a Neon branch or dump taken just before migration,
   with a note of how to restore it and who decides to.
7. [ ] Secrets are present in Vercel for production and are not in the repository: Clerk keys,
   `AUDIT_SIGNING_KEY_ID`, `AUDIT_SIGNING_KEY`, database URLs, Resend (only if alert email is enabled),
   R2 credentials and bucket, `CRON_SECRET` (only if a cron is enabled).
8. [ ] Production Clerk is the live instance, not the test one, and its allowed origin is
   `https://fuel.shandahr.com`.
9. [ ] A maintenance window is agreed. No one is entering sales, cash or customer payments during it.
10. [ ] Someone is named to approve a rollback and someone to run it.

### 3a. Sign-in security setting (no paid Clerk plan)

Clerk charges for multi-factor sign-in, and the project lead has decided not to pay for it for now
and not to add a second sign-in provider (2026-10-24). The app already has a switch for this:
`REQUIRE_LOGIN_MFA`. Set it to `false` in Vercel production **before** the first sign-in, and keep
`REQUIRE_PRIVILEGED_STEP_UP=true`. What that means in practice:

- Everyone signs in with email or Staff Number and a password. No second code.
- The Owner re-enters their password (not a code) for closing a business day and for deactivating
  a staff member. Other roles cannot use that path.
- **Exports:** report exports and the report-table runs use the stricter "privileged operation"
  check. While `REQUIRE_LOGIN_MFA=false`, the Owner's password re-check satisfies it (DEC-047). This
  fix is merged in `main` (PR #150), so exports work in the release. Confirm it in the smoke test
  (section 4) by running one export as the Owner.
- Mitigations while MFA is off: strong unique passwords, Clerk's password-breach check and
  rate limits on, short sessions, the signed audit trail, and a review of who holds the Owner and
  Administrator roles. Turn real MFA on later by setting `REQUIRE_LOGIN_MFA=true` once a Clerk plan
  that includes it is bought; no code change is needed for that.

### 3b. Vercel production variables (names only, checked 2026-10-24)

Check these on the **`shanda-fuel`** Vercel project (not `shanda-fuel-staging`; the repo's local
`.vercel` link points at staging, so pass the project explicitly). Never paste values into chat.

- **Must be present:** `APP_ENV`, `APP_URL`, `DATABASE_URL`, `AUDIT_SIGNING_KEY`, `AUDIT_SIGNING_KEY_ID`,
  `CLERK_SECRET_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CRON_SECRET`, `REQUIRE_LOGIN_MFA=false`,
  `REQUIRE_PRIVILEGED_STEP_UP=true`, the `R2_*` set, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`.
- **Should not be present (retired by DEC-043):** `BETTER_AUTH_SECRET`, `AUTH_PROVIDER`.
- **Not in the web app on purpose:** `DATABASE_DIRECT_URL` (migration owner only, typed at a hidden prompt).
- On 2026-10-24 production had no Clerk keys, `CRON_SECRET` or Resend variables yet, and still held
  the two retired ones. Record the state on release day in section 7.

## 4. The release, in order

Stop at the first step that does not give the expected result. Do not continue "to see what happens".

1. **Freeze.** Tell staff the system is closed for entries. Note the time.
2. **Read the production migration state.** Using the reviewed read-only path, record which migration
   rows exist and the count. Compare to the journal. The result decides where to start. Record it.
3. **Take the restore point.** Record its identifier (not a connection string).
4. **Check the files.** On the operator's machine, run `shasum -a 256` on each migration file you are
   about to apply and compare with section 6. Any mismatch means stop: the files are not the reviewed ones.
5. **Run the 0025 preflight** if 0025 is still to be applied.
6. **Apply migrations** with `pnpm db:migrate` from a clean checkout of the exact release commit,
   with `DATABASE_DIRECT_URL` entered through the hidden prompt of the reviewed operator flow. Apply in order.
   Never edit or re-order an applied migration.
7. **Verify the database.** Read the migration table again: the count and last tag must match the
   journal. Confirm RLS is still forced on the tables the migrations touched, that `app_runtime`
   still has no ownership, and that the runtime-role proof (the "Runtime-role proof" CI job logic) passes.
8. **Deploy the web app** at the recorded commit only after step 7 passes. Confirm Vercel shows that
   exact commit.
9. **First-user bootstrap** (only if production has no owner yet) follows
   [`v1-first-user-provisioning.md`](v1-first-user-provisioning.md): dry run, zero-write proof,
   explicit approval, a separately reviewed real run, credential cleanup. Do not combine it with this runbook.
10. **Smoke test as the real owner** on `https://fuel.shandahr.com` (not a preview URL):
    sign in; open the dashboard; open Daily Operations; open one report and download its CSV;
    open Cash; open Settings. Nothing should show a made-up number; empty areas say so.
11. **Reopen** to staff only after the smoke test passes. Record the time.
12. **Watch** logs and the alert channel for the first day.

## 5. Rollback rules

- **App only broken, database fine:** redeploy the previous Vercel deployment. The older app may not
  understand new columns; check that it still starts before relying on this.
- **A migration failed part-way:** do not re-run blindly. Read the migration table to see what was
  recorded, restore from the restore point if the state is unclear, and rerun from step 4.
- **Data wrong after release:** stop entries and restore from the restore point only on the named
  approver's decision. Anything entered after the restore point is lost and must be re-entered by hand;
  say so before deciding.
- Never reverse a migration by hand-written SQL on production.

## 6. File hashes (SHA-256) at the head of the integration branch

Recompute with `shasum -a 256 src/platform/db/migrations/<file>` on the release commit. If a hash
differs from this table, find out why before going on. If a migration was legitimately changed after
this draft, update this table in the same commit.

```
0551cc923e031a4fa8d3245c53e9467fb1c6650c38253dfec4b72d1626974aed  0025_customer_credit_station_scope.sql
22f56a2cdd441a77a124e421e9c4a57b186bd1e773ee70b1897e5235f992bb83  0026_staff_invite_onboarding.sql
b832b8a5501de4e5ccc1baf4950bac9a00575f9fab289cd915ab1a31be8324de  0027_clerk_staff_number_auth.sql
e840326318c53e5a17198b3fb3122d69eef1d51321afc6f13725e89f7bf4cf0a  0028_clerk_target_identity_revocation.sql
3530bb5dd38d46f8c1c74e8688f70f3634e8368ff877cd20b2014cd082a36a84  0029_staff_number_registry_rls.sql
dc353781a35a4dfce49df15f1ec46bd4c8459ec676757266d31c8b6d724e5410  0030_clerk_only_application_users.sql
a935c5cab8f19e582218cf73f345ef4d3d34b2c48bf3cd12a992abce85a0ea82  0031_manual_activation_attempt_limit.sql
5b555c9965d800afdc0b81f3e0eeb8aac9bad6fc5e21cc3fd80758f57cbe3a10  0032_custom_staff_numbers.sql
b95ea41d6d3338ce3bd555a526e35cc4dc0f41d8d173684dbf30f38a3d7fb5e6  0033_finance_reconciliation_return.sql
475026896debea750181335460140f6c78b263060c58616af2dfb9f6937ed747  0034_navigation_context_snapshot.sql
6844296c150e70df06778ab43421616d78d1d90aa8c06c049f4b33e24248e267  0035_expenses.sql
fabe978dc11ddc2e8cfcc3749462a725079841aaa1d1fdb32b12c0ae16e14ce1  0036_purchase_orders.sql
27f3bfdbffa64cb137c9c464929c02246ce7fe5b2ce17524569549bbe27e911f  0037_supplier_invoice_lines_and_policy.sql
342b13aa6e75d84a809d988085893ec0d82f14da34f6710a7698cc45ddf08e82  0038_supplier_document_reference_reuse.sql
71b4f0e78efbaa4b3edd8c284bb9c92a9b60f6cda3a17a3cfa116fe320c4e07e  0039_expense_attachments.sql
30b767e5de3c3ebdc0af565ece40f9b94b8b9566fb1cba39c7eceecbceb587cc  0040_recurring_cost_adjustments.sql
fbff3843eef8f5ba1a632b2b933a36c5a47caa639ca3b57a505dc637955b0b28  0041_responsible_supervisor.sql
fc2ed985cd67be5544081542c8b0293f5310d143345b3c6dd328b2ce1f9aef29  0042_payment_customer_and_beneficiary.sql
481ce7bd1fac06c1f4c687cc896122540bd715178af8f0605a8f9ef357efdf8c  0043_cash_handover_resolution.sql
7464138de987d7b12c630ce121d342b8bb6b8640eec1f1c2ba0c4af653a261c9  0044_tank_calibration_versions.sql
6813f124f4c4c03c39cc13d964d83ced7383f350dd6c07b87fa41b4c825dd9ba  0045_supplier_credit_limit.sql
fd036e29004b5bb0744472fe389d3b4a9acb3d58b27a63f5c7503a79ad4310a7  0046_alert_settings.sql
dedc52fc6e5a150b660606b4d9a0b182ef8f109b229823b69c688caa67b743c7  0047_unified_expense_evidence.sql
c2f4db9e24886ba0521465883f7c7c9ebb14304700f874d63c6f197e689447c3  0048_unified_expense_corrections.sql
14ad85e122d08a0941613a4e5a35782df3ca2c2fae010f29b2a2be4aa4346ac9  0049_documents.sql
d6cfa9908d17d6d3687399c2e299ef5629ef8dc577affd74fdc6f1fb60af72a4  0055_supplier_invoice_credit_terms.sql
23bd12a8991cc36de4fd81b8338d7dc9d246d8a61d6048290794f1fd05c091bc  0060_customer_entry_details.sql
90af6348fa110154aa02029fb852a5c113cf162785b382378c92c2b7351ed9ba  0061_customer_credit_limit_overrides.sql
fba749dd518a95f32719b8eb744a51432c99a1286abc8335c72720622a10b78c  0065_delivery_compartment_detail.sql
6ba5e670b30380d37edc1fe4c3c43a861e7fae7d529e013d4ea4cf444fa3754b  0066_supplier_payment_proof_documents.sql
6ef6b6ac14edd5e1a1a36ed43c1831d4ca588efa3af6708016437a6b4c3d7bd8  0070_staff_benefit_accounts.sql
b515c33a1a2386bc4a3699634987e1b98538f4294ef9dad2f61dedba7abb6b1c  0071_alert_email.sql
b1c8ea9323e8d6e37158d5e3b7053d2acb972f128680f21fe370a28df35dd2dc  0072_bank_balance_statements.sql
84ed54bfa153387fef055c1fb807c27e2936be0aa1589d6788c76390f4520d68  0073_supplier_contact_and_terms.sql
eb3d80fc779ddf215fa03d412f8276970de41227d27dca7ed513389645f4475a  0074_customer_credit_days.sql
cfcd5e8de59ad39847a2c81fdef6d3a974f1fd8fe1f1d164d7330208d0570821  0075_supplier_document_returned.sql
20c0335e495aafced2b669af6100be84c1cb4e4f7753f6a3bc3b967338dbf933  0076_supplier_invoice_station_and_line_type.sql
f04f371940a99355bdd00c44028a69884688bf6375ff818b1a3704afd571879e  0077_expense_payment_mobile_money.sql
7b38233c09584fc73c266b75cce18868ec7de2081afc8392e8c5a8c59b3ee392  0078_price_changeover.sql
cc6a85b654099b7bb548ced4e234dd4f1cf8224053ea42306cc5276d4b8fa353  0079_delivery_no_po_reason.sql
dd7dd2a5c489f521727baf18f46c4366cde7ef6827e6fccbd095227125f2cce1  0080_supplier_document_files.sql
7e08999d2012fd7ab4d665f8abd7e378b1f9f604445706e12b033ad69e930839  0081_expense_payment_method.sql
fe3af7cff3c83ceb2a1b1ecb9672c52b2f695f3afcaf75c83e4e5a1ba6d92d0a  0082_tank_variance_red.sql
6fdd01b7a433cf388c2694f4eafcbd16492dde1ca022c538c9dcb86c493cf624  0083_provider_account_fees.sql
ee6939320c530b4aeace890da6811068855fba3dd43708036c8c279937f6a78a  0084_opening_balance_import.sql
93d2426c734e68bc0fee2740d74bb123daa4614ccfc66d6d2e64ed22423858ce  0085_supervisor_permissions.sql
7ab933a267c427733e16952af83d7129db919ed3df5a5f33384926c5fd0e0b42  0086_supplier_payment_bank_account.sql
2a9759f787accd4584fb373c4e879c290f1d2be1b2c8cd6127c0bbbda125a98a  0087_reconciliation_approver_notes.sql
fc7ff7833089c5866f4c3468fe7acc37ecbdca83c54c93986d88a20d1f8e72db  0088_reconciliation_metric_snapshot.sql
7296b3a7de0a13c4e727edea8e577479d5dfbc6b6b2cc16123e21c0ff338f880  0089_hardening_guards.sql
e1f7397c5cbdad9dd403ffe9f3559d73f41dbd1a575cb05cc4716d60efd562d3  0090_station_attendants.sql
44c3181df3d78a7cb6b1b5649135a5b7f5e72371549a67d4e33e0b588ea354fa  0091_other_station_attendants.sql
59c9e15fb2a46f14903ff3f958cfffadca96918e152f0a9f6bc5a88cc72c2c0e  0092_shift_no_duplicates_or_overlap.sql
516e0ffd35c2ebd5cff71153a9fa93f36bd211eff99b47f3bf07b7bd262cc985  0093_deposit_confirmation_details.sql
06e8c858b262eabc6f7c75edc33adbc1eff0c491cfa59081d8596eb523f3363d  0094_extra_roles.sql
947036506ba41f916a9d06d2f6d5f865c2a48f847b996ef48ef08b26f6d266c6  0095_delivery_draft_edit.sql
36d759b320a4ab2c2c26928257787796eebf89e25a409d38481a6903c2601b86  0096_reconciliation_submitter.sql
97a05cb67943ec66aa21a664dc667446f04b4b8158a378d78ce193f9d93534fc  0097_approval_trigger_locks.sql
156068781071ca81fb123ec88bdea286da832eeecb68498226b109b91ea7ad91  0098_attendant_eligibility.sql
37188cb7181f183ade1284d9f0839f6d98a53a19d836540918d7d013a5f3abfa  0099_deposit_confirmation_grants.sql
d050f34732c8c791ecee6dc29011f6cb7a4aa0826bd7476322690f74fd2a0797  0100_member_directory.sql
e05eca7376ca738a1c246ec9b42daadfdd7e85d12b85780a822bc96e7bb02dc8  0101_staff_access_replace.sql
f789ca29da899a2037ae6175554a5305ddb9e250d3e9fd6f4de0827980916081  0102_staff_remove.sql
4408eba79cbd0cd7e85fe92cdc2fb8da8c79f4cc9c25b5adde743f899cf0b1fc  0103_staff_invitation_roles.sql
42231b17d16b5414f5f4bcd4de8d507a449be3cafd0a978bef39ca74c3008972  0105_supervisor_price_request.sql
1bc24c23449ec2422f137e6fe217d40ae518b91e7b8a4d1504c1f3d929ee692b  0106_product_unit.sql
9cd5e961060d24a604af90405de3907a2cac45e9c531ecfa36a3d983b0c51e41  0107_finance_no_day_lock.sql
7fb5098b54d2e5bf78886bcc99f78b5ebbee289d4a84778d00e0d340232dcad4  0108_product_kind_order.sql
b1f651a7403372aabe7adf85a0f41a49bf0137a97edff3681fb121e5e0b2be6a  0109_sales_documents.sql
042ff5b6b38d26cc6ca5600b480c2693f338a778c3bf53f443aff96688777dd2  0110_sales_doc_branding.sql
9a864fd3e428b0f0e9f28cfcfcdc54d9cb7753e1bd89b764ac7ec9de09c65b7a  0111_expense_payment_other.sql
```

## 7. Release record (copy this and fill it in)

```
Release date:
Release commit (full SHA):
Vercel deployment ID:
Operator:                      Approver:
Production migration count before:        after:
Last migration tag after:
Restore point identifier:
Checks green at commit (CI run link):
Browser + accessibility suites run? (yes/no, link):
Skipped suites and why:
Smoke test passed (time, who):
Reopened to staff (time):
Problems found:
```

### Record: migrations 0080 to 0083 (2026-10-27)

Migrations only. The application deploy, smoke test and reopening are still to be recorded.

```
Migration date:                2026-10-27
Migrations commit (full SHA):  20f39271250cc5d58866ce0aa8a887d47599c50d (clean worktree, hashes checked against section 6)
Operator:                      Project owner (hidden-prompt DATABASE_DIRECT_URL, cleared afterwards)
Production migration count before: 65 (last applied 1792600079000)   after: 69 (last applied 1792600083000)
Last migration tag after:      0083_provider_account_fees
Restore point identifier:      (operator to fill in: Neon branch name)
Verified after: five new columns present; RLS enabled and forced on documents, expenses, tanks,
  provider_accounts, provider_settlements; app_runtime owns no objects in schema app.
Merged to main:                PR #167 at 90e905909f5ec606fd5100be0c6e9ff36bb9dbfa
                               PR #168 at 0568f20bf50780aa4e4adfad2cc0dcb147025bab (head of main)
Application release commit:    (to fill in when Vercel deploys)
Vercel deployment ID:          (to fill in; Vercel deployments were rate limited at merge time)
Smoke test passed (time, who): (to fill in)
Reopened to staff (time):      (to fill in)
Problems found:                none during the migration
```

### Record: migration 0111 expense_payment_other (2026-11-19)

Migration only. The merge of PR #245, the smoke test and reopening are still to be recorded.

```
Migration date:                2026-11-19
Migrations commit (full SHA):  38f971c6827c3a864b0a435254170b311cb32320 (fresh clone of branch wizzard; 0111 hash checked against section 6)
Operator:                      Project owner (hidden-prompt DATABASE_DIRECT_URL, cleared afterwards)
Production migration count before: 95 (newest 0110, hash 042ff5b6...)   after: 96 (newest id 96, hash 9a864fd3...c65b7a)
Last migration tag after:      0111_expense_payment_other
Restore point identifier:      restore-point-2026-11-19 (Neon branch, set to never auto-delete)
Verified after: payment_method_other column present; both expense payment checks present; RLS enabled and
  forced on app.expenses; table owner migration_owner, not app_runtime.
Merged to main:                (to fill in)
Smoke test passed (time, who): (to fill in: create an expense paid with Other)
Reopened to staff (time):      (to fill in)
Problems found:                none during the migration
```

### Record: migrations 0117 to 0119 app_logo, station_zera_licence, zera_returns (2026-11-21)

Migrations only. The live smoke test of the new features is still to be recorded.

```
Migration date:                2026-11-21
Migrations commit (full SHA):  30b3f319 (clean detached checkout of main; file hashes checked against the repo)
  0117 sha256 bc052dd8...961676, 0118 sha256 a28f9a21...799fe42d, 0119 sha256 69b1b72b...396908
Operator:                      Project owner (hidden-prompt DATABASE_DIRECT_URL, cleared afterwards)
Production migration count before: 101   after: 104 (newest id 104)
Last migration tag after:      0119_zera_returns
Restore point identifier:      br-divine-glitter-b2u9j2qx (Neon branch from production main, never auto-delete;
  the owner may delete it once the release has settled)
Verified after (read-only check, 10 rows, all OK): sales_doc_profiles.app_logo_png_base64 and its check; seven
  zera_* columns and seven stations_zera_* checks on app.stations; app.zera_returns exists with RLS enabled and
  forced, owner migration_owner, one policy; app_runtime owns no objects in the app schema.
Merged to main:                #272 (the code for these migrations was already live before they were applied)
Smoke test passed (time, who): (to fill in: logo upload, station Zera details save and reopen, Zera return report)
Reopened to staff (time):      (to fill in)
Problems found:                none during the migration (two harmless Drizzle NOTICEs: schema and table already exist)
```

### Record: migrations 0120 to 0121 past_day_entry, owner_self_approval (2026-11-23)

Migrations only. The live smoke test of the new behaviour is still to be recorded. The code for both was already
live before they were applied (merged to `main` as #288 and #290, which auto-deploy), so past-day entry and the
owner exception for delivery loss claims could not work until now.

```
Migration date:                2026-11-23
Migrations commit (full SHA):  e29868221c09860fce4baebed2559fc28c1bb212 (fresh clone, detached checkout of main at the #293 merge)
  0120 sha256 5edd20e0...8d1b93, 0121 sha256 e8ddee88...cb78f (both checked against the repo before applying)
Operator:                      Project owner (hidden-prompt DATABASE_DIRECT_URL, cleared afterwards)
Production migration count before: 104 (newest id 104, read in the Neon SQL editor)   after: 106 (newest id 106)
Last migration tag after:      0121_owner_self_approval
Restore point identifier:      br-old-bonus-b2dsoe3f (Neon branch from production main, taken 2026-11-23; created
  with Neon's default 1-day expiry, so it was due to delete itself on 2026-11-24 07:29 GMT+2 unless the owner
  changed it. Whether the expiry was changed is not recorded here.)
Verified after (read-only checks, all OK):
  - go_live_date (text, nullable) on app.stations; entered_late (boolean, not null, default false),
    entered_late_by (uuid, nullable) and entered_late_at (timestamptz, nullable) on app.station_business_days.
  - Constraints present: stations_go_live_date_ck, station_business_days_entered_late_ck,
    station_business_days_entered_late_by_fk. fuel_delivery_loss_claims_other_person_ck is gone (0121).
  - RLS enabled and forced on app.stations and app.station_business_days, owner migration_owner;
    app_runtime owns 0 objects in the app schema.
  - Not re-run here: the full runtime-role proof (the "Runtime-role proof" CI job logic).
Merged to main:                #288 (0120) and #290 (0121); the code was live before the migrations were applied
Smoke test passed (time, who): (to fill in: record a past day on or after a station's go-live date; as owner,
  approve a delivery loss claim you recorded yourself)
Reopened to staff (time):      not applicable (no freeze was held for two additive migrations)
Problems found:                none during the migration (two harmless Drizzle NOTICEs: schema and table already exist)
```
