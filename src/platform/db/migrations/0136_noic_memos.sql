-- NOIC memos: the letter a company sends NOIC asking for fuel to be drawn against a supplier's
-- release reference. It sits beside release notes and, like them, posts nothing to stock, cash,
-- accounts or profit. It uses the release_note permissions. Quantities are in cubic metres.
-- Additive only. Local development databases until approved.
--
-- A saved memo is a record of what was sent: it cannot be edited, only cancelled.

CREATE TABLE "app"."noic_memo_counters" (
  "tenant_id" uuid NOT NULL,
  "legal_entity_id" uuid NOT NULL,
  "doc_year" integer NOT NULL,
  "last_number" integer NOT NULL DEFAULT 0,
  CONSTRAINT "noic_memo_counters_pk" PRIMARY KEY ("tenant_id", "legal_entity_id", "doc_year"),
  CONSTRAINT "noic_memo_counters_last_ck" CHECK ("last_number" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."noic_memo_counters" ADD CONSTRAINT "noic_memo_counters_entity_fk"
  FOREIGN KEY ("tenant_id", "legal_entity_id")
  REFERENCES "app"."legal_entities"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "app"."noic_memos" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "legal_entity_id" uuid NOT NULL,
  "status" text NOT NULL DEFAULT 'SAVED',
  "doc_number" text NOT NULL,
  "memo_date" date NOT NULL,
  "attention" text NOT NULL,
  "letterhead" jsonb NOT NULL,
  "cancelled_at" timestamp with time zone,
  "cancelled_by" uuid,
  "cancel_reason" text,
  "version" integer NOT NULL DEFAULT 0,
  "created_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "noic_memos_tenant_id_id_uidx" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "noic_memos_number_uidx" UNIQUE ("tenant_id", "legal_entity_id", "doc_number"),
  CONSTRAINT "noic_memos_status_ck" CHECK ("status" IN ('SAVED', 'CANCELLED')),
  CONSTRAINT "noic_memos_cancel_ck" CHECK (
    ("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL AND "cancelled_by" IS NOT NULL AND btrim(coalesce("cancel_reason", '')) <> '')
  ),
  CONSTRAINT "noic_memos_text_ck" CHECK (
    btrim("attention") <> '' AND char_length("attention") <= 200
    AND coalesce(char_length("cancel_reason"), 0) <= 500
  )
);
--> statement-breakpoint
CREATE INDEX "noic_memos_list_idx"
  ON "app"."noic_memos" ("tenant_id", "legal_entity_id", "created_at" DESC);
--> statement-breakpoint
ALTER TABLE "app"."noic_memos" ADD CONSTRAINT "noic_memos_entity_fk"
  FOREIGN KEY ("tenant_id", "legal_entity_id")
  REFERENCES "app"."legal_entities"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."noic_memos" ADD CONSTRAINT "noic_memos_created_by_fk"
  FOREIGN KEY ("tenant_id", "created_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."noic_memos" ADD CONSTRAINT "noic_memos_cancelled_by_fk"
  FOREIGN KEY ("tenant_id", "cancelled_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "app"."noic_memo_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "memo_id" uuid NOT NULL,
  "line_no" integer NOT NULL,
  "line_date" date NOT NULL,
  "supplier_id" uuid,
  "supplier_name" text NOT NULL,
  "release_ref" text NOT NULL,
  "product_id" uuid,
  "fuel_type" text NOT NULL,
  "current_balance_m3" numeric(18, 3) NOT NULL,
  "quantity_m3" numeric(18, 3) NOT NULL,
  "location" text NOT NULL,
  CONSTRAINT "noic_memo_lines_position_uidx" UNIQUE ("tenant_id", "memo_id", "line_no"),
  CONSTRAINT "noic_memo_lines_text_ck" CHECK (
    btrim("supplier_name") <> '' AND char_length("supplier_name") <= 200
    AND btrim("release_ref") <> '' AND char_length("release_ref") <= 60
    AND btrim("fuel_type") <> '' AND char_length("fuel_type") <= 100
    AND btrim("location") <> '' AND char_length("location") <= 100
  ),
  CONSTRAINT "noic_memo_lines_quantity_ck" CHECK ("quantity_m3" > 0 AND "current_balance_m3" >= 0),
  CONSTRAINT "noic_memo_lines_number_ck" CHECK ("line_no" >= 1)
);
--> statement-breakpoint
ALTER TABLE "app"."noic_memo_lines" ADD CONSTRAINT "noic_memo_lines_memo_fk"
  FOREIGN KEY ("tenant_id", "memo_id")
  REFERENCES "app"."noic_memos"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."noic_memo_lines" ADD CONSTRAINT "noic_memo_lines_supplier_fk"
  FOREIGN KEY ("tenant_id", "supplier_id")
  REFERENCES "app"."suppliers"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."noic_memo_lines" ADD CONSTRAINT "noic_memo_lines_product_fk"
  FOREIGN KEY ("tenant_id", "product_id")
  REFERENCES "app"."products"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.noic_memos_state_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'a cancelled NOIC memo cannot change';
  END IF;
  -- Everything printed on the letter is fixed; only cancelling is possible.
  IF NEW.status <> 'CANCELLED'
    OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
    OR NEW.legal_entity_id IS DISTINCT FROM OLD.legal_entity_id
    OR NEW.doc_number IS DISTINCT FROM OLD.doc_number OR NEW.memo_date IS DISTINCT FROM OLD.memo_date
    OR NEW.attention IS DISTINCT FROM OLD.attention OR NEW.letterhead IS DISTINCT FROM OLD.letterhead
    OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a saved NOIC memo cannot be edited; cancel it and make a new one';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER noic_memos_state_guard
BEFORE UPDATE ON app.noic_memos
FOR EACH ROW EXECUTE FUNCTION app.noic_memos_state_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.noic_memo_lines_append_only()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'NOIC memo lines are immutable';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER noic_memo_lines_append_only
BEFORE UPDATE OR DELETE ON app.noic_memo_lines
FOR EACH ROW EXECUTE FUNCTION app.noic_memo_lines_append_only();
--> statement-breakpoint
ALTER TABLE app.noic_memo_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.noic_memo_counters FORCE ROW LEVEL SECURITY;
CREATE POLICY noic_memo_counters_tenant_context ON app.noic_memo_counters
  USING (tenant_id = app.current_tenant_id() AND app.has_active_membership())
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_active_membership());
ALTER TABLE app.noic_memos ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.noic_memos FORCE ROW LEVEL SECURITY;
CREATE POLICY noic_memos_tenant_context ON app.noic_memos
  USING (tenant_id = app.current_tenant_id() AND app.has_active_membership())
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_active_membership());
ALTER TABLE app.noic_memo_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.noic_memo_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY noic_memo_lines_tenant_context ON app.noic_memo_lines
  USING (tenant_id = app.current_tenant_id() AND app.has_active_membership())
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_active_membership());
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'migration_owner') THEN
    ALTER TABLE app.noic_memo_counters OWNER TO migration_owner;
    ALTER TABLE app.noic_memos OWNER TO migration_owner;
    ALTER TABLE app.noic_memo_lines OWNER TO migration_owner;
    ALTER FUNCTION app.noic_memos_state_guard() OWNER TO migration_owner;
    ALTER FUNCTION app.noic_memo_lines_append_only() OWNER TO migration_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT SELECT, INSERT, UPDATE ON app.noic_memo_counters, app.noic_memos TO app_runtime;
    REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON app.noic_memo_counters, app.noic_memos FROM app_runtime;
    GRANT SELECT, INSERT ON app.noic_memo_lines TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON app.noic_memo_lines FROM app_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'diagnostics_readonly') THEN
    GRANT SELECT ON app.noic_memo_counters, app.noic_memo_lines TO diagnostics_readonly;
    GRANT SELECT (id, tenant_id, legal_entity_id, status, doc_number, memo_date, version, cancelled_at, created_at)
      ON app.noic_memos TO diagnostics_readonly;
  END IF;
END
$$;
