# Production reset to the two owner accounts (DEC-061)

One-time go-live operation. The **operator runs it**; an agent must not contact production.
Never paste the connection string into chat, a file or the command line: the scripts ask for it
at a hidden prompt. Use the **direct** (non-pooled) `migration_owner` connection string for the
`main` branch.

## 0. Before anything
- Neon backup branch `pre-wipe-2026-12-02` exists, forked from `main`, auto-delete **Never**.
  (Neon Time Travel on the Free plan is only 6 hours, so the branch is the real backup.)
- Tell everyone the system is closed for a few minutes. The reset locks tables briefly.
- Release SHA noted: `git rev-parse HEAD` in the worktree.

## 1. Dry run (read only, changes nothing)
```
node --import tsx scripts/production/reset-to-three-owners-dry-run.ts
```
Enter the first owner's staff number and the second owner's email when asked. Expect: 2 accounts, 1 organisation, no warnings.

## 2. The reset
```
node --import tsx scripts/production/reset-to-two-owners-apply.ts
```
It prints a plan (nothing changed yet). Read it. Then type `WIPE shanda_fuel` to proceed;
anything else cancels. The whole change is one transaction: any failed check rolls back
and nothing is changed.

Expected last lines: `COMMITTED ...` and `verified: 2 accounts, 2 memberships, 2 role assignments, reference tables unchanged: true`.

If it stops before COMMITTED, the database is unchanged. The most likely stop is
"migration_owner may not TRUNCATE: <tables>": a table is owned by another role. Do not work
around it; report the table list.

## 3. After
0. **Add the company's legal entity first.** The reset empties `app.legal_entities`, and owners see "You don't have a workplace yet" until one exists (found live on 2026-12-02). Run `node --import tsx scripts/production/add-first-legal-entity.ts` (hidden direct `migration_owner` URI, then the company's legal name, then type `ADD <database>`). It inserts one row, only if the organisation has no legal entities and no stations. It leaves no audit event (see DEC-061 item 9).
1. Both owners sign out, sign in at `https://fuel.shandahr.com` and confirm they land in an empty organisation.
2. Run guided setup (station, tanks, pumps, products, prices).
3. An owner re-invites the pending staff member from Settings > Staff.
4. Delete the stored files in Cloudflare R2 (bucket for the app): empty it in the dashboard after step 1 passes.
5. Optional: remove the six orphan accounts in the Clerk dashboard.

## Rollback
Before committing: answer anything but the phrase. After committing: restore from the Neon
branch `pre-wipe-2026-12-02` (Neon console > Restore, or point `main` at the branch). That
returns everything, including the old audit log. Do not delete the branch until the new system
has run cleanly for at least a few weeks.

## Rehearsal evidence (2026-12-02, local PG18 copy, not production)
Cancel path leaves data unchanged; a missing TRUNCATE permission aborts before any change;
a full run left 2 users, 1 tenant, 2 memberships, 2 assignments, 0 stations, 0 audit events,
reference tables unchanged (440 role permissions).
