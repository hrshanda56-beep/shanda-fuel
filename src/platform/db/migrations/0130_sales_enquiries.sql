-- "Talk to sales" enquiries (DEC-064). Additive. Local databases until approved; applying to any
-- real database is a separate explicit operation (DEC-004).
--
-- A visitor with no account asks to talk to us (a group, an enterprise deal, a bigger plan). The web
-- application may only ADD an enquiry, through one function that checks the input and refuses floods.
-- Nobody but the platform operator (migration_owner) can read or change enquiries.

CREATE TABLE "platform"."sales_enquiries" (
  "id" uuid PRIMARY KEY NOT NULL DEFAULT gen_random_uuid(),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "contact_name" text NOT NULL,
  "company_name" text NOT NULL,
  "email" text NOT NULL,
  "phone" text,
  "station_count" text NOT NULL,
  "message" text,
  "status" text NOT NULL DEFAULT 'NEW',
  "handled_by" text,
  "handled_at" timestamp with time zone,
  "handled_note" text,
  CONSTRAINT "sales_enquiries_status_ck" CHECK ("status" IN ('NEW', 'CONTACTED', 'CLOSED')),
  CONSTRAINT "sales_enquiries_station_count_ck" CHECK ("station_count" IN ('1', '2-5', '6-25', '26+')),
  CONSTRAINT "sales_enquiries_name_ck" CHECK (length("contact_name") BETWEEN 2 AND 120),
  CONSTRAINT "sales_enquiries_company_ck" CHECK (length("company_name") BETWEEN 2 AND 120),
  CONSTRAINT "sales_enquiries_email_ck" CHECK (length("email") <= 320 AND "email" ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  CONSTRAINT "sales_enquiries_phone_ck" CHECK ("phone" IS NULL OR length("phone") BETWEEN 5 AND 40),
  CONSTRAINT "sales_enquiries_message_ck" CHECK ("message" IS NULL OR length("message") <= 2000)
);
--> statement-breakpoint
CREATE INDEX "sales_enquiries_status_created_idx" ON "platform"."sales_enquiries" ("status", "created_at");
--> statement-breakpoint
ALTER TABLE "platform"."sales_enquiries" OWNER TO migration_owner;
ALTER TABLE "platform"."sales_enquiries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform"."sales_enquiries" FORCE ROW LEVEL SECURITY;
CREATE POLICY sales_enquiries_operator ON "platform"."sales_enquiries"
  TO migration_owner USING (current_user = 'migration_owner')
  WITH CHECK (current_user = 'migration_owner');
REVOKE ALL ON "platform"."sales_enquiries" FROM PUBLIC;
--> statement-breakpoint

CREATE FUNCTION app.submit_sales_enquiry(
  p_contact_name text,
  p_company_name text,
  p_email text,
  p_phone text,
  p_station_count text,
  p_message text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app, platform
AS $$
DECLARE
  v_name text := btrim(p_contact_name);
  v_company text := btrim(p_company_name);
  v_email text := lower(btrim(p_email));
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_message text := nullif(btrim(coalesce(p_message, '')), '');
  v_id uuid;
BEGIN
  IF v_name IS NULL OR length(v_name) NOT BETWEEN 2 AND 120
     OR v_company IS NULL OR length(v_company) NOT BETWEEN 2 AND 120
     OR v_email IS NULL OR length(v_email) > 320 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     OR (v_phone IS NOT NULL AND length(v_phone) NOT BETWEEN 5 AND 40)
     OR (v_message IS NOT NULL AND length(v_message) > 2000)
     OR p_station_count IS NULL OR p_station_count NOT IN ('1', '2-5', '6-25', '26+')
  THEN
    RAISE EXCEPTION 'sales enquiry input is invalid' USING ERRCODE = '22023';
  END IF;

  -- Flood guards, decided under one lock so parallel requests cannot all slip through:
  -- at most 3 enquiries per email per hour, and at most 100 in total per hour.
  PERFORM pg_advisory_xact_lock(hashtextextended('sales-enquiry', 0));
  IF (SELECT count(*) FROM platform.sales_enquiries
       WHERE email = v_email AND created_at > now() - interval '1 hour') >= 3
     OR (SELECT count(*) FROM platform.sales_enquiries
          WHERE created_at > now() - interval '1 hour') >= 100
  THEN
    RAISE EXCEPTION 'too many sales enquiries' USING ERRCODE = '54000';
  END IF;

  INSERT INTO platform.sales_enquiries (contact_name, company_name, email, phone, station_count, message)
    VALUES (v_name, v_company, v_email, v_phone, p_station_count, v_message)
    RETURNING id INTO v_id;
  RETURN v_id;
END
$$;
ALTER FUNCTION app.submit_sales_enquiry(text, text, text, text, text, text) OWNER TO migration_owner;
REVOKE ALL ON FUNCTION app.submit_sales_enquiry(text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.submit_sales_enquiry(text, text, text, text, text, text) TO app_runtime;
--> statement-breakpoint

-- Operator-only: mark an enquiry handled. No runtime role may run it.
CREATE FUNCTION platform.handle_sales_enquiry(p_id uuid, p_status text, p_done_by text, p_note text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app, platform
AS $$
BEGIN
  IF p_status NOT IN ('CONTACTED', 'CLOSED')
     OR p_done_by IS NULL OR length(btrim(p_done_by)) NOT BETWEEN 2 AND 160
  THEN
    RAISE EXCEPTION 'sales enquiry update is invalid' USING ERRCODE = '22023';
  END IF;
  UPDATE platform.sales_enquiries
     SET status = p_status, handled_by = btrim(p_done_by), handled_at = now(),
         handled_note = left(p_note, 500)
   WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'sales enquiry not found' USING ERRCODE = 'P0002'; END IF;
END
$$;
ALTER FUNCTION platform.handle_sales_enquiry(uuid, text, text, text) OWNER TO migration_owner;
REVOKE ALL ON FUNCTION platform.handle_sales_enquiry(uuid, text, text, text) FROM PUBLIC;
