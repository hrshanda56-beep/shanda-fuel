-- S-ORD numbers: NOIC's reply to a memo line. Each holds the litres NOIC released at a depot.
-- Release notes draw it down by carrying its number; the balance is worked out, never stored.
-- Like memos and release notes, nothing here posts to stock, cash, accounts or profit.
-- Additive only. Local development databases until approved.
--
-- A recorded S-ORD cannot be edited, only cancelled.

ALTER TABLE "app"."noic_memo_lines"
  ADD CONSTRAINT "noic_memo_lines_tenant_id_id_uidx" UNIQUE ("tenant_id", "id");
--> statement-breakpoint
CREATE TABLE "app"."noic_sords" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "legal_entity_id" uuid NOT NULL,
  "memo_line_id" uuid NOT NULL,
  "status" text NOT NULL DEFAULT 'RECORDED',
  "sord_number" text NOT NULL,
  "number_key" text GENERATED ALWAYS AS (upper(replace("sord_number", ' ', ''))) STORED,
  "sord_date" date NOT NULL,
  "depot_name" text NOT NULL,
  "product_id" uuid,
  "fuel_type" text NOT NULL,
  "litres" numeric(18, 3) NOT NULL,
  "external_doc_no" text,
  "cancelled_at" timestamp with time zone,
  "cancelled_by" uuid,
  "cancel_reason" text,
  "version" integer NOT NULL DEFAULT 0,
  "created_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "noic_sords_status_ck" CHECK ("status" IN ('RECORDED', 'CANCELLED')),
  CONSTRAINT "noic_sords_cancel_ck" CHECK (
    ("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL AND "cancelled_by" IS NOT NULL AND btrim(coalesce("cancel_reason", '')) <> '')
  ),
  CONSTRAINT "noic_sords_text_ck" CHECK (
    btrim("sord_number") <> '' AND char_length("sord_number") <= 40
    AND btrim("depot_name") <> '' AND char_length("depot_name") <= 200
    AND btrim("fuel_type") <> '' AND char_length("fuel_type") <= 100
    AND coalesce(char_length("external_doc_no"), 0) <= 40
    AND coalesce(char_length("cancel_reason"), 0) <= 500
  ),
  CONSTRAINT "noic_sords_litres_ck" CHECK ("litres" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "noic_sords_number_uidx"
  ON "app"."noic_sords" ("tenant_id", "legal_entity_id", "number_key") WHERE "status" = 'RECORDED';
--> statement-breakpoint
CREATE INDEX "noic_sords_list_idx"
  ON "app"."noic_sords" ("tenant_id", "legal_entity_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX "noic_sords_memo_line_idx" ON "app"."noic_sords" ("tenant_id", "memo_line_id");
--> statement-breakpoint
ALTER TABLE "app"."noic_sords" ADD CONSTRAINT "noic_sords_entity_fk"
  FOREIGN KEY ("tenant_id", "legal_entity_id")
  REFERENCES "app"."legal_entities"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."noic_sords" ADD CONSTRAINT "noic_sords_memo_line_fk"
  FOREIGN KEY ("tenant_id", "memo_line_id")
  REFERENCES "app"."noic_memo_lines"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."noic_sords" ADD CONSTRAINT "noic_sords_product_fk"
  FOREIGN KEY ("tenant_id", "product_id")
  REFERENCES "app"."products"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."noic_sords" ADD CONSTRAINT "noic_sords_created_by_fk"
  FOREIGN KEY ("tenant_id", "created_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."noic_sords" ADD CONSTRAINT "noic_sords_cancelled_by_fk"
  FOREIGN KEY ("tenant_id", "cancelled_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.noic_sords_state_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'a cancelled S-ORD cannot change';
  END IF;
  IF NEW.status <> 'CANCELLED'
    OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
    OR NEW.legal_entity_id IS DISTINCT FROM OLD.legal_entity_id
    OR NEW.memo_line_id IS DISTINCT FROM OLD.memo_line_id
    OR NEW.sord_number IS DISTINCT FROM OLD.sord_number OR NEW.sord_date IS DISTINCT FROM OLD.sord_date
    OR NEW.depot_name IS DISTINCT FROM OLD.depot_name OR NEW.product_id IS DISTINCT FROM OLD.product_id
    OR NEW.fuel_type IS DISTINCT FROM OLD.fuel_type OR NEW.litres IS DISTINCT FROM OLD.litres
    OR NEW.external_doc_no IS DISTINCT FROM OLD.external_doc_no
    OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a recorded S-ORD cannot be edited; cancel it and record it again';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER noic_sords_state_guard
BEFORE UPDATE ON app.noic_sords
FOR EACH ROW EXECUTE FUNCTION app.noic_sords_state_guard();
--> statement-breakpoint
ALTER TABLE app.noic_sords ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.noic_sords FORCE ROW LEVEL SECURITY;
CREATE POLICY noic_sords_tenant_context ON app.noic_sords
  USING (tenant_id = app.current_tenant_id() AND app.has_active_membership())
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_active_membership());
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'migration_owner') THEN
    ALTER TABLE app.noic_sords OWNER TO migration_owner;
    ALTER FUNCTION app.noic_sords_state_guard() OWNER TO migration_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT SELECT, INSERT, UPDATE ON app.noic_sords TO app_runtime;
    REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON app.noic_sords FROM app_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'diagnostics_readonly') THEN
    GRANT SELECT (id, tenant_id, legal_entity_id, memo_line_id, status, sord_date, litres, version, cancelled_at, created_at)
      ON app.noic_sords TO diagnostics_readonly;
  END IF;
END
$$;
