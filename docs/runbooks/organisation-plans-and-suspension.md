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
