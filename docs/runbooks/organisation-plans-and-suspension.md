# Organisation plans, suspension and restore (DEC-064, migration 0129)

Operator-only. Run in a SQL session connected as the **migration owner**, with the credential typed
into a hidden prompt or the Neon console. No runtime role can run any of this.

## See every organisation

Easiest: `pnpm ops:organisations` (add `pending` to see only sign-ups waiting for a decision). It needs
`DATABASE_DIRECT_URL` as the migration owner in your shell. The SQL below does the same by hand.

```sql
SELECT t.id, t.name, t.status, t.plan_key, t.created_at,
       (SELECT count(*) FROM app.stations s WHERE s.tenant_id = t.id AND s.status <> 'ARCHIVED') AS stations,
       (SELECT count(*) FROM app.memberships m WHERE m.tenant_id = t.id AND m.status = 'ACTIVE') AS active_staff,
       sg.status AS signup_status
  FROM app.tenants t
  LEFT JOIN platform.organisation_signups sg ON sg.tenant_id = t.id
 ORDER BY t.created_at;
```

## Change a plan

```sql
SELECT platform.set_organisation_plan('<tenant id>', 'GROWTH', '<your name>', 'agreed on invoice 0012');
```

Keys: `STARTER`, `GROWTH`, `GROUP`, `UNLIMITED`. The change takes effect on the next station add or
staff invitation. Existing stations and staff are never removed if an organisation is over a limit
after a downgrade; it simply cannot add more until it is back under.

## Plan changes owners make themselves (DEC-065, migration 0132)

An owner can switch between Starter, Growth and Group in Settings → Plan. You get an email, and
`pnpm ops:plans` lists the changes you have not invoiced yet. After invoicing, run
`pnpm ops:plans done <id> "<your name>"`. Unlimited is never self-service. If someone upgraded and
does not pay, move them back with `platform.set_organisation_plan` or suspend them.

## Suspend (stops everyone in the organisation signing in to it)

```sql
SELECT platform.suspend_organisation('<tenant id>', '<your name>', 'invoice unpaid since 1 Dec');
```

Returns how many people were suspended. Data is kept. Only an `ACTIVE` organisation can be
suspended. Existing sessions stop working on their next request because membership is no longer
ACTIVE.

## Restore

```sql
SELECT platform.restore_organisation('<tenant id>', '<your name>');
```

Re-activates exactly the memberships suspension moved. Anyone an owner had deactivated before stays
deactivated.

## History

```sql
SELECT done_at, action, detail, done_by FROM platform.organisation_admin_log
 WHERE tenant_id = '<tenant id>' ORDER BY done_at;
```

Applying migration 0129 to production is a separate explicit operation; run it after 0128.

## Sales enquiries ("Talk to sales", migration 0130)

```
pnpm ops:sales                                              # new enquiries
pnpm ops:sales all                                          # every enquiry
pnpm ops:sales done <id> CONTACTED|CLOSED "<your name>" "<note>"
```

Set `SALES_NOTIFY_EMAIL` in the deployment to also be emailed each enquiry as it arrives. Without it
enquiries are only stored, so check `pnpm ops:organisations` (it shows how many are waiting) regularly.

### Release record: migration 0132 applied to production (2026-12-06)

Applied by the operator with `scripts/production/apply-plan-switch-migration.sh` from release commit `9cc54f87a0e39050c67f5de8e1cd450f5a40a0ec`, after a Neon snapshot named "before 0132" (taken 18:53 UTC, never expires). Pre-check: 116 rows, none of the new objects. Post-check: all PASS, 117 rows, `app.change_own_organisation_plan` exists, owned by `migration_owner`, SECURITY DEFINER, executable by `app_runtime` and not by PUBLIC, the operator log accepts `PLAN_CHANGED_BY_OWNER`, the plan guard trigger is still on `app.tenants`. Existing organisations: one, `UNLIMITED`, unchanged. The web release (Plan tab) is not yet deployed.

### Releasing owner plan switching (migration 0132)

Order matters: apply the migration first, then let the web release go live. The Plan tab calls
`app.change_own_organisation_plan`, which does not exist until 0132 is applied.

1. Take a Neon restore point.
2. From a clean checkout of the release commit, run `scripts/production/apply-plan-switch-migration.sh`.
   It asks for the migration-owner address at a hidden prompt, runs a read-only pre-check
   (116 migrations, none of the new objects), waits for you to type APPLY, applies 0132, then runs a
   read-only post-check (117 migrations, function owned by `migration_owner`, `app_runtime` can execute it,
   PUBLIC cannot).
3. Merge the release. Then run `pnpm ops:plans` to see changes waiting to be invoiced.

Record the release SHA and the 117-row result here once done.
