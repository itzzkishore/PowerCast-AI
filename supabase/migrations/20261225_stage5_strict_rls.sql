-- ============================================================
-- Powercast AI — Stage 5 Strict Row Level Security Migration
-- ============================================================
-- PURPOSE:
--   Replace permissive `allow_all_demo` (`USING (true)`) policies on all
--   user-owned tables with strict authenticated ownership policies.
--   Enforce parent ownership for child tables (`forecast_data`, `plant_metrics`).
--   Restrict `model_registry` modifications strictly to `service_role`.
--
-- IMPORTANT PRE-FLIGHT NOTES (DO NOT APPLY BLINDLY TO EXISTING DATA):
--   1. Existing seed rows in `001_initial_schema.sql` use `user_id = 'demo-user'`.
--      Before enforcing strict RLS in production, either remove demo seed rows
--      or reassign them to a real Supabase Auth user UUID (`auth.users.id`).
--   2. This migration keeps `user_id` as TEXT for backwards compatibility with
--      `001_initial_schema.sql` and compares `user_id = auth.uid()::text`.
--      A follow-up migration can convert `user_id` to `UUID REFERENCES auth.users(id)`
--      once all legacy `'demo-user'` rows are migrated.
--   3. Backend FastAPI writes using `service_role` bypass RLS and enforce
--      equivalent `.eq("user_id", user_id)` checks in application code.
--   4. NOT YET APPLIED to any external Supabase project.
-- ============================================================

-- Ensure RLS is enabled on every application table
ALTER TABLE plants ENABLE ROW LEVEL SECURITY;
ALTER TABLE uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE forecast_data ENABLE ROW LEVEL SECURITY;
ALTER TABLE optimization_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE plant_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE model_registry ENABLE ROW LEVEL SECURITY;

-- Remove permissive demo-mode policies introduced in 001_initial_schema.sql
DROP POLICY IF EXISTS "allow_all_demo" ON plants;
DROP POLICY IF EXISTS "allow_all_demo" ON uploads;
DROP POLICY IF EXISTS "allow_all_demo" ON forecast_data;
DROP POLICY IF EXISTS "allow_all_demo" ON optimization_suggestions;
DROP POLICY IF EXISTS "allow_all_demo" ON plant_metrics;

-- Drop any prior Stage 5 policies for idempotency
DROP POLICY IF EXISTS "plants_select_own" ON plants;
DROP POLICY IF EXISTS "plants_insert_own" ON plants;
DROP POLICY IF EXISTS "plants_update_own" ON plants;
DROP POLICY IF EXISTS "plants_delete_own" ON plants;

DROP POLICY IF EXISTS "uploads_select_own" ON uploads;
DROP POLICY IF EXISTS "uploads_insert_own" ON uploads;
DROP POLICY IF EXISTS "uploads_update_own" ON uploads;
DROP POLICY IF EXISTS "uploads_delete_own" ON uploads;

DROP POLICY IF EXISTS "suggestions_select_own" ON optimization_suggestions;
DROP POLICY IF EXISTS "suggestions_insert_own" ON optimization_suggestions;
DROP POLICY IF EXISTS "suggestions_update_own" ON optimization_suggestions;
DROP POLICY IF EXISTS "suggestions_delete_own" ON optimization_suggestions;

DROP POLICY IF EXISTS "forecast_data_select_own" ON forecast_data;
DROP POLICY IF EXISTS "forecast_data_insert_own" ON forecast_data;
DROP POLICY IF EXISTS "forecast_data_update_own" ON forecast_data;
DROP POLICY IF EXISTS "forecast_data_delete_own" ON forecast_data;

DROP POLICY IF EXISTS "plant_metrics_select_own" ON plant_metrics;
DROP POLICY IF EXISTS "plant_metrics_insert_own" ON plant_metrics;
DROP POLICY IF EXISTS "plant_metrics_update_own" ON plant_metrics;
DROP POLICY IF EXISTS "plant_metrics_delete_own" ON plant_metrics;

-- Remove default 'demo-user' fallback on future inserts
ALTER TABLE plants ALTER COLUMN user_id DROP DEFAULT;
ALTER TABLE uploads ALTER COLUMN user_id DROP DEFAULT;
ALTER TABLE optimization_suggestions ALTER COLUMN user_id DROP DEFAULT;

-- Revoke broad anonymous access from user-owned tables
REVOKE ALL ON TABLE plants FROM anon;
REVOKE ALL ON TABLE uploads FROM anon;
REVOKE ALL ON TABLE forecast_data FROM anon;
REVOKE ALL ON TABLE optimization_suggestions FROM anon;
REVOKE ALL ON TABLE plant_metrics FROM anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE model_registry FROM anon, authenticated;

-- ============================================================
-- 1. PLANTS — direct user ownership
-- ============================================================
CREATE POLICY "plants_select_own" ON plants
    FOR SELECT
    TO authenticated
    USING (user_id = auth.uid()::text);

CREATE POLICY "plants_insert_own" ON plants
    FOR INSERT
    TO authenticated
    WITH CHECK (user_id = auth.uid()::text);

CREATE POLICY "plants_update_own" ON plants
    FOR UPDATE
    TO authenticated
    USING (user_id = auth.uid()::text)
    WITH CHECK (user_id = auth.uid()::text);

CREATE POLICY "plants_delete_own" ON plants
    FOR DELETE
    TO authenticated
    USING (user_id = auth.uid()::text);

-- ============================================================
-- 2. UPLOADS — direct user ownership (+ optional plant ownership check)
-- ============================================================
CREATE POLICY "uploads_select_own" ON uploads
    FOR SELECT
    TO authenticated
    USING (user_id = auth.uid()::text);

CREATE POLICY "uploads_insert_own" ON uploads
    FOR INSERT
    TO authenticated
    WITH CHECK (
        user_id = auth.uid()::text
        AND (
            plant_id IS NULL
            OR EXISTS (
                SELECT 1 FROM plants p
                WHERE p.id = uploads.plant_id
                  AND p.user_id = auth.uid()::text
            )
        )
    );

CREATE POLICY "uploads_update_own" ON uploads
    FOR UPDATE
    TO authenticated
    USING (user_id = auth.uid()::text)
    WITH CHECK (
        user_id = auth.uid()::text
        AND (
            plant_id IS NULL
            OR EXISTS (
                SELECT 1 FROM plants p
                WHERE p.id = uploads.plant_id
                  AND p.user_id = auth.uid()::text
            )
        )
    );

CREATE POLICY "uploads_delete_own" ON uploads
    FOR DELETE
    TO authenticated
    USING (user_id = auth.uid()::text);

-- ============================================================
-- 3. OPTIMIZATION_SUGGESTIONS — direct user ownership
-- ============================================================
CREATE POLICY "suggestions_select_own" ON optimization_suggestions
    FOR SELECT
    TO authenticated
    USING (user_id = auth.uid()::text);

CREATE POLICY "suggestions_insert_own" ON optimization_suggestions
    FOR INSERT
    TO authenticated
    WITH CHECK (user_id = auth.uid()::text);

CREATE POLICY "suggestions_update_own" ON optimization_suggestions
    FOR UPDATE
    TO authenticated
    USING (user_id = auth.uid()::text)
    WITH CHECK (user_id = auth.uid()::text);

CREATE POLICY "suggestions_delete_own" ON optimization_suggestions
    FOR DELETE
    TO authenticated
    USING (user_id = auth.uid()::text);

-- ============================================================
-- 4. FORECAST_DATA — child ownership via parent upload or plant
-- ============================================================
-- Orphan rows (both upload_id and plant_id NULL) are inaccessible to normal
-- authenticated users and may only be managed via trusted service_role.
CREATE POLICY "forecast_data_select_own" ON forecast_data
    FOR SELECT
    TO authenticated
    USING (
        (
            upload_id IS NOT NULL
            AND EXISTS (
                SELECT 1 FROM uploads u
                WHERE u.id = forecast_data.upload_id
                  AND u.user_id = auth.uid()::text
            )
        )
        OR (
            plant_id IS NOT NULL
            AND EXISTS (
                SELECT 1 FROM plants p
                WHERE p.id::text = forecast_data.plant_id
                  AND p.user_id = auth.uid()::text
            )
        )
    );

CREATE POLICY "forecast_data_insert_own" ON forecast_data
    FOR INSERT
    TO authenticated
    WITH CHECK (
        (
            upload_id IS NOT NULL
            AND EXISTS (
                SELECT 1 FROM uploads u
                WHERE u.id = forecast_data.upload_id
                  AND u.user_id = auth.uid()::text
            )
        )
        AND (
            plant_id IS NULL
            OR EXISTS (
                SELECT 1 FROM plants p
                WHERE p.id::text = forecast_data.plant_id
                  AND p.user_id = auth.uid()::text
            )
        )
    );

CREATE POLICY "forecast_data_update_own" ON forecast_data
    FOR UPDATE
    TO authenticated
    USING (
        upload_id IS NOT NULL
        AND EXISTS (
            SELECT 1 FROM uploads u
            WHERE u.id = forecast_data.upload_id
              AND u.user_id = auth.uid()::text
        )
    )
    WITH CHECK (
        upload_id IS NOT NULL
        AND EXISTS (
            SELECT 1 FROM uploads u
            WHERE u.id = forecast_data.upload_id
              AND u.user_id = auth.uid()::text
        )
        AND (
            plant_id IS NULL
            OR EXISTS (
                SELECT 1 FROM plants p
                WHERE p.id::text = forecast_data.plant_id
                  AND p.user_id = auth.uid()::text
            )
        )
    );

CREATE POLICY "forecast_data_delete_own" ON forecast_data
    FOR DELETE
    TO authenticated
    USING (
        upload_id IS NOT NULL
        AND EXISTS (
            SELECT 1 FROM uploads u
            WHERE u.id = forecast_data.upload_id
              AND u.user_id = auth.uid()::text
        )
    );

-- ============================================================
-- 5. PLANT_METRICS — child ownership via parent plant
-- ============================================================
CREATE POLICY "plant_metrics_select_own" ON plant_metrics
    FOR SELECT
    TO authenticated
    USING (
        plant_id IS NOT NULL
        AND EXISTS (
            SELECT 1 FROM plants p
            WHERE p.id = plant_metrics.plant_id
              AND p.user_id = auth.uid()::text
        )
    );

CREATE POLICY "plant_metrics_insert_own" ON plant_metrics
    FOR INSERT
    TO authenticated
    WITH CHECK (
        plant_id IS NOT NULL
        AND EXISTS (
            SELECT 1 FROM plants p
            WHERE p.id = plant_metrics.plant_id
              AND p.user_id = auth.uid()::text
        )
    );

CREATE POLICY "plant_metrics_update_own" ON plant_metrics
    FOR UPDATE
    TO authenticated
    USING (
        plant_id IS NOT NULL
        AND EXISTS (
            SELECT 1 FROM plants p
            WHERE p.id = plant_metrics.plant_id
              AND p.user_id = auth.uid()::text
        )
    )
    WITH CHECK (
        plant_id IS NOT NULL
        AND EXISTS (
            SELECT 1 FROM plants p
            WHERE p.id = plant_metrics.plant_id
              AND p.user_id = auth.uid()::text
        )
    );

CREATE POLICY "plant_metrics_delete_own" ON plant_metrics
    FOR DELETE
    TO authenticated
    USING (
        plant_id IS NOT NULL
        AND EXISTS (
            SELECT 1 FROM plants p
            WHERE p.id = plant_metrics.plant_id
              AND p.user_id = auth.uid()::text
        )
    );

-- ============================================================
-- 6. MODEL_REGISTRY — read-only for authenticated, service_role manages writes
-- ============================================================
DROP POLICY IF EXISTS "Allow authenticated read" ON model_registry;
DROP POLICY IF EXISTS "Allow service role all" ON model_registry;

CREATE POLICY "model_registry_select_authenticated" ON model_registry
    FOR SELECT
    TO authenticated
    USING (true);

CREATE POLICY "model_registry_service_role_all" ON model_registry
    FOR ALL
    TO service_role
    USING (true)
    WITH CHECK (true);

COMMENT ON TABLE model_registry IS
    'Registry of trained XGBoost models per region. Read-only for authenticated users; writes restricted to service_role.';
