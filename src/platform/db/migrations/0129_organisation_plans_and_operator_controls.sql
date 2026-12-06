-- Subscription tiers and operator controls (DEC-064). Additive. Local databases until approved;
-- applying to any real database is a separate explicit operation (DEC-004).
--
--   * app.tenants.plan_key defaults to UNLIMITED, so existing organisations and any row made by
--     other tooling are unchanged. Self-service signup sets STARTER explicitly (function restated
--     below, identical to 0128 except for that one column).
--   * A tenant's own session must never be able to change its plan, so a trigger refuses any
--     plan_key change unless the session user is migration_owner (the operator).
--   * Operator functions (no runtime role may run them): set plan, suspend, restore, plus an
--     operator log. Suspension works through memberships, which the existing RLS boundary and
--     authority loader already treat as "no access", so no core RLS function is changed.

ALTER TABLE app.tenants ADD COLUMN plan_key text NOT NULL DEFAULT 'UNLIMITED';
ALTER TABLE app.tenants
  ADD CONSTRAINT tenants_plan_key_ck CHECK (plan_key IN ('STARTER', 'GROWTH', 'GROUP', 'UNLIMITED'));
--> statement-breakpoint

CREATE FUNCTION app.guard_tenant_plan_key() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, app
AS $$
BEGIN
  IF NEW.plan_key IS DISTINCT FROM OLD.plan_key AND current_user <> 'migration_owner' THEN
    RAISE EXCEPTION 'plan can only be changed by the platform operator' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
ALTER FUNCTION app.guard_tenant_plan_key() OWNER TO migration_owner;
REVOKE ALL ON FUNCTION app.guard_tenant_plan_key() FROM PUBLIC;
CREATE TRIGGER guard_tenant_plan_key BEFORE UPDATE OF plan_key ON app.tenants
  FOR EACH ROW EXECUTE FUNCTION app.guard_tenant_plan_key();
--> statement-breakpoint

CREATE TABLE "platform"."organisation_admin_log" (
  "id" uuid PRIMARY KEY NOT NULL DEFAULT gen_random_uuid(),
  "tenant_id" uuid NOT NULL,
  "action" text NOT NULL,
  "detail" text,
  "done_by" text NOT NULL,
  "done_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "organisation_admin_log_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "app"."tenants" ("id"),
  CONSTRAINT "organisation_admin_log_action_ck" CHECK ("action" IN ('PLAN_CHANGED', 'SUSPENDED', 'RESTORED'))
);
--> statement-breakpoint
ALTER TABLE "platform"."organisation_admin_log" OWNER TO migration_owner;
ALTER TABLE "platform"."organisation_admin_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform"."organisation_admin_log" FORCE ROW LEVEL SECURITY;
CREATE POLICY organisation_admin_log_operator ON "platform"."organisation_admin_log"
  TO migration_owner USING (current_user = 'migration_owner')
  WITH CHECK (current_user = 'migration_owner');
REVOKE ALL ON "platform"."organisation_admin_log" FROM PUBLIC;
--> statement-breakpoint

-- Memberships that suspension moved ACTIVE -> SUSPENDED, so restore brings back exactly those
-- and never un-suspends someone an owner had deactivated on purpose.
CREATE TABLE "platform"."organisation_suspended_memberships" (
  "tenant_id" uuid NOT NULL,
  "membership_id" uuid NOT NULL,
  "suspended_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("tenant_id", "membership_id"),
  CONSTRAINT "org_susp_mem_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "app"."tenants" ("id"),
  CONSTRAINT "org_susp_mem_membership_fk" FOREIGN KEY ("membership_id") REFERENCES "app"."memberships" ("id")
);
--> statement-breakpoint
ALTER TABLE "platform"."organisation_suspended_memberships" OWNER TO migration_owner;
ALTER TABLE "platform"."organisation_suspended_memberships" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform"."organisation_suspended_memberships" FORCE ROW LEVEL SECURITY;
CREATE POLICY org_susp_mem_operator ON "platform"."organisation_suspended_memberships"
  TO migration_owner USING (current_user = 'migration_owner')
  WITH CHECK (current_user = 'migration_owner');
REVOKE ALL ON "platform"."organisation_suspended_memberships" FROM PUBLIC;
--> statement-breakpoint

CREATE FUNCTION platform.set_organisation_plan(p_tenant_id uuid, p_plan_key text, p_done_by text, p_note text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, app, platform
AS $$
DECLARE v_old text;
BEGIN
  IF p_plan_key NOT IN ('STARTER', 'GROWTH', 'GROUP', 'UNLIMITED')
     OR p_done_by IS NULL OR length(btrim(p_done_by)) NOT BETWEEN 2 AND 160
  THEN
    RAISE EXCEPTION 'plan change input is invalid' USING ERRCODE = '22023';
  END IF;
  SELECT plan_key INTO v_old FROM app.tenants WHERE id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'organisation not found' USING ERRCODE = 'P0002'; END IF;
  UPDATE app.tenants SET plan_key = p_plan_key, updated_at = now() WHERE id = p_tenant_id;
  INSERT INTO platform.organisation_admin_log (tenant_id, action, detail, done_by)
    VALUES (p_tenant_id, 'PLAN_CHANGED', v_old || ' -> ' || p_plan_key || coalesce(': ' || left(p_note, 500), ''), btrim(p_done_by));
  RETURN p_plan_key;
END
$$;
ALTER FUNCTION platform.set_organisation_plan(uuid, text, text, text) OWNER TO migration_owner;
REVOKE ALL ON FUNCTION platform.set_organisation_plan(uuid, text, text, text) FROM PUBLIC;
--> statement-breakpoint

CREATE FUNCTION platform.suspend_organisation(p_tenant_id uuid, p_done_by text, p_reason text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, app, platform
AS $$
DECLARE v_status text; v_count integer;
BEGIN
  IF p_done_by IS NULL OR length(btrim(p_done_by)) NOT BETWEEN 2 AND 160 THEN
    RAISE EXCEPTION 'suspension input is invalid' USING ERRCODE = '22023';
  END IF;
  SELECT status INTO v_status FROM app.tenants WHERE id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'organisation not found' USING ERRCODE = 'P0002'; END IF;
  IF v_status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'only an active organisation can be suspended' USING ERRCODE = 'P0001';
  END IF;
  WITH moved AS (
    UPDATE app.memberships SET status = 'SUSPENDED'
     WHERE tenant_id = p_tenant_id AND status = 'ACTIVE'
    RETURNING id
  ), logged AS (
    INSERT INTO platform.organisation_suspended_memberships (tenant_id, membership_id)
    SELECT p_tenant_id, id FROM moved
    ON CONFLICT DO NOTHING
    RETURNING 1
  )
  SELECT count(*) INTO v_count FROM moved;
  UPDATE app.tenants SET status = 'SUSPENDED', updated_at = now() WHERE id = p_tenant_id;
  INSERT INTO platform.organisation_admin_log (tenant_id, action, detail, done_by)
    VALUES (p_tenant_id, 'SUSPENDED', left(p_reason, 500), btrim(p_done_by));
  RETURN v_count;
END
$$;
ALTER FUNCTION platform.suspend_organisation(uuid, text, text) OWNER TO migration_owner;
REVOKE ALL ON FUNCTION platform.suspend_organisation(uuid, text, text) FROM PUBLIC;
--> statement-breakpoint

CREATE FUNCTION platform.restore_organisation(p_tenant_id uuid, p_done_by text)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, app, platform
AS $$
DECLARE v_status text; v_count integer;
BEGIN
  IF p_done_by IS NULL OR length(btrim(p_done_by)) NOT BETWEEN 2 AND 160 THEN
    RAISE EXCEPTION 'restore input is invalid' USING ERRCODE = '22023';
  END IF;
  SELECT status INTO v_status FROM app.tenants WHERE id = p_tenant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'organisation not found' USING ERRCODE = 'P0002'; END IF;
  IF v_status <> 'SUSPENDED' THEN
    RAISE EXCEPTION 'only a suspended organisation can be restored' USING ERRCODE = 'P0001';
  END IF;
  WITH back AS (
    UPDATE app.memberships m SET status = 'ACTIVE'
     WHERE m.tenant_id = p_tenant_id AND m.status = 'SUSPENDED'
       AND EXISTS (SELECT 1 FROM platform.organisation_suspended_memberships s
                    WHERE s.tenant_id = p_tenant_id AND s.membership_id = m.id)
    RETURNING m.id
  )
  SELECT count(*) INTO v_count FROM back;
  DELETE FROM platform.organisation_suspended_memberships WHERE tenant_id = p_tenant_id;
  UPDATE app.tenants SET status = 'ACTIVE', updated_at = now() WHERE id = p_tenant_id;
  INSERT INTO platform.organisation_admin_log (tenant_id, action, detail, done_by)
    VALUES (p_tenant_id, 'RESTORED', NULL, btrim(p_done_by));
  RETURN v_count;
END
$$;
ALTER FUNCTION platform.restore_organisation(uuid, text) OWNER TO migration_owner;
REVOKE ALL ON FUNCTION platform.restore_organisation(uuid, text) FROM PUBLIC;

--> statement-breakpoint

CREATE OR REPLACE FUNCTION app.create_self_service_organisation(
  p_tenant_id uuid,
  p_user_id uuid,
  p_membership_id uuid,
  p_clerk_user_id text,
  p_email text,
  p_owner_name text,
  p_organisation_name text,
  p_first_station_name text,
  p_signup_event jsonb
)
RETURNS TABLE (tenant_id uuid, membership_id uuid, user_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app, platform
AS $$
DECLARE
  v_tenant_id uuid := p_tenant_id;
  v_user_id uuid := p_user_id;
  v_membership_id uuid := p_membership_id;
  v_email text := lower(btrim(p_email));
  v_name text := btrim(p_organisation_name);
  v_owner text := btrim(p_owner_name);
  v_station text := btrim(p_first_station_name);
  v_base text;
  v_slug text;
  v_attempt integer := 0;
BEGIN
  IF p_tenant_id IS NULL OR p_user_id IS NULL OR p_membership_id IS NULL
     OR p_clerk_user_id IS NULL OR p_clerk_user_id !~ '^user_[a-zA-Z0-9]+$'
     OR v_email IS NULL OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR length(v_email) > 320
     OR v_name IS NULL OR length(v_name) NOT BETWEEN 2 AND 120
     OR v_owner IS NULL OR length(v_owner) NOT BETWEEN 2 AND 120
     OR v_station IS NULL OR length(v_station) NOT BETWEEN 1 AND 160
  THEN
    RAISE EXCEPTION 'organisation signup input is invalid' USING ERRCODE = '22023';
  END IF;

  -- The audit event is signed by the application. It must describe exactly this signup.
  IF p_signup_event IS NULL
     OR p_signup_event->>'eventId' IS NULL
     OR p_signup_event->>'eventCode' IS DISTINCT FROM 'ACCESS.ORGANISATION_SIGNUP_REQUESTED'
     OR p_signup_event->>'requestId' IS NULL
     OR p_signup_event->>'occurredAt' IS NULL
     OR p_signup_event->>'keyId' IS NULL
     OR p_signup_event->>'algorithm' IS DISTINCT FROM 'hmac-sha256'
     OR p_signup_event->>'signature' IS NULL
     OR p_signup_event->>'tenantId' IS DISTINCT FROM v_tenant_id::text
     OR p_signup_event->>'membershipId' IS DISTINCT FROM v_membership_id::text
     OR p_signup_event->>'actorId' IS DISTINCT FROM v_user_id::text
     OR lower(p_signup_event::text) ~ '(password|secret|token|cookie)'
  THEN
    RAISE EXCEPTION 'organisation signup audit event is invalid' USING ERRCODE = '22023';
  END IF;

  -- One organisation per person, decided under a lock so two quick clicks cannot make two.
  PERFORM pg_advisory_xact_lock(hashtextextended('organisation-signup:' || p_clerk_user_id, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('organisation-signup:' || v_email, 0));
  IF EXISTS (
       SELECT 1 FROM app.auth_identities
        WHERE provider = 'CLERK' AND provider_user_id = p_clerk_user_id
     )
     OR EXISTS (SELECT 1 FROM app.users WHERE lower(btrim(email)) = v_email)
  THEN
    RAISE EXCEPTION 'organisation signup already exists' USING ERRCODE = '23505';
  END IF;

  -- The address is made here from the name plus a random suffix; the visitor never picks it.
  v_base := trim(both '-' FROM regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'));
  v_base := left(CASE WHEN v_base = '' THEN 'organisation' ELSE v_base END, 40);
  LOOP
    v_slug := v_base || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
    EXIT WHEN NOT EXISTS (SELECT 1 FROM app.tenants t WHERE t.slug = v_slug);
    v_attempt := v_attempt + 1;
    IF v_attempt > 8 THEN
      RAISE EXCEPTION 'organisation address could not be allocated' USING ERRCODE = '23505';
    END IF;
  END LOOP;

  INSERT INTO app.tenants (id, name, slug, status, plan_key)
    VALUES (v_tenant_id, v_name, v_slug, 'ACTIVE', 'STARTER');
  INSERT INTO app.users (id, name, email, email_verified) VALUES (v_user_id, v_owner, v_email, true);
  INSERT INTO app.auth_identities (internal_user_id, provider, provider_user_id)
    VALUES (v_user_id, 'CLERK', p_clerk_user_id);
  -- INVITED = no access under RLS until the operator approves the organisation.
  INSERT INTO app.memberships (id, tenant_id, identity_id, status)
    VALUES (v_membership_id, v_tenant_id, v_user_id, 'INVITED');
  INSERT INTO app.membership_role_assignments (
    id, tenant_id, membership_id, role_code, scope_type, legal_entity_id, station_id, expires_at
  ) VALUES (gen_random_uuid(), v_tenant_id, v_membership_id, 'OWNER', 'TENANT', NULL, NULL, NULL);
  INSERT INTO platform.organisation_signups (
    tenant_id, owner_user_id, membership_id, first_station_name
  ) VALUES (v_tenant_id, v_user_id, v_membership_id, v_station);
  INSERT INTO platform.security_events (
    id, tenant_id, membership_id, actor_id, event_code, request_id, occurred_at, details,
    key_id, algorithm, signature
  ) VALUES (
    (p_signup_event->>'eventId')::uuid, v_tenant_id, v_membership_id, v_user_id,
    p_signup_event->>'eventCode', (p_signup_event->>'requestId')::uuid,
    (p_signup_event->>'occurredAt')::timestamptz, p_signup_event->'details',
    p_signup_event->>'keyId', p_signup_event->>'algorithm', p_signup_event->>'signature'
  );

  tenant_id := v_tenant_id;
  membership_id := v_membership_id;
  user_id := v_user_id;
  RETURN NEXT;
END
$$;
ALTER FUNCTION app.create_self_service_organisation(uuid, uuid, uuid, text, text, text, text, text, jsonb) OWNER TO migration_owner;
REVOKE ALL ON FUNCTION app.create_self_service_organisation(uuid, uuid, uuid, text, text, text, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.create_self_service_organisation(uuid, uuid, uuid, text, text, text, text, text, jsonb) TO app_runtime;
