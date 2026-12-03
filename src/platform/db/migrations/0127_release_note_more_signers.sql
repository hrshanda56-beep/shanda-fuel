-- Release notes: up to four signatures on one note (DEC-063, extends DEC-062). Slots 3 and 4 work
-- exactly like slot 2: a stored signature, a different person from every other slot, and an approval
-- recorded on the draft by that signer's own linked login. Slots fill in order (no slot 3 without 2).
-- Additive: no existing note changes; the new columns are empty on every old note.
ALTER TABLE "app"."release_notes"
  ADD COLUMN "signatory3_id" uuid,
  ADD COLUMN "signatory4_id" uuid,
  ADD COLUMN "sig3_approved_by" uuid,
  ADD COLUMN "sig3_approved_at" timestamp with time zone,
  ADD COLUMN "sig4_approved_by" uuid,
  ADD COLUMN "sig4_approved_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" DROP CONSTRAINT "release_notes_signatory2_ck";
--> statement-breakpoint
ALTER TABLE "app"."release_notes" DROP CONSTRAINT "release_notes_approvals_ck";
--> statement-breakpoint
-- Extra signers need a first, a stored signature, no gaps, and must all be different people.
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_signatory2_ck"
  CHECK (
    ("signatory2_id" IS NULL AND "signatory3_id" IS NULL AND "signatory4_id" IS NULL)
    OR (
      "sign_mode" = 'STORED' AND "signatory_id" IS NOT NULL
      AND ("signatory2_id" IS NOT NULL OR ("signatory3_id" IS NULL AND "signatory4_id" IS NULL))
      AND ("signatory3_id" IS NOT NULL OR "signatory4_id" IS NULL)
      AND ("signatory2_id" IS NULL OR "signatory2_id" <> "signatory_id")
      AND ("signatory3_id" IS NULL OR ("signatory3_id" <> "signatory_id" AND "signatory3_id" <> "signatory2_id"))
      AND ("signatory4_id" IS NULL OR (
        "signatory4_id" <> "signatory_id" AND "signatory4_id" <> "signatory2_id" AND "signatory4_id" <> "signatory3_id"
      ))
    )
  );
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_approvals_ck"
  CHECK (
    (("sig1_approved_by" IS NULL) = ("sig1_approved_at" IS NULL))
    AND (("sig2_approved_by" IS NULL) = ("sig2_approved_at" IS NULL))
    AND (("sig3_approved_by" IS NULL) = ("sig3_approved_at" IS NULL))
    AND (("sig4_approved_by" IS NULL) = ("sig4_approved_at" IS NULL))
    AND ("sig1_approved_by" IS NULL OR "signatory_id" IS NOT NULL)
    AND ("sig2_approved_by" IS NULL OR "signatory2_id" IS NOT NULL)
    AND ("sig3_approved_by" IS NULL OR "signatory3_id" IS NOT NULL)
    AND ("sig4_approved_by" IS NULL OR "signatory4_id" IS NOT NULL)
  );
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_signatory3_fk"
  FOREIGN KEY ("tenant_id", "signatory3_id")
  REFERENCES "app"."release_note_signatories"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_signatory4_fk"
  FOREIGN KEY ("tenant_id", "signatory4_id")
  REFERENCES "app"."release_note_signatories"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_sig3_approved_by_fk"
  FOREIGN KEY ("tenant_id", "sig3_approved_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."release_notes" ADD CONSTRAINT "release_notes_sig4_approved_by_fk"
  FOREIGN KEY ("tenant_id", "sig4_approved_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- The freeze guard, restated for four slots: an approval can only be recorded by that slot's own
-- linked login, and every signer column is fixed once the note is issued.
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
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'migration_owner') THEN
    ALTER FUNCTION app.release_notes_state_guard() OWNER TO migration_owner;
  END IF;
END
$$;
