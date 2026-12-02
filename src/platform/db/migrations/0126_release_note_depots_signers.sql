-- Release notes, round 2 (DEC-062, amends DEC-059). Driven by the client's feedback on the printed note:
--   * "Release to" is now the depot (a saved list: Msasa, Feruka, or a typed one), with an
--     "Attention" line. The buyer block is gone, so buyer_name is no longer required.
--   * A per-note tick prints or hides the company letterhead, and a board-members band prints as
--     part of that letterhead (a per-company list, copied onto the note when it is issued).
--   * Each signer has a contact number and, optionally, the login they sign in with.
--   * A note can carry two signatures. Each stored signature is applied only after that signer
--     approves it from their own login (recorded on the draft); the owner needs no approval.
-- Additive: no existing note, number or issued figure changes. Issued notes keep every value they
-- were issued with; the new columns default so old notes read exactly as before (letterhead on,
-- no board band, one signer). Local development databases until approved.

CREATE TABLE "app"."release_note_depots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "legal_entity_id" uuid NOT NULL,
  "name" text NOT NULL,
  "status" text NOT NULL DEFAULT 'ACTIVE',
  "version" integer NOT NULL DEFAULT 0,
  "created_by" uuid NOT NULL,
  "updated_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "release_note_depots_tenant_id_id_uidx" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "release_note_depots_status_ck" CHECK ("status" IN ('ACTIVE', 'INACTIVE')),
  CONSTRAINT "release_note_depots_text_ck" CHECK (btrim("name") <> '' AND char_length("name") <= 200)
);
--> statement-breakpoint
-- One saved depot per name, whatever the capitals or spacing at the ends ("Msasa" is " msasa ").
CREATE UNIQUE INDEX "release_note_depots_name_uidx"
  ON "app"."release_note_depots" ("tenant_id", "legal_entity_id", lower(btrim("name")));
--> statement-breakpoint
ALTER TABLE "app"."release_note_depots" ADD CONSTRAINT "release_note_depots_entity_fk"
  FOREIGN KEY ("tenant_id", "legal_entity_id")
  REFERENCES "app"."legal_entities"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_note_depots" ADD CONSTRAINT "release_note_depots_created_by_fk"
  FOREIGN KEY ("tenant_id", "created_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_note_depots" ADD CONSTRAINT "release_note_depots_updated_by_fk"
  FOREIGN KEY ("tenant_id", "updated_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- Company-level settings: the default "Attention" line and the board list printed in the footer band.
ALTER TABLE "app"."release_note_settings"
  ADD COLUMN "default_attention" text,
  ADD COLUMN "board_members" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "app"."release_note_settings" ADD CONSTRAINT "release_note_settings_attention_ck"
  CHECK ("default_attention" IS NULL OR (btrim("default_attention") <> '' AND char_length("default_attention") <= 200));
--> statement-breakpoint
-- A list of at most nine people; the size cap also stops a huge list being tucked into one value.
ALTER TABLE "app"."release_note_settings" ADD CONSTRAINT "release_note_settings_board_ck"
  CHECK (
    jsonb_typeof("board_members") = 'array' AND jsonb_array_length("board_members") <= 9
    AND pg_column_size("board_members") <= 8000
  );
--> statement-breakpoint
-- A signer's contact number, and the login they use (one signer per login, per company).
ALTER TABLE "app"."release_note_signatories"
  ADD COLUMN "contact_number" text,
  ADD COLUMN "membership_id" uuid;
--> statement-breakpoint
ALTER TABLE "app"."release_note_signatories" ADD CONSTRAINT "release_note_signatories_contact_ck"
  CHECK (coalesce(char_length("contact_number"), 0) <= 40);
--> statement-breakpoint
ALTER TABLE "app"."release_note_signatories" ADD CONSTRAINT "release_note_signatories_membership_fk"
  FOREIGN KEY ("tenant_id", "membership_id")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "release_note_signatories_membership_uidx"
  ON "app"."release_note_signatories" ("tenant_id", "legal_entity_id", "membership_id")
  WHERE "membership_id" IS NOT NULL;
--> statement-breakpoint
-- The note itself.
ALTER TABLE "app"."release_notes"
  ADD COLUMN "depot_id" uuid,
  ADD COLUMN "show_letterhead" boolean NOT NULL DEFAULT true,
  ADD COLUMN "board_members" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN "signatory2_id" uuid,
  ADD COLUMN "sig1_approved_by" uuid,
  ADD COLUMN "sig1_approved_at" timestamp with time zone,
  ADD COLUMN "sig2_approved_by" uuid,
  ADD COLUMN "sig2_approved_at" timestamp with time zone;
--> statement-breakpoint
-- The buyer is no longer asked for. Old notes keep theirs; new ones leave it empty.
ALTER TABLE "app"."release_notes" ALTER COLUMN "buyer_name" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" DROP CONSTRAINT "release_notes_text_ck";
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_text_ck" CHECK (
  coalesce(char_length("buyer_name"), 0) <= 200
  AND coalesce(char_length("buyer_address"), 0) <= 500
  AND btrim("depot_name") <> '' AND char_length("depot_name") <= 200
  AND coalesce(char_length("depot_attention"), 0) <= 200
  AND coalesce(char_length("release_order_ref"), 0) <= 60
  AND btrim("truck_reg") <> '' AND char_length("truck_reg") <= 30
  AND coalesce(char_length("trailer_reg"), 0) <= 30 AND coalesce(char_length("transporter_name"), 0) <= 120
  AND btrim("driver_name") <> '' AND char_length("driver_name") <= 120
  AND coalesce(char_length("driver_id_number"), 0) <= 40 AND coalesce(char_length("driver_phone"), 0) <= 40
  AND coalesce(char_length("notes"), 0) <= 2000 AND coalesce(char_length("void_reason"), 0) <= 500
);
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_board_ck"
  CHECK (
    jsonb_typeof("board_members") = 'array' AND jsonb_array_length("board_members") <= 9
    AND pg_column_size("board_members") <= 8000
  );
--> statement-breakpoint
-- A second signer needs a first, a stored signature, and must be someone else.
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_signatory2_ck"
  CHECK (
    "signatory2_id" IS NULL
    OR ("sign_mode" = 'STORED' AND "signatory_id" IS NOT NULL AND "signatory2_id" <> "signatory_id")
  );
--> statement-breakpoint
-- An approval has a person and a time together, and only exists for a signer who is on the note.
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_approvals_ck"
  CHECK (
    (("sig1_approved_by" IS NULL) = ("sig1_approved_at" IS NULL))
    AND (("sig2_approved_by" IS NULL) = ("sig2_approved_at" IS NULL))
    AND ("sig1_approved_by" IS NULL OR "signatory_id" IS NOT NULL)
    AND ("sig2_approved_by" IS NULL OR "signatory2_id" IS NOT NULL)
  );
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_depot_fk"
  FOREIGN KEY ("tenant_id", "depot_id")
  REFERENCES "app"."release_note_depots"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_signatory2_fk"
  FOREIGN KEY ("tenant_id", "signatory2_id")
  REFERENCES "app"."release_note_signatories"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_sig1_approved_by_fk"
  FOREIGN KEY ("tenant_id", "sig1_approved_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_sig2_approved_by_fk"
  FOREIGN KEY ("tenant_id", "sig2_approved_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- The freeze guard, restated with everything new that is printed or decided on an issued note, and
-- with the rule that an approval can only be recorded by the signer's own linked login.
CREATE OR REPLACE FUNCTION app.release_notes_state_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.status = 'DRAFT' THEN
    IF NEW.sig1_approved_by IS NOT NULL AND NEW.sig1_approved_by IS DISTINCT FROM OLD.sig1_approved_by THEN
      IF NOT EXISTS (
        SELECT 1 FROM app.release_note_signatories s
        WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.signatory_id AND s.membership_id = NEW.sig1_approved_by
      ) THEN
        RAISE EXCEPTION 'a signature can only be approved by the signer''s own login';
      END IF;
    END IF;
    IF NEW.sig2_approved_by IS NOT NULL AND NEW.sig2_approved_by IS DISTINCT FROM OLD.sig2_approved_by THEN
      IF NOT EXISTS (
        SELECT 1 FROM app.release_note_signatories s
        WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.signatory2_id AND s.membership_id = NEW.sig2_approved_by
      ) THEN
        RAISE EXCEPTION 'a signature can only be approved by the signer''s own login';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'VOIDED' THEN
    RAISE EXCEPTION 'a voided release note cannot change';
  END IF;
  -- Issued: everything printed on it is fixed, including the stamp and signatures it carries.
  -- Only the status moves (voided) together with its own provenance.
  IF NEW.legal_entity_id IS DISTINCT FROM OLD.legal_entity_id
    OR NEW.doc_number IS DISTINCT FROM OLD.doc_number OR NEW.doc_seq IS DISTINCT FROM OLD.doc_seq
    OR NEW.doc_year IS DISTINCT FROM OLD.doc_year OR NEW.revision IS DISTINCT FROM OLD.revision
    OR NEW.release_order_ref IS DISTINCT FROM OLD.release_order_ref
    OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.buyer_name IS DISTINCT FROM OLD.buyer_name
    OR NEW.buyer_address IS DISTINCT FROM OLD.buyer_address
    OR NEW.depot_id IS DISTINCT FROM OLD.depot_id
    OR NEW.depot_name IS DISTINCT FROM OLD.depot_name OR NEW.depot_attention IS DISTINCT FROM OLD.depot_attention
    OR NEW.show_letterhead IS DISTINCT FROM OLD.show_letterhead
    OR NEW.board_members IS DISTINCT FROM OLD.board_members
    OR NEW.issue_date IS DISTINCT FROM OLD.issue_date OR NEW.valid_until IS DISTINCT FROM OLD.valid_until
    OR NEW.truck_id IS DISTINCT FROM OLD.truck_id OR NEW.truck_reg IS DISTINCT FROM OLD.truck_reg
    OR NEW.trailer_reg IS DISTINCT FROM OLD.trailer_reg OR NEW.transporter_name IS DISTINCT FROM OLD.transporter_name
    OR NEW.driver_id IS DISTINCT FROM OLD.driver_id OR NEW.driver_name IS DISTINCT FROM OLD.driver_name
    OR NEW.driver_id_number IS DISTINCT FROM OLD.driver_id_number OR NEW.driver_phone IS DISTINCT FROM OLD.driver_phone
    OR NEW.total_quantity IS DISTINCT FROM OLD.total_quantity OR NEW.notes IS DISTINCT FROM OLD.notes
    OR NEW.sign_mode IS DISTINCT FROM OLD.sign_mode OR NEW.signatory_id IS DISTINCT FROM OLD.signatory_id
    OR NEW.signatory2_id IS DISTINCT FROM OLD.signatory2_id
    OR NEW.sig1_approved_by IS DISTINCT FROM OLD.sig1_approved_by
    OR NEW.sig1_approved_at IS DISTINCT FROM OLD.sig1_approved_at
    OR NEW.sig2_approved_by IS DISTINCT FROM OLD.sig2_approved_by
    OR NEW.sig2_approved_at IS DISTINCT FROM OLD.sig2_approved_at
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
ALTER TABLE app.release_note_depots ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.release_note_depots FORCE ROW LEVEL SECURITY;
CREATE POLICY release_note_depots_tenant_context ON app.release_note_depots
  USING (tenant_id = app.current_tenant_id() AND app.has_active_membership())
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_active_membership());
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'migration_owner') THEN
    ALTER TABLE app.release_note_depots OWNER TO migration_owner;
    ALTER FUNCTION app.release_notes_state_guard() OWNER TO migration_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT SELECT, INSERT, UPDATE ON app.release_note_depots TO app_runtime;
    REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON app.release_note_depots FROM app_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'diagnostics_readonly') THEN
    GRANT SELECT ON app.release_note_depots TO diagnostics_readonly;
  END IF;
END
$$;
