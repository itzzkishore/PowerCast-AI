-- ============================================================
-- Powercast AI — Initial Database Schema
-- India / Tamil Nadu (TNEB) Power Grid Forecasting Platform
-- ============================================================
-- Run via: supabase db push  OR  psql -f 001_initial_schema.sql
-- ============================================================

-- Enable UUID generation
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================================
-- 1. PLANTS TABLE
-- Power plants / generation units managed by the user
-- ============================================================
CREATE TABLE IF NOT EXISTS plants (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id         TEXT NOT NULL DEFAULT 'demo-user',  -- Future: FK to auth.users(id)
    name            TEXT NOT NULL,
    type            TEXT NOT NULL CHECK (type IN ('solar', 'wind', 'hydro', 'thermal', 'nuclear')),
    capacity_mw     NUMERIC(10, 2) NOT NULL CHECK (capacity_mw > 0),
    current_output_mw NUMERIC(10, 2) DEFAULT 0 CHECK (current_output_mw >= 0),
    status          TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'offline', 'maintenance')),
    location        TEXT,                          -- e.g. "Tuticorin, Tamil Nadu"
    region_code     TEXT DEFAULT 'SOUTH_TN_TNEB', -- Grid region this plant belongs to
    efficiency_pct  NUMERIC(5, 2) CHECK (efficiency_pct BETWEEN 0 AND 100),
    metadata        JSONB DEFAULT '{}',
    created_at      TIMESTAMPTZ DEFAULT NOW(),
    updated_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_plants_user_id ON plants(user_id);
CREATE INDEX IF NOT EXISTS idx_plants_type ON plants(type);
CREATE INDEX IF NOT EXISTS idx_plants_region ON plants(region_code);

CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS plants_updated_at ON plants;
CREATE TRIGGER plants_updated_at
    BEFORE UPDATE ON plants
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();


-- ============================================================
-- 2. UPLOADS TABLE
-- CSV file upload records and processing status
-- ============================================================
CREATE TABLE IF NOT EXISTS uploads (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id         TEXT NOT NULL DEFAULT 'demo-user',
    plant_id        UUID REFERENCES plants(id) ON DELETE SET NULL,
    filename        TEXT NOT NULL,
    file_size       BIGINT NOT NULL,
    rows_count      INTEGER DEFAULT 0,
    region_code     TEXT DEFAULT 'SOUTH_TN_TNEB',
    status          TEXT NOT NULL DEFAULT 'processing'
                        CHECK (status IN ('processing', 'completed', 'failed')),
    error_message   TEXT,
    metadata        JSONB DEFAULT '{}',
    uploaded_at     TIMESTAMPTZ DEFAULT NOW(),
    processed_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_uploads_user_id ON uploads(user_id);
CREATE INDEX IF NOT EXISTS idx_uploads_plant_id ON uploads(plant_id);
CREATE INDEX IF NOT EXISTS idx_uploads_status ON uploads(status);
CREATE INDEX IF NOT EXISTS idx_uploads_region ON uploads(region_code);


-- ============================================================
-- 3. FORECAST_DATA TABLE
-- Historical timeseries + real-time data for ML inference
-- ============================================================
CREATE TABLE IF NOT EXISTS forecast_data (
    id              BIGSERIAL PRIMARY KEY,
    upload_id       UUID REFERENCES uploads(id) ON DELETE CASCADE,
    plant_id        TEXT,
    region_code     TEXT NOT NULL DEFAULT 'SOUTH_TN_TNEB',
    timestamp       TIMESTAMPTZ NOT NULL,
    output_mw       NUMERIC(12, 3) NOT NULL,
    temperature     NUMERIC(6, 2),
    humidity        NUMERIC(6, 2),
    wind_speed      NUMERIC(6, 2),
    cloud_cover     NUMERIC(6, 2),
    irradiance      NUMERIC(8, 2),
    interpolated    BOOLEAN DEFAULT FALSE,
    created_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_forecast_data_region_time
    ON forecast_data(region_code, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_forecast_data_plant_time
    ON forecast_data(plant_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_forecast_data_upload
    ON forecast_data(upload_id);


-- ============================================================
-- 4. OPTIMIZATION_SUGGESTIONS TABLE
-- ============================================================
CREATE TABLE IF NOT EXISTS optimization_suggestions (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id         TEXT NOT NULL DEFAULT 'demo-user',
    type            TEXT NOT NULL CHECK (type IN ('dispatch', 'maintenance', 'cost', 'efficiency')),
    priority        TEXT NOT NULL CHECK (priority IN ('high', 'medium', 'low')),
    title           TEXT NOT NULL,
    description     TEXT NOT NULL,
    impact_metric   TEXT,
    impact_value    TEXT,
    confidence      NUMERIC(5, 2) CHECK (confidence BETWEEN 0 AND 100),
    affected_plant_ids TEXT[] DEFAULT '{}',
    status          TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'applied', 'dismissed')),
    metadata        JSONB DEFAULT '{}',
    created_at      TIMESTAMPTZ DEFAULT NOW(),
    applied_at      TIMESTAMPTZ,
    dismissed_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_suggestions_user_id ON optimization_suggestions(user_id);
CREATE INDEX IF NOT EXISTS idx_suggestions_status ON optimization_suggestions(status);
CREATE INDEX IF NOT EXISTS idx_suggestions_priority ON optimization_suggestions(priority);
CREATE INDEX IF NOT EXISTS idx_suggestions_created ON optimization_suggestions(created_at DESC);


-- ============================================================
-- 5. PLANT_METRICS TABLE (Real-time telemetry from SCADA/ESP32)
-- ============================================================
CREATE TABLE IF NOT EXISTS plant_metrics (
    id              BIGSERIAL PRIMARY KEY,
    plant_id        UUID REFERENCES plants(id) ON DELETE CASCADE,
    device_id       TEXT,
    timestamp       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    output_mw       NUMERIC(10, 3),
    voltage_kv      NUMERIC(8, 3),
    frequency_hz    NUMERIC(6, 3),
    temperature     NUMERIC(6, 2),
    humidity        NUMERIC(6, 2),
    raw_data        JSONB DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_plant_metrics_plant_time
    ON plant_metrics(plant_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_plant_metrics_device
    ON plant_metrics(device_id, timestamp DESC);


-- ============================================================
-- 6. SAMPLE DATA: Default Tamil Nadu / TNEB Plants
-- ============================================================
INSERT INTO plants (name, type, capacity_mw, current_output_mw, status, location, region_code, efficiency_pct)
SELECT * FROM (VALUES
    ('TTPS (Tuticorin Thermal)', 'thermal', 1050.0, 840.0, 'online', 'Tuticorin, Tamil Nadu', 'SOUTH_TN_TNEB', 80.0),
    ('Mettur Hydro', 'hydro', 840.0, 620.0, 'online', 'Salem District, Tamil Nadu', 'SOUTH_TN_TNEB', 74.0),
    ('Kudankulam Nuclear', 'nuclear', 2000.0, 1700.0, 'online', 'Tirunelveli District, Tamil Nadu', 'SOUTH_TN_TNEB', 85.0),
    ('Muppandal Wind Farm', 'wind', 1500.0, 800.0, 'online', 'Kanyakumari, Tamil Nadu', 'SOUTH_TN_TNEB', 53.0),
    ('Sivaganga Solar Park', 'solar', 500.0, 350.0, 'online', 'Sivaganga, Tamil Nadu', 'SOUTH_TN_TNEB', 70.0),
    ('Ramnathapuram Wind Cluster', 'wind', 2000.0, 1200.0, 'online', 'Ramnathapuram, Tamil Nadu', 'SOUTH_TN_TNEB', 60.0),
    ('Kamuthi Solar Power', 'solar', 648.0, 420.0, 'online', 'Kamuthi, Tamil Nadu', 'SOUTH_TN_TNEB', 65.0)
) AS v(name, type, capacity_mw, current_output_mw, status, location, region_code, efficiency_pct)
WHERE NOT EXISTS (SELECT 1 FROM plants LIMIT 1);


-- ============================================================
-- 7. ROW LEVEL SECURITY — Demo Mode (permissive)
-- TODO: Replace with JWT policies when Supabase Auth is enabled:
--   CREATE POLICY "user_owns" ON plants FOR ALL USING (user_id = auth.uid()::text);
-- ============================================================

ALTER TABLE plants ENABLE ROW LEVEL SECURITY;
ALTER TABLE uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE forecast_data ENABLE ROW LEVEL SECURITY;
ALTER TABLE optimization_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE plant_metrics ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "allow_all_demo" ON plants;
DROP POLICY IF EXISTS "allow_all_demo" ON uploads;
DROP POLICY IF EXISTS "allow_all_demo" ON forecast_data;
DROP POLICY IF EXISTS "allow_all_demo" ON optimization_suggestions;
DROP POLICY IF EXISTS "allow_all_demo" ON plant_metrics;

CREATE POLICY "allow_all_demo" ON plants FOR ALL USING (true);
CREATE POLICY "allow_all_demo" ON uploads FOR ALL USING (true);
CREATE POLICY "allow_all_demo" ON forecast_data FOR ALL USING (true);
CREATE POLICY "allow_all_demo" ON optimization_suggestions FOR ALL USING (true);
CREATE POLICY "allow_all_demo" ON plant_metrics FOR ALL USING (true);
