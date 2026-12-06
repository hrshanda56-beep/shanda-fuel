-- DEC-065: an organisation's owner can switch between the paid tiers themselves.
--
-- The plan_key trigger from 0129 still refuses any change that is not made by migration_owner, so
-- the only way in for a customer is this one SECURITY DEFINER function. It takes the organisation
-- and the person from the verified session settings (never from arguments), requires an ACTIVE
-- OWNER with a tenant-wide role in an ACTIVE organisation, never touches UNLIMITED (operator-only,
-- both as source and target), and refuses a move to a smaller tier the organisation has outgrown.
-- Every change is written to the operator log so it can be invoiced by hand.

ALTER TABLE "platform"."organisation_admin_log" DROP CONSTRAINT "organisation_admin_log_action_ck";
--> statement-breakpoint
ALTER TABLE "platform"."organisation_admin_log"
  ADD CONSTRAINT "organisation_admin_log_action_ck"
  CHECK ("action" IN ('PLAN_CHANGED', 'PLAN_CHANGED_BY_OWNER', 'SUSPENDED', 'RESTORED'));
--> statement-breakpoint
ALTER TABLE "platform"."organisation_admin_log" ADD COLUMN "invoiced_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "platform"."organisation_admin_log" ADD COLUMN "invoiced_by" text;
--> statement-breakpoint

CREATE FUNCTION app.change_own_organisation_plan(p_new_plan text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, app, platform
AS $$
DECLARE
  v_tenant uuid := app.current_tenant_id();
  v_membership uuid := app.current_membership_id();
  v_status text;
  v_old text;
  v_stations integer;
  v_staff integer;
  v_max_stations integer;
  v_max_staff integer;
BEGIN
  IF v_tenant IS NULL OR v_membership IS NULL THEN
    RAISE EXCEPTION 'no organisation session' USING ERRCODE = '42501';
  END IF;
  IF p_new_plan IS NULL OR p_new_plan NOT IN ('STARTER', 'GROWTH', 'GROUP') THEN
    RAISE EXCEPTION 'that plan cannot be chosen here' USING ERRCODE = '22023';
  END IF;

  -- Only an active owner of this organisation, holding a tenant-wide owner role right now.
  IF NOT EXISTS (
    SELECT 1
      FROM app.memberships m
      JOIN app.membership_role_assignments a
        ON a.tenant_id = m.tenant_id AND a.membership_id = m.id
     WHERE m.tenant_id = v_tenant AND m.id = v_membership AND m.status = 'ACTIVE'
       AND a.role_code = 'OWNER' AND a.scope_type = 'TENANT'
       AND (a.expires_at IS NULL OR a.expires_at > now())
  ) THEN
    RAISE EXCEPTION 'only an owner can change the plan' USING ERRCODE = '42501';
  END IF;

  SELECT status, plan_key INTO v_status, v_old FROM app.tenants WHERE id = v_tenant FOR UPDATE;
  IF NOT FOUND OR v_status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'the organisation is not active' USING ERRCODE = '42501';
  END IF;
  IF v_old = 'UNLIMITED' THEN
    RAISE EXCEPTION 'this plan is managed by Shanda Fuel' USING ERRCODE = '42501';
  END IF;
  IF v_old = p_new_plan THEN
    RETURN jsonb_build_object('changed', false, 'from', v_old, 'to', p_new_plan);
  END IF;

  v_max_stations := CASE p_new_plan WHEN 'STARTER' THEN 1 WHEN 'GROWTH' THEN 5 ELSE 25 END;
  v_max_staff := CASE p_new_plan WHEN 'STARTER' THEN 10 WHEN 'GROWTH' THEN 50 ELSE 250 END;
  SELECT count(*)::int INTO v_stations FROM app.stations
   WHERE tenant_id = v_tenant AND status <> 'ARCHIVED';
  SELECT ((SELECT count(*) FROM app.memberships
            WHERE tenant_id = v_tenant AND status IN ('ACTIVE', 'INVITED'))
        + (SELECT count(*) FROM app.staff_invitations
            WHERE tenant_id = v_tenant AND status = 'PENDING' AND expires_at > clock_timestamp()))::int
    INTO v_staff;
  IF v_stations > v_max_stations THEN
    RAISE EXCEPTION 'too many stations for this plan' USING ERRCODE = 'P0001',
      DETAIL = format('stations=%s;limit=%s', v_stations, v_max_stations);
  END IF;
  IF v_staff > v_max_staff THEN
    RAISE EXCEPTION 'too many staff for this plan' USING ERRCODE = 'P0001',
      DETAIL = format('staff=%s;limit=%s', v_staff, v_max_staff);
  END IF;

  UPDATE app.tenants SET plan_key = p_new_plan, updated_at = now() WHERE id = v_tenant;
  INSERT INTO platform.organisation_admin_log (tenant_id, action, detail, done_by)
    VALUES (v_tenant, 'PLAN_CHANGED_BY_OWNER', v_old || ' -> ' || p_new_plan, 'owner membership ' || v_membership);
  RETURN jsonb_build_object('changed', true, 'from', v_old, 'to', p_new_plan);
END
$$;
ALTER FUNCTION app.change_own_organisation_plan(text) OWNER TO migration_owner;
REVOKE ALL ON FUNCTION app.change_own_organisation_plan(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.change_own_organisation_plan(text) TO app_runtime;
