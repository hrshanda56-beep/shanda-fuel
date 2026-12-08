-- Release notes: a draft may be saved before its S-ORD numbers are known, and an unwanted draft can be
-- removed (DEC-066).
-- Additive and relaxing only for drafts. A line may now hold an empty S-ORD number, but a draft can
-- never become an issued note while any line of its current revision is still empty. The database
-- enforces this itself, so no other code path can issue an unfinished note.
ALTER TABLE "app"."release_note_lines" DROP CONSTRAINT "release_note_lines_text_ck";
--> statement-breakpoint
ALTER TABLE "app"."release_note_lines" ADD CONSTRAINT "release_note_lines_text_ck" CHECK (
  btrim("description") <> '' AND char_length("description") <= 300
  AND char_length("s_ord_number") <= 40
  AND btrim("unit_label") <> '' AND char_length("unit_label") <= 20
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.release_notes_issue_needs_sord()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.status = 'DRAFT' AND NEW.status = 'ISSUED' AND EXISTS (
    SELECT 1 FROM app.release_note_lines l
    WHERE l.tenant_id = NEW.tenant_id AND l.document_id = NEW.id AND l.revision = NEW.revision
      AND btrim(l.s_ord_number) = ''
  ) THEN
    RAISE EXCEPTION 'a release note cannot be issued while a line has no S-ORD number';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER release_notes_issue_needs_sord
BEFORE UPDATE ON app.release_notes
FOR EACH ROW EXECUTE FUNCTION app.release_notes_issue_needs_sord();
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
-- Only a draft can be discarded, and a discarded draft is frozen for good. The existing freeze guard
-- is left untouched; this one only adds the two transitions it does not know about.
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
    ALTER FUNCTION app.release_notes_issue_needs_sord() OWNER TO migration_owner;
    ALTER FUNCTION app.release_notes_discard_guard() OWNER TO migration_owner;
  END IF;
END
$$;
