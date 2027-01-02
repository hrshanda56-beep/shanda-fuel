-- Depot on a purchase order, transport prices, and fuel sent straight to a customer (DEC-074).
-- Nothing here posts to stock, cash, accounts or profit: the price of carrying a load is a record
-- for the transport report, and a customer load never enters a station's tanks.
-- Additive only. Local development databases until approved.

ALTER TABLE "app"."purchase_orders" ADD COLUMN "depot_name" text;
--> statement-breakpoint
ALTER TABLE "app"."purchase_orders" ADD CONSTRAINT "purchase_orders_depot_ck"
  CHECK ("depot_name" IS NULL OR (btrim("depot_name") <> '' AND char_length("depot_name") <= 200));
--> statement-breakpoint
-- The price of carrying one tank delivery. Kept apart from the delivery so it can be entered or
-- changed after the delivery is confirmed. The charge is worked out from the litres, never stored.
CREATE TABLE "app"."delivery_transport_prices" (
  "tenant_id" uuid NOT NULL,
  "station_id" uuid NOT NULL,
  "delivery_id" uuid NOT NULL,
  "rate_per_litre" numeric(14, 6),
  -- Shorts or losses typed by hand, taken off the transport charge.
  "shorts_amount" numeric(14, 4),
  -- Only for a delivery that records no transporter of its own; a price always has one.
  "transporter_name" text,
  "updated_by" uuid NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "delivery_transport_prices_pk" PRIMARY KEY ("tenant_id", "delivery_id"),
  CONSTRAINT "delivery_transport_prices_rate_ck" CHECK ("rate_per_litre" IS NULL OR "rate_per_litre" > 0),
  CONSTRAINT "delivery_transport_prices_shorts_ck"
    CHECK ("shorts_amount" IS NULL OR ("shorts_amount" > 0 AND "rate_per_litre" IS NOT NULL)),
  CONSTRAINT "delivery_transport_prices_transporter_ck"
    CHECK ("transporter_name" IS NULL OR char_length("transporter_name") BETWEEN 1 AND 120)
);
--> statement-breakpoint
ALTER TABLE "app"."delivery_transport_prices" ADD CONSTRAINT "delivery_transport_prices_delivery_fk"
  FOREIGN KEY ("tenant_id", "station_id", "delivery_id")
  REFERENCES "app"."fuel_deliveries"("tenant_id", "station_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."delivery_transport_prices" ADD CONSTRAINT "delivery_transport_prices_updated_by_fk"
  FOREIGN KEY ("tenant_id", "updated_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- A load that goes from the depot straight to a customer.
CREATE TABLE "app"."customer_loads" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "legal_entity_id" uuid NOT NULL,
  "status" text NOT NULL DEFAULT 'RECORDED',
  "load_date" date NOT NULL,
  "delivery_note_number" text NOT NULL,
  "customer_id" uuid,
  "customer_name" text NOT NULL,
  "destination" text NOT NULL,
  "supplier_id" uuid,
  "depot_name" text,
  "sord_number" text,
  "product_id" uuid NOT NULL,
  "litres_loaded" numeric(18, 3) NOT NULL,
  "litres_delivered" numeric(18, 3),
  "transporter_name" text,
  "truck_reg" text,
  "driver_name" text,
  "rate_per_litre" numeric(14, 6),
  "shorts_amount" numeric(14, 4),
  "cancelled_at" timestamp with time zone,
  "cancelled_by" uuid,
  "cancel_reason" text,
  "version" integer NOT NULL DEFAULT 0,
  "created_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "customer_loads_status_ck" CHECK ("status" IN ('RECORDED', 'CANCELLED')),
  CONSTRAINT "customer_loads_cancel_ck" CHECK (
    ("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL AND "cancelled_by" IS NOT NULL AND btrim(coalesce("cancel_reason", '')) <> '')
  ),
  CONSTRAINT "customer_loads_text_ck" CHECK (
    btrim("delivery_note_number") <> '' AND char_length("delivery_note_number") <= 60
    AND btrim("customer_name") <> '' AND char_length("customer_name") <= 200
    AND btrim("destination") <> '' AND char_length("destination") <= 200
    AND coalesce(char_length("depot_name"), 0) <= 200
    AND coalesce(char_length("sord_number"), 0) <= 40
    AND coalesce(char_length("transporter_name"), 0) <= 120
    AND coalesce(char_length("truck_reg"), 0) <= 60
    AND coalesce(char_length("driver_name"), 0) <= 120
    AND coalesce(char_length("cancel_reason"), 0) <= 500
  ),
  CONSTRAINT "customer_loads_litres_ck" CHECK (
    "litres_loaded" > 0 AND ("litres_delivered" IS NULL OR "litres_delivered" >= 0)
  ),
  CONSTRAINT "customer_loads_rate_ck" CHECK ("rate_per_litre" IS NULL OR "rate_per_litre" > 0),
  CONSTRAINT "customer_loads_shorts_ck"
    CHECK ("shorts_amount" IS NULL OR ("shorts_amount" > 0 AND "rate_per_litre" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "customer_loads_note_uidx"
  ON "app"."customer_loads" ("tenant_id", "legal_entity_id", upper(replace("delivery_note_number", ' ', '')))
  WHERE "status" = 'RECORDED';
--> statement-breakpoint
CREATE INDEX "customer_loads_list_idx"
  ON "app"."customer_loads" ("tenant_id", "legal_entity_id", "load_date" DESC);
--> statement-breakpoint
ALTER TABLE "app"."customer_loads" ADD CONSTRAINT "customer_loads_entity_fk"
  FOREIGN KEY ("tenant_id", "legal_entity_id")
  REFERENCES "app"."legal_entities"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."customer_loads" ADD CONSTRAINT "customer_loads_customer_fk"
  FOREIGN KEY ("tenant_id", "customer_id")
  REFERENCES "app"."customers"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."customer_loads" ADD CONSTRAINT "customer_loads_supplier_fk"
  FOREIGN KEY ("tenant_id", "supplier_id")
  REFERENCES "app"."suppliers"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."customer_loads" ADD CONSTRAINT "customer_loads_product_fk"
  FOREIGN KEY ("tenant_id", "product_id")
  REFERENCES "app"."products"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."customer_loads" ADD CONSTRAINT "customer_loads_created_by_fk"
  FOREIGN KEY ("tenant_id", "created_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "app"."customer_loads" ADD CONSTRAINT "customer_loads_cancelled_by_fk"
  FOREIGN KEY ("tenant_id", "cancelled_by")
  REFERENCES "app"."memberships"("tenant_id", "id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- Once recorded, only what arrived, the transport price, shorts and a missing transporter may be filled
-- in; otherwise cancel it.
CREATE OR REPLACE FUNCTION app.customer_loads_state_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.status = 'CANCELLED' THEN
    RAISE EXCEPTION 'a cancelled customer load cannot change';
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
    OR NEW.legal_entity_id IS DISTINCT FROM OLD.legal_entity_id
    OR NEW.load_date IS DISTINCT FROM OLD.load_date
    OR NEW.delivery_note_number IS DISTINCT FROM OLD.delivery_note_number
    OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
    OR NEW.customer_name IS DISTINCT FROM OLD.customer_name
    OR NEW.destination IS DISTINCT FROM OLD.destination
    OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id
    OR NEW.depot_name IS DISTINCT FROM OLD.depot_name
    OR NEW.sord_number IS DISTINCT FROM OLD.sord_number
    OR NEW.product_id IS DISTINCT FROM OLD.product_id
    OR NEW.litres_loaded IS DISTINCT FROM OLD.litres_loaded
    OR (OLD.transporter_name IS NOT NULL AND NEW.transporter_name IS DISTINCT FROM OLD.transporter_name)
    OR NEW.truck_reg IS DISTINCT FROM OLD.truck_reg
    OR NEW.driver_name IS DISTINCT FROM OLD.driver_name
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'a recorded customer load cannot be edited; cancel it and record it again';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER customer_loads_state_guard
BEFORE UPDATE ON app.customer_loads
FOR EACH ROW EXECUTE FUNCTION app.customer_loads_state_guard();
--> statement-breakpoint
ALTER TABLE app.delivery_transport_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.delivery_transport_prices FORCE ROW LEVEL SECURITY;
CREATE POLICY delivery_transport_prices_tenant_context ON app.delivery_transport_prices
  USING (tenant_id = app.current_tenant_id() AND app.has_active_membership())
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_active_membership());
--> statement-breakpoint
ALTER TABLE app.customer_loads ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.customer_loads FORCE ROW LEVEL SECURITY;
CREATE POLICY customer_loads_tenant_context ON app.customer_loads
  USING (tenant_id = app.current_tenant_id() AND app.has_active_membership())
  WITH CHECK (tenant_id = app.current_tenant_id() AND app.has_active_membership());
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'migration_owner') THEN
    ALTER TABLE app.delivery_transport_prices OWNER TO migration_owner;
    ALTER TABLE app.customer_loads OWNER TO migration_owner;
    ALTER FUNCTION app.customer_loads_state_guard() OWNER TO migration_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT SELECT, INSERT, UPDATE ON app.delivery_transport_prices TO app_runtime;
    REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON app.delivery_transport_prices FROM app_runtime;
    GRANT SELECT, INSERT, UPDATE ON app.customer_loads TO app_runtime;
    REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON app.customer_loads FROM app_runtime;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'diagnostics_readonly') THEN
    GRANT SELECT (tenant_id, station_id, delivery_id, updated_at)
      ON app.delivery_transport_prices TO diagnostics_readonly;
    GRANT SELECT (id, tenant_id, legal_entity_id, status, load_date, version, cancelled_at, created_at)
      ON app.customer_loads TO diagnostics_readonly;
  END IF;
END
$$;
