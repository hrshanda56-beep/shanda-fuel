#!/usr/bin/env bash
# Applies migrations 0128-0131 to production, in order, with checks before and after.
# Secret-free: the database address is typed at a hidden prompt, held only in this shell,
# and cleared on exit. It never appears in argv, a file or a log.
#
# Run it yourself, from a CLEAN checkout of the exact release commit, AFTER you have taken a
# backup / Neon restore point. Nothing here deploys the web app.
set -euo pipefail
cd "$(dirname "$0")/../.."

[ -z "$(git status --porcelain)" ] || { echo "Working tree is not clean. Use a clean checkout of the release commit."; exit 1; }
echo "Release commit: $(git rev-parse HEAD)"
for f in 0128_self_service_organisation_signup 0129_organisation_plans_and_operator_controls 0130_sales_enquiries 0131_suspended_organisation_no_new_access; do
  [ -f "src/platform/db/migrations/$f.sql" ] || { echo "Missing migration $f"; exit 1; }
done

unset DATABASE_URL
trap 'unset DATABASE_DIRECT_URL' EXIT
printf 'Migration-owner DATABASE_DIRECT_URL (hidden): '
read -rs DATABASE_DIRECT_URL; echo
export DATABASE_DIRECT_URL
case "$DATABASE_DIRECT_URL" in
  postgres://*|postgresql://*) ;;
  *) echo "That does not look like a Postgres address."; exit 1 ;;
esac

echo; echo "== 1. Read-only pre-check =="
pnpm exec tsx scripts/production/signup-migrations-check.ts pre

echo
read -r -p "Backup / restore point taken and the pre-check above is all PASS? Type APPLY to continue: " answer
[ "$answer" = "APPLY" ] || { echo "Stopped. Nothing was changed."; exit 1; }

echo; echo "== 2. Applying (drizzle applies 0128, 0129, 0130, 0131 in order) =="
pnpm db:migrate

echo; echo "== 3. Read-only post-check =="
pnpm exec tsx scripts/production/signup-migrations-check.ts post
echo; echo "Done. Record the release commit above and the 116-row result in the runbook."
