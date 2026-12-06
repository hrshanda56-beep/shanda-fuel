-- Self-service organisation signup (DEC-060). A person with a verified email creates a brand-new
-- organisation (tenant) and becomes its owner. Additive only. Local development databases until
-- approved; applying it to any real database is a separate explicit operation (DEC-004).
--
-- Security shape (mirrors 0030/0031):
--   * The web role (app_runtime) has no policy that lets it insert a tenant, so creation goes
--     through ONE SECURITY DEFINER function owned by migration_owner with a fixed search path, no
--     public execute and execute granted to app_runtime only.
--   * The new owner's membership is created INVITED, which has_active_membership() already treats
--     as "no access", so a pending owner reads and writes nothing under RLS.
--   * Approval is a separate function that is NOT granted to any runtime role. The platform
--     operator runs it as migration_owner (see docs/runbooks/self-service-signup-approval.md).

CREATE TABLE "platform"."organisation_signups" (
  "tenant_id" uuid PRIMARY KEY NOT NULL,
  "owner_user_id" uuid NOT NULL,
  "membership_id" uuid NOT NULL,
  "status" text NOT NULL DEFAULT 'PENDING',
  "first_station_name" text NOT NULL,
  "requested_at" timestamp with time zone NOT NULL DEFAULT now(),
  "decided_at" timestamp with time zone,
  "decided_by" text,
  "decision_note" text,
  CONSTRAINT "organisation_signups_status_ck" CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED')),
  CONSTRAINT "organisation_signups_station_name_ck" CHECK (length("first_station_name") BETWEEN 1 AND 160),
  CONSTRAINT "organisation_signups_decided_ck" CHECK (
    ("status" = 'PENDING' AND "decided_at" IS NULL) OR ("status" <> 'PENDING' AND "decided_at" IS NOT NULL)
  ),
  CONSTRAINT "organisation_signups_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "app"."tenants" ("id"),
  CONSTRAINT "organisation_signups_owner_fk" FOREIGN KEY ("owner_user_id") REFERENCES "app"."users" ("id"),
  CONSTRAINT "organisation_signups_owner_uidx" UNIQUE ("owner_user_id")
);
--> statement-breakpoint
ALTER TABLE "platform"."organisation_signups" OWNER TO migration_owner;
ALTER TABLE "platform"."organisation_signups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform"."organisation_signups" FORCE ROW LEVEL SECURITY;
CREATE POLICY organisation_signups_security_definer ON "platform"."organisation_signups"
  TO migration_owner USING (current_user = 'migration_owner')
  WITH CHECK (current_user = 'migration_owner');
REVOKE ALL ON "platform"."organisation_signups" FROM PUBLIC;
--> statement-breakpoint

CREATE FUNCTION app.create_self_service_organisation(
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

  INSERT INTO app.tenants (id, name, slug, status) VALUES (v_tenant_id, v_name, v_slug, 'ACTIVE');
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
--> statement-breakpoint

-- The sign-up page asks only about the caller's own Clerk id. It learns a state word and the
-- organisation name, never another organisation's data.
CREATE FUNCTION app.read_organisation_signup_state(p_clerk_user_id text)
RETURNS TABLE (status text, organisation_name text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, app, platform
AS $$
BEGIN
  IF p_clerk_user_id IS NULL OR p_clerk_user_id !~ '^user_[a-zA-Z0-9]+$' THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT signup.status, tenant.name
    FROM app.auth_identities identity
    JOIN platform.organisation_signups signup ON signup.owner_user_id = identity.internal_user_id
    JOIN app.tenants tenant ON tenant.id = signup.tenant_id
   WHERE identity.provider = 'CLERK' AND identity.provider_user_id = p_clerk_user_id;
END
$$;
ALTER FUNCTION app.read_organisation_signup_state(text) OWNER TO migration_owner;
REVOKE ALL ON FUNCTION app.read_organisation_signup_state(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.read_organisation_signup_state(text) TO app_runtime;
--> statement-breakpoint

-- Operator-only. No runtime role may run these; the operator runs them as migration_owner.
CREATE FUNCTION platform.decide_organisation_signup(
  p_tenant_id uuid,
  p_decision text,
  p_decided_by text,
  p_note text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app, platform
AS $$
DECLARE
  v_signup platform.organisation_signups%ROWTYPE;
  v_entity_id uuid;
BEGIN
  IF p_decision NOT IN ('APPROVED', 'REJECTED')
     OR p_decided_by IS NULL OR length(btrim(p_decided_by)) NOT BETWEEN 2 AND 160
  THEN
    RAISE EXCEPTION 'decision input is invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_signup FROM platform.organisation_signups WHERE tenant_id = p_tenant_id FOR UPDATE;
  IF NOT FOUND OR v_signup.status <> 'PENDING' THEN
    RAISE EXCEPTION 'no pending signup for this organisation' USING ERRCODE = 'P0001';
  END IF;
  IF p_decision = 'APPROVED' THEN
    UPDATE app.memberships SET status = 'ACTIVE'
     WHERE tenant_id = p_tenant_id AND id = v_signup.membership_id AND status = 'INVITED';
    -- The owner arrives to a workplace that already exists: one legal entity named like the
    -- company and the first station they named at sign-up. The station keeps the schema's own
    -- timezone default and starts ONBOARDING, so the owner finishes setup in the app. It is the
    -- first station, which every plan allows.
    v_entity_id := gen_random_uuid();
    INSERT INTO app.legal_entities (id, tenant_id, legal_name)
      SELECT v_entity_id, t.id, t.name FROM app.tenants t WHERE t.id = p_tenant_id;
    INSERT INTO app.stations (id, tenant_id, legal_entity_id, code, name, status)
      VALUES (gen_random_uuid(), p_tenant_id, v_entity_id, 'MAIN', v_signup.first_station_name, 'ONBOARDING');
  ELSE
    UPDATE app.tenants SET status = 'ARCHIVED' WHERE id = p_tenant_id;
  END IF;
  UPDATE platform.organisation_signups
     SET status = p_decision, decided_at = clock_timestamp(),
         decided_by = btrim(p_decided_by), decision_note = left(p_note, 500)
   WHERE tenant_id = p_tenant_id;
  RETURN p_decision;
END
$$;
ALTER FUNCTION platform.decide_organisation_signup(uuid, text, text, text) OWNER TO migration_owner;
REVOKE ALL ON FUNCTION platform.decide_organisation_signup(uuid, text, text, text) FROM PUBLIC;
