-- A release note can be saved as a draft before its S-ORD number is known, and the number added
-- later. Only the S-ORD number is relaxed: a line on a draft may have it blank (kept as an empty
-- string). Everything else on a line is as strict as before, and a note can still not be issued
-- while any line of its current revision has no S-ORD number.

ALTER TABLE "app"."release_note_lines" DROP CONSTRAINT "release_note_lines_text_ck";
--> statement-breakpoint
ALTER TABLE "app"."release_note_lines" ADD CONSTRAINT "release_note_lines_text_ck" CHECK (
  btrim("description") <> '' AND char_length("description") <= 300
  AND char_length("s_ord_number") <= 40
  AND btrim("unit_label") <> '' AND char_length("unit_label") <= 20
);
--> statement-breakpoint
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
    IF NEW.sig3_approved_by IS NOT NULL AND NEW.sig3_approved_by IS DISTINCT FROM OLD.sig3_approved_by THEN
      IF NOT EXISTS (
        SELECT 1 FROM app.release_note_signatories s
        WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.signatory3_id AND s.membership_id = NEW.sig3_approved_by
      ) THEN
        RAISE EXCEPTION 'a signature can only be approved by the signer''s own login';
      END IF;
    END IF;
    IF NEW.sig4_approved_by IS NOT NULL AND NEW.sig4_approved_by IS DISTINCT FROM OLD.sig4_approved_by THEN
      IF NOT EXISTS (
        SELECT 1 FROM app.release_note_signatories s
        WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.signatory4_id AND s.membership_id = NEW.sig4_approved_by
      ) THEN
        RAISE EXCEPTION 'a signature can only be approved by the signer''s own login';
      END IF;
    END IF;
    IF NEW.status = 'ISSUED' AND EXISTS (
      SELECT 1 FROM app.release_note_lines l
      WHERE l.tenant_id = NEW.tenant_id AND l.document_id = NEW.id AND l.revision = NEW.revision
        AND btrim(l.s_ord_number) = ''
    ) THEN
      RAISE EXCEPTION 'a release note cannot be issued while a line has no S-ORD number';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'DISCARDED' THEN
    RAISE EXCEPTION 'a discarded release note cannot change';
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
    OR NEW.signatory3_id IS DISTINCT FROM OLD.signatory3_id
    OR NEW.signatory4_id IS DISTINCT FROM OLD.signatory4_id
    OR NEW.sig1_approved_by IS DISTINCT FROM OLD.sig1_approved_by
    OR NEW.sig1_approved_at IS DISTINCT FROM OLD.sig1_approved_at
    OR NEW.sig2_approved_by IS DISTINCT FROM OLD.sig2_approved_by
    OR NEW.sig2_approved_at IS DISTINCT FROM OLD.sig2_approved_at
    OR NEW.sig3_approved_by IS DISTINCT FROM OLD.sig3_approved_by
    OR NEW.sig3_approved_at IS DISTINCT FROM OLD.sig3_approved_at
    OR NEW.sig4_approved_by IS DISTINCT FROM OLD.sig4_approved_by
    OR NEW.sig4_approved_at IS DISTINCT FROM OLD.sig4_approved_at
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
-- Removing a draft. Nothing in this module is ever deleted, so a removed draft moves to DISCARDED: it
-- leaves every list and screen, never had a number, and can never come back or be issued.
ALTER TABLE "app"."release_notes" ADD COLUMN "discarded_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD COLUMN "discarded_by" uuid;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_discarded_by_fk"
  FOREIGN KEY ("tenant_id", "discarded_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" DROP CONSTRAINT "release_notes_status_ck";
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_status_ck"
  CHECK ("status" IN ('DRAFT', 'ISSUED', 'VOIDED', 'DISCARDED'));
--> statement-breakpoint
ALTER TABLE "app"."release_notes" DROP CONSTRAINT "release_notes_numbered_ck";
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_numbered_ck" CHECK (
  "status" IN ('DRAFT', 'DISCARDED') OR (
    "doc_number" IS NOT NULL AND "doc_seq" IS NOT NULL AND "doc_year" IS NOT NULL AND "issued_at" IS NOT NULL
    AND "issued_by" IS NOT NULL AND "letterhead" IS NOT NULL AND "authority" IS NOT NULL
  )
);
--> statement-breakpoint
-- A discarded draft never carried a number and always records who removed it and when.
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_discarded_ck" CHECK (
  ("status" = 'DISCARDED') = ("discarded_at" IS NOT NULL AND "discarded_by" IS NOT NULL)
  AND ("status" <> 'DISCARDED' OR "doc_number" IS NULL)
);
--> statement-breakpoint
-- Only a draft can be discarded, and a discarded draft is frozen for good. The state guard above
-- protects issued and voided notes; this guard adds the discarded transition and freeze rule.
CREATE OR REPLACE FUNCTION app.release_notes_discard_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.status = 'DISCARDED' THEN
    RAISE EXCEPTION 'a discarded release note cannot change';
  END IF;
  IF NEW.status = 'DISCARDED' AND OLD.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'only a draft can be discarded';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER release_notes_discard_guard
BEFORE UPDATE ON app.release_notes
FOR EACH ROW EXECUTE FUNCTION app.release_notes_discard_guard();
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'migration_owner') THEN
    ALTER FUNCTION app.release_notes_state_guard() OWNER TO migration_owner;
    ALTER FUNCTION app.release_notes_discard_guard() OWNER TO migration_owner;
  END IF;
END
$$;
