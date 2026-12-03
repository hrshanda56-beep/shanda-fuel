-- diagnostics-no-inherit.sql
--
-- Operator-run, reviewed role change. It is NOT a migration and is never run by deploy.
--
-- Why: ops/db/bootstrap.sql defines diagnostics_readonly as NOINHERIT with column-limited grants.
-- On Neon the role was created through the console and is a member of neon_superuser, which holds
-- pg_read_all_data. That grant inherits, so the column ACLs (for example migration 0125, which hides
-- the stamp and signature pictures) are bypassed. ALTER ROLE ... NOINHERIT does not change an
-- existing grant on PostgreSQL 16+, so the grant itself must be restated.
--
-- What it does: for every role diagnostics_readonly is a member of, restate that grant as
-- INHERIT FALSE, SET FALSE. Membership stays on record. Nothing is dropped, recreated or granted
-- to anyone else, and neon_superuser itself is not touched (AGENTS.md 7.2).
--
-- Run as the role that made the original grant (on Neon, the project owner role), with
-- ON_ERROR_STOP=1. Production needs explicit human approval, hidden-prompt credentials and a
-- dry run first: run with  -v mode=check  (default, read-only) and review the output; then
-- -v mode=apply. Optional: -v target_role=<name> (default diagnostics_readonly).
--
-- Rollback (restores the old, wider access):
--   GRANT neon_superuser TO diagnostics_readonly WITH INHERIT TRUE, SET TRUE;

\if :{?mode}
\else
  \set mode check
\endif
\if :{?target_role}
\else
  \set target_role diagnostics_readonly
\endif

SELECT set_config('lockdown.mode', :'mode', false) AS _mode,
       set_config('lockdown.target', :'target_role', false) AS _target \gset

BEGIN;

DO $$
DECLARE
  target   text := current_setting('lockdown.target');
  mode     text := current_setting('lockdown.mode');
  m        record;
  leaked   int;
BEGIN
  IF mode NOT IN ('check', 'apply') THEN
    RAISE EXCEPTION 'mode must be check or apply, got %', mode;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = target) THEN
    RAISE EXCEPTION 'role % does not exist', target;
  END IF;
  IF (SELECT rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb FROM pg_roles WHERE rolname = target) THEN
    RAISE EXCEPTION 'role % has a privileged attribute; stop and review by hand', target;
  END IF;

  FOR m IN
    SELECT r.rolname AS parent, g.rolname AS grantor, am.inherit_option, am.set_option
      FROM pg_auth_members am
      JOIN pg_roles r ON r.oid = am.roleid
      JOIN pg_roles g ON g.oid = am.grantor
     WHERE am.member = target::regrole
     ORDER BY r.rolname
  LOOP
    RAISE NOTICE 'membership: % <- % (grantor %, inherit %, set %)',
      target, m.parent, m.grantor, m.inherit_option, m.set_option;
    IF mode = 'apply' AND (m.inherit_option OR m.set_option) THEN
      IF m.grantor <> current_user THEN
        RAISE EXCEPTION 'grant of % to % was made by %, run as that role (current_user is %)',
          m.parent, target, m.grantor, current_user;
      END IF;
      EXECUTE format('GRANT %I TO %I WITH INHERIT FALSE, SET FALSE', m.parent, target);
      RAISE NOTICE 'restated % -> % as INHERIT FALSE, SET FALSE', m.parent, target;
    END IF;
  END LOOP;

  -- Proof: no inherited role may leave the target able to read every column of an app table.
  SELECT count(*) INTO leaked
    FROM pg_auth_members am
   WHERE am.member = target::regrole AND (am.inherit_option OR am.set_option);
  IF mode = 'apply' AND leaked > 0 THEN
    RAISE EXCEPTION 'proof failed: % grant(s) still inherit or allow SET ROLE', leaked;
  END IF;
  IF mode = 'check' THEN
    RAISE NOTICE 'check only: % grant(s) would be restated. Nothing was changed.', leaked;
  ELSE
    RAISE NOTICE 'applied: % has no inheriting or settable role memberships.', target;
  END IF;
END
$$;

SELECT 'pg_read_all_data via membership: ' ||
       pg_has_role(:'target_role', 'pg_read_all_data', 'usage') AS proof_inherits_read_all_data;

COMMIT;
