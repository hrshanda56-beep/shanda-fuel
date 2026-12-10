-- A price that was approved and is waiting to start (PENDING_STATION_ACTIVATION) can now be
-- cancelled. This adds exactly one allowed transition to the selling-price state machine:
--   PENDING_STATION_ACTIVATION -> CANCELLED
-- Every other transition, and every other table the function guards, is exactly as in 0005.
-- The immutability guard for ACTIVE and FAILED_ACTIVATION prices (0078) is not touched.

CREATE OR REPLACE FUNCTION app.enforce_forecourt_state_transition()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE allowed boolean := false;
BEGIN
  IF NEW.state = OLD.state THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'shifts' AND NEW.state = 'NOT_OPERATED'
     AND (to_jsonb(NEW)->>'not_operated_reason' IS NULL OR btrim(to_jsonb(NEW)->>'not_operated_reason') = '') THEN
    RAISE EXCEPTION 'NOT_OPERATED shifts require a reason';
  END IF;
  IF TG_TABLE_NAME = 'reconciliation_revisions' THEN
    IF NEW.state IN ('APPROVED', 'POSTED') AND NEW.variance_classification = 'BLOCKING' THEN
      RAISE EXCEPTION 'blocking reconciliation variance requires a corrected or resolved revision';
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'station_business_days' THEN
    allowed := (OLD.state, NEW.state) IN (('NOT_STARTED','OPEN'),('OPEN','OPERATIONS_COMPLETE'),('OPERATIONS_COMPLETE','CLOSED'),('CLOSED','LOCKED'),('NOT_STARTED','EXCEPTIONALLY_CLOSED'),('OPEN','EXCEPTIONALLY_CLOSED'),('OPERATIONS_COMPLETE','EXCEPTIONALLY_CLOSED'));
  ELSIF TG_TABLE_NAME = 'shifts' THEN
    allowed := (OLD.state, NEW.state) IN (('PLANNED','OPEN'),('OPEN','METER_CLOSED'),('METER_CLOSED','COMPLETED'),('PLANNED','NOT_OPERATED'),('PLANNED','CANCELLED_BEFORE_START'),('OPEN','EXCEPTIONALLY_CLOSED'),('METER_CLOSED','EXCEPTIONALLY_CLOSED'));
  ELSIF TG_TABLE_NAME IN ('reconciliations','reconciliation_revisions') THEN
    allowed := (OLD.state, NEW.state) IN (
      ('DRAFT','READY'), ('DRAFT','SUBMITTED'), ('READY','SUBMITTED'),
      ('SUBMITTED','PENDING_APPROVAL'), ('SUBMITTED','RETURNED'), ('SUBMITTED','APPROVED'),
      ('PENDING_APPROVAL','RETURNED'), ('PENDING_APPROVAL','REJECTED'), ('PENDING_APPROVAL','APPROVED'),
      ('RETURNED','SUBMITTED'), ('APPROVED','POSTED'), ('POSTED','LOCKED')
    );
  ELSIF TG_TABLE_NAME = 'selling_prices' THEN
    allowed := (OLD.state, NEW.state) IN (('DRAFT','PENDING_APPROVAL'),('PENDING_APPROVAL','APPROVED'),('PENDING_APPROVAL','CANCELLED'),('APPROVED','SCHEDULED'),('APPROVED','PENDING_STATION_ACTIVATION'),('APPROVED','CANCELLED'),('SCHEDULED','PENDING_STATION_ACTIVATION'),('SCHEDULED','CANCELLED'),('PENDING_STATION_ACTIVATION','BOUNDARIES_IN_PROGRESS'),('PENDING_STATION_ACTIVATION','FAILED_ACTIVATION'),('PENDING_STATION_ACTIVATION','CANCELLED'),('BOUNDARIES_IN_PROGRESS','ACTIVE'),('BOUNDARIES_IN_PROGRESS','FAILED_ACTIVATION'),('FAILED_ACTIVATION','PENDING_STATION_ACTIVATION'),('FAILED_ACTIVATION','CANCELLED'));
  END IF;
  IF NOT allowed THEN RAISE EXCEPTION 'forbidden direct forecourt workflow transition: % -> % on %', OLD.state, NEW.state, TG_TABLE_NAME; END IF;
  RETURN NEW;
END;
$$;
