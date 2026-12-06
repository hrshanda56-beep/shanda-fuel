# Self-service signup: approving a new organisation (DEC-060, migration 0128)

A person who signs up at `https://fuel.shandahr.com/signup` gets a brand-new organisation that is
**pending**. They can sign in, but they can open nothing until you approve it. Approval is an
operator action: it is not available to the web application or any runtime role.

Run these in a SQL session connected as the **migration owner** (the same role used for
`pnpm db:migrate`). Type the credential into a hidden terminal prompt or the Neon console; never
paste it into chat or a file. Nothing here prints a secret.

## 1. See who is waiting

```sql
SELECT s.tenant_id, t.name AS company, s.first_station_name AS first_station,
       u.name AS owner, u.email, s.requested_at
  FROM platform.organisation_signups s
  JOIN app.tenants t ON t.id = s.tenant_id
  JOIN app.users u ON u.id = s.owner_user_id
 WHERE s.status = 'PENDING'
 ORDER BY s.requested_at;
```

Check the company and the email look genuine before approving.

## 2. Approve (opens the owner's access) and email the owner

Preferred: the operator script. It approves, then emails the owner a "Your company is approved"
message with a sign-in link (no password or token in it; they use the email and password they chose
at sign-up). Put the migration owner's connection string in `DATABASE_DIRECT_URL` through a hidden
prompt, and make sure `RESEND_API_KEY`, `RESEND_FROM_EMAIL` and `APP_URL` are set for the shell.

```
pnpm ops:decide-signup <tenant_id from step 1> APPROVED "<your name>" "checked"
```

If the email cannot be sent the approval still stands; the script says so (exit code 2) and you tell
the owner yourself. A second decision on the same signup is refused.

Or, by hand in SQL (no email is sent):

```sql
SELECT platform.decide_organisation_signup(
  '<tenant_id from step 1>'::uuid, 'APPROVED', '<your name>', 'checked');
```

The owner's membership becomes active, and the company's legal entity and the first station the
owner named at sign-up (code `MAIN`, status onboarding) are created in the same step. They can
sign in at `https://fuel.shandahr.com` and go through guided setup (fuel, pumps, activation).
Rejecting creates nothing.

## 3. Or reject (the owner is emailed your reason)

```
pnpm ops:decide-signup <tenant_id from step 1> REJECTED "<your name>" "<reason the owner will read>"
```

The reason is required (5 to 500 characters), is stored with the decision and is emailed to the owner
word for word, so write it for them: plain, polite, no internal notes. A missing reason stops the
command before anything is written. The organisation is archived and the owner stays locked out. The
email does not contain a sign-in link. A decision can be made only once; to reverse one, raise it as
a separate reviewed change. By hand in SQL (no email is sent):

```sql
SELECT platform.decide_organisation_signup(
  '<tenant_id from step 1>'::uuid, 'REJECTED', '<your name>', '<short reason>');
```

## 4. Check (read-only)

```sql
SELECT status, decided_at, decided_by FROM platform.organisation_signups
 WHERE tenant_id = '<tenant_id>';
```

## Before turning signup on in production

1. Apply migration 0128, after 0127 (see `v1-migration-and-release.md`). Applying it does not open signup by
   itself: the page exists only in a deployed build, and Clerk must also allow sign-up.
2. In the Clerk dashboard, allow sign-up with email + password and **require email verification**;
   turn on Clerk's bot protection for sign-up.
3. Confirm `AUDIT_SIGNING_KEY_ID` and `AUDIT_SIGNING_KEY` are set for the web application.
4. After deploy, sign up a test company with a throwaway email, confirm it shows "We are checking
   your sign-up" and can open nothing, approve it, confirm it opens on the station they named, then archive
   it (reject is only for pending ones; ask for a reviewed clean-up).

## Known limits (DEC-060 item 6)

No billing, no operator approval screen (script or SQL only), no self-service delete or export, one
organisation per person, and no email is sent when deciding by hand in SQL. The rejection email has no support address to contact yet (it says "reply to this email or contact us").

Found 2026-12-06 by walking a new company through guided setup in a browser (as the restricted
application database role, TEI Oils beside it): every setup screen works and saves, ending with the
opening balances locked and posted. The station then goes live once the person invited to it has
joined. One existing defect sat on this path and is **fixed (owner approved 2026-12-06)**:
`opening-wizard.tsx`, `opening-balance-workspace.tsx` and `inventory/ui/tank-detail.tsx` looked for
`code` in the error body, but the server sends `error`, so a lapsed identity check showed a message
instead of the "Confirm it is you" dialog. They now read `error` first, then `code`; UI lock re-baselined.

Also open (2026-12-05):
- A **rejected** owner cannot sign up again: their email stays registered and the membership stays
  INVITED. What a rejected person should be able to do is a product decision for the owner.
- BotID is not on the sign-up route (only the persistent rate limit). Needs the `botid` dependency.
- A pending or rejected owner who signs in through `/login` lands on `/workplace`, which still says
  "ask your manager". `/workplace` is UI-locked; routing them to `/signup/status` there needs an
  owner-approved re-baseline. Going to `/signup` directly already routes them correctly.
- No legal terms or privacy policy exist yet; they should exist before signup is public.
