-- DEC-064 follow-up: a suspended organisation must not gain new working access.
-- Suspension moves today's ACTIVE memberships to SUSPENDED, but a staff invitation or activation
-- code accepted afterwards would create an ACTIVE membership inside the suspended organisation.
-- This refuses any membership becoming ACTIVE while its organisation is SUSPENDED. Restore now
-- reopens the organisation first, then brings back exactly the people it suspended.

CREATE FUNCTION app.guard_membership_activation_while_suspended() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
BEGIN
  IF NEW.status = 'ACTIVE'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'ACTIVE')
     AND EXISTS (SELECT 1 FROM app.tenants t WHERE t.id = NEW.tenant_id AND t.status = 'SUSPENDED')
  THEN
    RAISE EXCEPTION 'this organisation is suspended' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
ALTER FUNCTION app.guard_membership_activation_while_suspended() OWNER TO migration_owner;
REVOKE ALL ON FUNCTION app.guard_membership_activation_while_suspended() FROM PUBLIC;
--> statement-breakpoint

CREATE TRIGGER memberships_guard_suspended_activation
  BEFORE INSERT OR UPDATE OF status ON app.memberships
  FOR EACH ROW EXECUTE FUNCTION app.guard_membership_activation_while_suspended();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION platform.restore_organisation(p_tenant_id uuid, p_done_by text)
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
  UPDATE app.tenants SET status = 'ACTIVE', updated_at = now() WHERE id = p_tenant_id;
  WITH back AS (
    UPDATE app.memberships m SET status = 'ACTIVE'
     WHERE m.tenant_id = p_tenant_id AND m.status = 'SUSPENDED'
       AND EXISTS (SELECT 1 FROM platform.organisation_suspended_memberships s
                    WHERE s.tenant_id = p_tenant_id AND s.membership_id = m.id)
    RETURNING m.id
  )
  SELECT count(*) INTO v_count FROM back;
  DELETE FROM platform.organisation_suspended_memberships WHERE tenant_id = p_tenant_id;
  INSERT INTO platform.organisation_admin_log (tenant_id, action, detail, done_by)
    VALUES (p_tenant_id, 'RESTORED', NULL, btrim(p_done_by));
  RETURN v_count;
END
$$;
