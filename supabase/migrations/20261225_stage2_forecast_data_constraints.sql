-- ============================================================================
-- Powercast AI — Stage 2 Additive Migration: Data Integrity Constraints
-- ============================================================================
-- Manual step: Review and run via `supabase db push` or `psql` ONLY after
-- configuring Supabase credentials and deduplicating any existing rows.
-- This migration is NOT applied automatically to any external database.
-- ============================================================================

-- 1. Ensure uploads stores region_code consistently (already present in 001,
--    added safely here in case an older database omitted it).
ALTER TABLE uploads
    ADD COLUMN IF NOT EXISTS region_code TEXT DEFAULT 'SOUTH_TN_TNEB';

-- 2. Ensure forecast_data records whether a row was interpolated.
ALTER TABLE forecast_data
    ADD COLUMN IF NOT EXISTS interpolated BOOLEAN DEFAULT FALSE;

-- 3. Speed up chronological window retrieval for XGBoost inference (672 steps).
CREATE INDEX IF NOT EXISTS idx_forecast_data_region_plant_time
    ON forecast_data(region_code, plant_id, timestamp DESC);

-- 4. Optional uniqueness guard to prevent duplicate observations per region
--    on repeated CSV uploads. NOTE: Remove existing duplicates before enabling:
--
--    CREATE UNIQUE INDEX IF NOT EXISTS uq_forecast_data_region_time_no_plant
--        ON forecast_data(region_code, timestamp)
--        WHERE plant_id IS NULL;
--
--    CREATE UNIQUE INDEX IF NOT EXISTS uq_forecast_data_region_plant_time
--        ON forecast_data(region_code, plant_id, timestamp)
--        WHERE plant_id IS NOT NULL;
