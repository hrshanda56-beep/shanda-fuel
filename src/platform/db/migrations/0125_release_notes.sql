-- Release notes (DEC-059): the note a fuel trader gives a depot to release product onto a named
-- truck, with the release-order (S-ORD) numbers, the truck and driver, and an optional stamp and
-- signature. Standalone, like quotations and invoices (DEC-045): nothing here posts to stock, cash,
-- the customer ledger, profit or any report. Additive only. Local development databases until
-- approved.
--
-- Drafts are edited by writing a new revision (lines are append-only), exactly like sales
-- documents. An issued note keeps its number, its figures, its truck and driver, its letterhead
-- and the stamp and signature it was issued with; it can only be voided.
--
-- The stamp and the stored signatures are sensitive. Only the owner may load or change them
-- (release_note.authority.manage), and applying one to a note needs release_note.sign plus a fresh
-- identity check. Each is stored as a small JPEG in base64, like the company logo.

CREATE TABLE "app"."release_note_settings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "legal_entity_id" uuid NOT NULL,
  "number_prefix" text NOT NULL DEFAULT 'RN',
  "stamp_jpeg_base64" text,
  "stamp_authorised_by" uuid,
  "stamp_authorised_at" timestamp with time zone,
  "version" integer NOT NULL DEFAULT 0,
  "updated_by" uuid NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "release_note_settings_tenant_id_id_uidx" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "release_note_settings_entity_uidx" UNIQUE ("tenant_id", "legal_entity_id"),
  CONSTRAINT "release_note_settings_prefix_ck" CHECK ("number_prefix" ~ '^[A-Za-z0-9-]{1,10}$'),
  CONSTRAINT "release_note_settings_stamp_ck" CHECK (
    "stamp_jpeg_base64" IS NULL OR (
      char_length("stamp_jpeg_base64") <= 300000 AND "stamp_jpeg_base64" ~ '^/9j/[A-Za-z0-9+/]+=*$'
    )
  ),
  -- A stamp on file always says which owner loaded it and when; no stamp, no authorisation.
  CONSTRAINT "release_note_settings_stamp_authority_ck" CHECK (
    ("stamp_jpeg_base64" IS NULL AND "stamp_authorised_by" IS NULL AND "stamp_authorised_at" IS NULL)
    OR ("stamp_jpeg_base64" IS NOT NULL AND "stamp_authorised_by" IS NOT NULL AND "stamp_authorised_at" IS NOT NULL)
  )
);
--> statement-breakpoint
ALTER TABLE "app"."release_note_settings" ADD CONSTRAINT "release_note_settings_entity_fk"
  FOREIGN KEY ("tenant_id", "legal_entity_id")
  REFERENCES "app"."legal_entities"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_note_settings" ADD CONSTRAINT "release_note_settings_updated_by_fk"
  FOREIGN KEY ("tenant_id", "updated_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_note_settings" ADD CONSTRAINT "release_note_settings_stamp_by_fk"
  FOREIGN KEY ("tenant_id", "stamp_authorised_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "app"."release_note_signatories" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "legal_entity_id" uuid NOT NULL,
  "full_name" text NOT NULL,
  "job_title" text,
  "signature_jpeg_base64" text,
  "signature_authorised_by" uuid,
  "signature_authorised_at" timestamp with time zone,
  "status" text NOT NULL DEFAULT 'ACTIVE',
  "version" integer NOT NULL DEFAULT 0,
  "created_by" uuid NOT NULL,
  "updated_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "release_note_signatories_tenant_id_id_uidx" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "release_note_signatories_status_ck" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
  CONSTRAINT "release_note_signatories_text_ck" CHECK (
    btrim("full_name") <> '' AND char_length("full_name") <= 120 AND coalesce(char_length("job_title"), 0) <= 120
  ),
  CONSTRAINT "release_note_signatories_signature_ck" CHECK (
    "signature_jpeg_base64" IS NULL OR (
      char_length("signature_jpeg_base64") <= 300000 AND "signature_jpeg_base64" ~ '^/9j/[A-Za-z0-9+/]+=*$'
    )
  ),
  CONSTRAINT "release_note_signatories_signature_authority_ck" CHECK (
    ("signature_jpeg_base64" IS NULL AND "signature_authorised_by" IS NULL AND "signature_authorised_at" IS NULL)
    OR ("signature_jpeg_base64" IS NOT NULL AND "signature_authorised_by" IS NOT NULL AND "signature_authorised_at" IS NOT NULL)
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX "release_note_signatories_name_uidx"
  ON "app"."release_note_signatories" ("tenant_id", "legal_entity_id", lower(btrim("full_name")));
--> statement-breakpoint
ALTER TABLE "app"."release_note_signatories" ADD CONSTRAINT "release_note_signatories_entity_fk"
  FOREIGN KEY ("tenant_id", "legal_entity_id")
  REFERENCES "app"."legal_entities"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_note_signatories" ADD CONSTRAINT "release_note_signatories_created_by_fk"
  FOREIGN KEY ("tenant_id", "created_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_note_signatories" ADD CONSTRAINT "release_note_signatories_updated_by_fk"
  FOREIGN KEY ("tenant_id", "updated_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_note_signatories" ADD CONSTRAINT "release_note_signatories_authorised_by_fk"
  FOREIGN KEY ("tenant_id", "signature_authorised_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "app"."release_note_trucks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "legal_entity_id" uuid NOT NULL,
  "truck_reg" text NOT NULL,
  "trailer_reg" text,
  "transporter_name" text,
  "status" text NOT NULL DEFAULT 'ACTIVE',
  "version" integer NOT NULL DEFAULT 0,
  "created_by" uuid NOT NULL,
  "updated_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "release_note_trucks_tenant_id_id_uidx" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "release_note_trucks_status_ck" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
  CONSTRAINT "release_note_trucks_text_ck" CHECK (
    btrim("truck_reg") <> '' AND char_length("truck_reg") <= 30
    AND coalesce(char_length("trailer_reg"), 0) <= 30 AND coalesce(char_length("transporter_name"), 0) <= 120
  )
);
--> statement-breakpoint
-- One saved truck per registration, whatever the spacing or capitals ("ABC 1234" is "abc1234").
CREATE UNIQUE INDEX "release_note_trucks_reg_uidx"
  ON "app"."release_note_trucks" ("tenant_id", "legal_entity_id", upper(replace("truck_reg", ' ', '')));
--> statement-breakpoint
ALTER TABLE "app"."release_note_trucks" ADD CONSTRAINT "release_note_trucks_entity_fk"
  FOREIGN KEY ("tenant_id", "legal_entity_id")
  REFERENCES "app"."legal_entities"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_note_trucks" ADD CONSTRAINT "release_note_trucks_created_by_fk"
  FOREIGN KEY ("tenant_id", "created_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_note_trucks" ADD CONSTRAINT "release_note_trucks_updated_by_fk"
  FOREIGN KEY ("tenant_id", "updated_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "app"."release_note_drivers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "legal_entity_id" uuid NOT NULL,
  "full_name" text NOT NULL,
  "id_number" text,
  "phone" text,
  "status" text NOT NULL DEFAULT 'ACTIVE',
  "version" integer NOT NULL DEFAULT 0,
  "created_by" uuid NOT NULL,
  "updated_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "release_note_drivers_tenant_id_id_uidx" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "release_note_drivers_status_ck" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
  CONSTRAINT "release_note_drivers_text_ck" CHECK (
    btrim("full_name") <> '' AND char_length("full_name") <= 120
    AND coalesce(char_length("id_number"), 0) <= 40 AND coalesce(char_length("phone"), 0) <= 40
  )
);
--> statement-breakpoint
-- One saved driver per name and ID number; two people with the same name need different ID numbers.
CREATE UNIQUE INDEX "release_note_drivers_person_uidx"
  ON "app"."release_note_drivers" ("tenant_id", "legal_entity_id", lower(btrim("full_name")), upper(replace(coalesce("id_number", ''), ' ', '')));
--> statement-breakpoint
ALTER TABLE "app"."release_note_drivers" ADD CONSTRAINT "release_note_drivers_entity_fk"
  FOREIGN KEY ("tenant_id", "legal_entity_id")
  REFERENCES "app"."legal_entities"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_note_drivers" ADD CONSTRAINT "release_note_drivers_created_by_fk"
  FOREIGN KEY ("tenant_id", "created_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_note_drivers" ADD CONSTRAINT "release_note_drivers_updated_by_fk"
  FOREIGN KEY ("tenant_id", "updated_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "app"."release_note_counters" (
  "tenant_id" uuid NOT NULL,
  "legal_entity_id" uuid NOT NULL,
  "doc_year" integer NOT NULL,
  "last_number" integer NOT NULL DEFAULT 0,
  CONSTRAINT "release_note_counters_pk" PRIMARY KEY ("tenant_id", "legal_entity_id", "doc_year"),
  CONSTRAINT "release_note_counters_year_ck" CHECK ("doc_year" BETWEEN 2000 AND 2200),
  CONSTRAINT "release_note_counters_last_ck" CHECK ("last_number" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app"."release_note_counters" ADD CONSTRAINT "release_note_counters_entity_fk"
  FOREIGN KEY ("tenant_id", "legal_entity_id")
  REFERENCES "app"."legal_entities"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "app"."release_notes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "legal_entity_id" uuid NOT NULL,
  "status" text NOT NULL DEFAULT 'DRAFT',
  "revision" integer NOT NULL DEFAULT 1,
  "doc_year" integer,
  "doc_seq" integer,
  "doc_number" text,
  "release_order_ref" text,
  "customer_id" uuid,
  "buyer_name" text NOT NULL,
  "buyer_address" text,
  "depot_name" text NOT NULL,
  "depot_attention" text,
  "issue_date" date NOT NULL,
  "valid_until" date,
  "truck_id" uuid,
  "truck_reg" text NOT NULL,
  "trailer_reg" text,
  "transporter_name" text,
  "driver_id" uuid,
  "driver_name" text NOT NULL,
  "driver_id_number" text,
  "driver_phone" text,
  "total_quantity" numeric(18, 3) NOT NULL DEFAULT 0,
  "notes" text,
  "sign_mode" text NOT NULL DEFAULT 'HAND',
  "signatory_id" uuid,
  "apply_stamp" boolean NOT NULL DEFAULT false,
  "letterhead" jsonb,
  -- What was actually put on the note when it was issued: the signer's name, title and signature
  -- picture, the stamp picture, who allowed each, and who issued. Copied, so a later change to the
  -- stored stamp or signature never alters a note that was already issued.
  "authority" jsonb,
  "issued_at" timestamp with time zone,
  "issued_by" uuid,
  "voided_at" timestamp with time zone,
  "voided_by" uuid,
  "void_reason" text,
  "version" integer NOT NULL DEFAULT 0,
  "created_by" uuid NOT NULL,
  "updated_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "release_notes_tenant_id_id_uidx" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "release_notes_status_ck" CHECK ("status" IN ('DRAFT', 'ISSUED', 'VOIDED')),
  CONSTRAINT "release_notes_sign_mode_ck" CHECK ("sign_mode" IN ('HAND', 'STORED')),
  CONSTRAINT "release_notes_signatory_ck" CHECK (("sign_mode" = 'STORED') = ("signatory_id" IS NOT NULL)),
  CONSTRAINT "release_notes_numbered_ck" CHECK (
    "status" = 'DRAFT' OR (
      "doc_number" IS NOT NULL AND "doc_seq" IS NOT NULL AND "doc_year" IS NOT NULL AND "issued_at" IS NOT NULL
      AND "issued_by" IS NOT NULL AND "letterhead" IS NOT NULL AND "authority" IS NOT NULL
    )
  ),
  CONSTRAINT "release_notes_void_ck" CHECK (
    ("status" = 'VOIDED') = ("voided_at" IS NOT NULL AND "voided_by" IS NOT NULL AND btrim(coalesce("void_reason", '')) <> '')
  ),
  CONSTRAINT "release_notes_quantity_ck" CHECK ("total_quantity" >= 0),
  CONSTRAINT "release_notes_dates_ck" CHECK ("valid_until" IS NULL OR "valid_until" >= "issue_date"),
  CONSTRAINT "release_notes_text_ck" CHECK (
    btrim("buyer_name") <> '' AND char_length("buyer_name") <= 200
    AND coalesce(char_length("buyer_address"), 0) <= 500
    AND btrim("depot_name") <> '' AND char_length("depot_name") <= 200
    AND coalesce(char_length("depot_attention"), 0) <= 200
    AND coalesce(char_length("release_order_ref"), 0) <= 60
    AND btrim("truck_reg") <> '' AND char_length("truck_reg") <= 30
    AND coalesce(char_length("trailer_reg"), 0) <= 30 AND coalesce(char_length("transporter_name"), 0) <= 120
    AND btrim("driver_name") <> '' AND char_length("driver_name") <= 120
    AND coalesce(char_length("driver_id_number"), 0) <= 40 AND coalesce(char_length("driver_phone"), 0) <= 40
    AND coalesce(char_length("notes"), 0) <= 2000 AND coalesce(char_length("void_reason"), 0) <= 500
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX "release_notes_number_uidx"
  ON "app"."release_notes" ("tenant_id", "legal_entity_id", "doc_number")
  WHERE "doc_number" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "release_notes_list_idx"
  ON "app"."release_notes" ("tenant_id", "legal_entity_id", "created_at" DESC);
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_entity_fk"
  FOREIGN KEY ("tenant_id", "legal_entity_id")
  REFERENCES "app"."legal_entities"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_customer_fk"
  FOREIGN KEY ("tenant_id", "customer_id")
  REFERENCES "app"."customers"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_truck_fk"
  FOREIGN KEY ("tenant_id", "truck_id")
  REFERENCES "app"."release_note_trucks"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_driver_fk"
  FOREIGN KEY ("tenant_id", "driver_id")
  REFERENCES "app"."release_note_drivers"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_signatory_fk"
  FOREIGN KEY ("tenant_id", "signatory_id")
  REFERENCES "app"."release_note_signatories"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_created_by_fk"
  FOREIGN KEY ("tenant_id", "created_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_updated_by_fk"
  FOREIGN KEY ("tenant_id", "updated_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_issued_by_fk"
  FOREIGN KEY ("tenant_id", "issued_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "app"."release_note_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "document_id" uuid NOT NULL,
  "revision" integer NOT NULL,
  "line_no" integer NOT NULL,
  "product_id" uuid,
  "description" text NOT NULL,
  "s_ord_number" text NOT NULL,
  "quantity" numeric(18, 3) NOT NULL,
  "unit_label" text NOT NULL DEFAULT 'Litres',
  CONSTRAINT "release_note_lines_tenant_id_id_uidx" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "release_note_lines_position_uidx" UNIQUE ("tenant_id", "document_id", "revision", "line_no"),
  CONSTRAINT "release_note_lines_text_ck" CHECK (
    btrim("description") <> '' AND char_length("description") <= 300
    AND btrim("s_ord_number") <> '' AND char_length("s_ord_number") <= 40
    AND btrim("unit_label") <> '' AND char_length("unit_label") <= 20
  ),
  CONSTRAINT "release_note_lines_quantity_ck" CHECK ("quantity" > 0),
  CONSTRAINT "release_note_lines_number_ck" CHECK ("revision" >= 1 AND "line_no" >= 1)
);
--> statement-breakpoint
ALTER TABLE "app"."release_note_lines" ADD CONSTRAINT "release_note_lines_document_fk"
  FOREIGN KEY ("tenant_id", "document_id")
  REFERENCES "app"."release_notes"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_note_lines" ADD CONSTRAINT "release_note_lines_product_fk"
  FOREIGN KEY ("tenant_id", "product_id")
  REFERENCES "app"."products"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.release_notes_state_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.status = 'DRAFT' THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'VOIDED' THEN
    RAISE EXCEPTION 'a voided release note cannot change';
  END IF;
  -- Issued: everything printed on it is fixed, including the stamp and signature it carries.
  -- Only the status moves (voided) together with its own provenance.
  IF NEW.legal_entity_id IS DISTINCT FROM OLD.legal_entity_id
    OR NEW.doc_number IS DISTINCT FROM OLD.doc_number OR NEW.doc_seq IS DISTINCT FROM OLD.doc_seq
    OR NEW.doc_year IS DISTINCT FROM OLD.doc_year OR NEW.revision IS DISTINCT FROM OLD.revision
    OR NEW.release_order_ref IS DISTINCT FROM OLD.release_order_ref
    OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.buyer_name IS DISTINCT FROM OLD.buyer_name
    OR NEW.buyer_address IS DISTINCT FROM OLD.buyer_address
    OR NEW.depot_name IS DISTINCT FROM OLD.depot_name OR NEW.depot_attention IS DISTINCT FROM OLD.depot_attention
    OR NEW.issue_date IS DISTINCT FROM OLD.issue_date OR NEW.valid_until IS DISTINCT FROM OLD.valid_until
    OR NEW.truck_id IS DISTINCT FROM OLD.truck_id OR NEW.truck_reg IS DISTINCT FROM OLD.truck_reg
    OR NEW.trailer_reg IS DISTINCT FROM OLD.trailer_reg OR NEW.transporter_name IS DISTINCT FROM OLD.transporter_name
    OR NEW.driver_id IS DISTINCT FROM OLD.driver_id OR NEW.driver_name IS DISTINCT FROM OLD.driver_name
    OR NEW.driver_id_number IS DISTINCT FROM OLD.driver_id_number OR NEW.driver_phone IS DISTINCT FROM OLD.driver_phone
    OR NEW.total_quantity IS DISTINCT FROM OLD.total_quantity OR NEW.notes IS DISTINCT FROM OLD.notes
    OR NEW.sign_mode IS DISTINCT FROM OLD.sign_mode OR NEW.signatory_id IS DISTINCT FROM OLD.signatory_id
    OR NEW.apply_stamp IS DISTINCT FROM OLD.apply_stamp
    OR NEW.letterhead IS DISTINCT FROM OLD.letterhead OR NEW.authority IS DISTINCT FROM OLD.authority
    OR NEW.issued_at IS DISTINCT FROM OLD.issued_at OR NEW.issued_by IS DISTINCT FROM OLD.issued_by THEN
    RAISE EXCEPTION 'an issued release note cannot be edited; void it and issue a new one';
  END IF;
  IF NEW.status = 'DRAFT' THEN
    RAISE EXCEPTION 'an issued release note cannot go back to draft';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER release_notes_state_guard
BEFORE UPDATE ON app.release_notes
FOR EACH ROW EXECUTE FUNCTION app.release_notes_state_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.release_note_lines_append_only()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'release note lines are immutable; save a new revision instead';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER release_note_lines_append_only
BEFORE UPDATE OR DELETE ON app.release_note_lines
FOR EACH ROW EXECUTE FUNCTION app.release_note_lines_append_only();
--> statement-breakpoint
ALTER TABLE app.release_note_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.release_note_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY release_note_settings_tenant_context ON app.release_note_settings
  USING (tenant_id = app.current_tenant_id() AND app.has_active_membership())
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_active_membership());
ALTER TABLE app.release_note_signatories ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.release_note_signatories FORCE ROW LEVEL SECURITY;
CREATE POLICY release_note_signatories_tenant_context ON app.release_note_signatories
  USING (tenant_id = app.current_tenant_id() AND app.has_active_membership())
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_active_membership());
ALTER TABLE app.release_note_trucks ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.release_note_trucks FORCE ROW LEVEL SECURITY;
CREATE POLICY release_note_trucks_tenant_context ON app.release_note_trucks
  USING (tenant_id = app.current_tenant_id() AND app.has_active_membership())
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_active_membership());
ALTER TABLE app.release_note_drivers ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.release_note_drivers FORCE ROW LEVEL SECURITY;
CREATE POLICY release_note_drivers_tenant_context ON app.release_note_drivers
  USING (tenant_id = app.current_tenant_id() AND app.has_active_membership())
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_active_membership());
ALTER TABLE app.release_note_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.release_note_counters FORCE ROW LEVEL SECURITY;
CREATE POLICY release_note_counters_tenant_context ON app.release_note_counters
  USING (tenant_id = app.current_tenant_id() AND app.has_active_membership())
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_active_membership());
ALTER TABLE app.release_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.release_notes FORCE ROW LEVEL SECURITY;
CREATE POLICY release_notes_tenant_context ON app.release_notes
  USING (tenant_id = app.current_tenant_id() AND app.has_active_membership())
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_active_membership());
ALTER TABLE app.release_note_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.release_note_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY release_note_lines_tenant_context ON app.release_note_lines
  USING (tenant_id = app.current_tenant_id() AND app.has_active_membership())
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_active_membership());
--> statement-breakpoint
INSERT INTO platform.permission_definitions (code, description)
VALUES
  ('release_note.view', 'See release notes, saved trucks and drivers'),
  ('release_note.create', 'Prepare release note drafts and save trucks and drivers'),
  ('release_note.issue', 'Issue a release note and give it a number'),
  ('release_note.void', 'Void an issued release note'),
  ('release_note.truck.manage', 'Edit or stop using saved trucks and drivers'),
  ('release_note.sign', 'Put the stored stamp and a stored signature on a release note'),
  ('release_note.authority.manage', 'Load or change the company stamp and the stored signatures (owner only)')
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO platform.role_permissions (role_code, permission_code)
VALUES
  ('OWNER', 'release_note.view'), ('OWNER', 'release_note.create'), ('OWNER', 'release_note.issue'),
  ('OWNER', 'release_note.void'), ('OWNER', 'release_note.truck.manage'), ('OWNER', 'release_note.sign'),
  ('OWNER', 'release_note.authority.manage'),
  ('ADMINISTRATOR', 'release_note.view'), ('ADMINISTRATOR', 'release_note.create'),
  ('ADMINISTRATOR', 'release_note.issue'), ('ADMINISTRATOR', 'release_note.void'),
  ('ADMINISTRATOR', 'release_note.truck.manage'), ('ADMINISTRATOR', 'release_note.sign'),
  ('FINANCE', 'release_note.view'), ('FINANCE', 'release_note.create'), ('FINANCE', 'release_note.issue'),
  ('FINANCE', 'release_note.truck.manage'),
  ('AUDITOR', 'release_note.view')
ON CONFLICT (role_code, permission_code) DO NOTHING;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'migration_owner') THEN
    ALTER TABLE app.release_note_settings OWNER TO migration_owner;
    ALTER TABLE app.release_note_signatories OWNER TO migration_owner;
    ALTER TABLE app.release_note_trucks OWNER TO migration_owner;
    ALTER TABLE app.release_note_drivers OWNER TO migration_owner;
    ALTER TABLE app.release_note_counters OWNER TO migration_owner;
    ALTER TABLE app.release_notes OWNER TO migration_owner;
    ALTER TABLE app.release_note_lines OWNER TO migration_owner;
    ALTER FUNCTION app.release_notes_state_guard() OWNER TO migration_owner;
    ALTER FUNCTION app.release_note_lines_append_only() OWNER TO migration_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT SELECT, INSERT, UPDATE ON app.release_note_settings TO app_runtime;
    REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON app.release_note_settings FROM app_runtime;
    GRANT SELECT, INSERT, UPDATE ON app.release_note_signatories TO app_runtime;
    REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON app.release_note_signatories FROM app_runtime;
    GRANT SELECT, INSERT, UPDATE ON app.release_note_trucks TO app_runtime;
    REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON app.release_note_trucks FROM app_runtime;
    GRANT SELECT, INSERT, UPDATE ON app.release_note_drivers TO app_runtime;
    REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON app.release_note_drivers FROM app_runtime;
    GRANT SELECT, INSERT, UPDATE ON app.release_note_counters TO app_runtime;
    REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON app.release_note_counters FROM app_runtime;
    GRANT SELECT, INSERT, UPDATE ON app.release_notes TO app_runtime;
    REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON app.release_notes FROM app_runtime;
    GRANT SELECT, INSERT ON app.release_note_lines TO app_runtime;
    REVOKE UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON app.release_note_lines FROM app_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'diagnostics_readonly') THEN
    -- Diagnostics never see the stamp or signature pictures: read the other columns only.
    GRANT SELECT ON app.release_note_counters, app.release_note_lines TO diagnostics_readonly;
    GRANT SELECT (id, tenant_id, legal_entity_id, number_prefix, version, updated_at)
      ON app.release_note_settings TO diagnostics_readonly;
    GRANT SELECT (id, tenant_id, legal_entity_id, status, version, created_at, updated_at)
      ON app.release_note_signatories TO diagnostics_readonly;
    GRANT SELECT ON app.release_note_trucks, app.release_note_drivers TO diagnostics_readonly;
    GRANT SELECT (id, tenant_id, legal_entity_id, status, revision, doc_year, doc_seq, doc_number, issue_date,
      total_quantity, version, issued_at, voided_at, created_at, updated_at)
      ON app.release_notes TO diagnostics_readonly;
  END IF;
END
$$;
