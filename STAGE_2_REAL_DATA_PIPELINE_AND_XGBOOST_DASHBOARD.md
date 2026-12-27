# Stage 2: Complete Real Data Pipeline and XGBoost Dashboard Integration

Date: 2026-12-25  
References: `POWERCAST_AI_COMPLETE_TECHNICAL_AUDIT.md`, `STAGE_0_1_REPOSITORY_PREPARATION_AND_STABILIZATION.md`  
Repository Root: `D:\POWERCAST AI PROJECT\Powercast AI`

This document records the Stage 2 implementation connecting CSV validation, backend ingestion/persistence contracts, chronological historical retrieval, real regional XGBoost inference, FastAPI response contracts, and the Next.js dashboard flow without silent mock fallbacks.

---

## 1. What Was Implemented

- **Strict CSV validation & non-fabricating sanitization:** Enforced required columns (`timestamp`, `output_mw`), finite numeric checks (load and optional weather columns), UTC-normalized timestamp parsing, chronological sorting with warnings, explicit duplicate timestamp rejection, 15-minute gap detection, single-region consistency, UUID validation for optional `plant_id`, 25 MB upload limit, case-insensitive `.csv` check, and minimum 672-sample readiness reporting. Default ingestion does **not** silently interpolate or fabricate missing observations (`interpolate_gaps=False`).
- **Supabase persistence & historical retrieval fixes:**
  - `RealDataStore` now resolves the Supabase client dynamically (and supports isolated client injection for tests).
  - `store_csv_data()` validates ordering, duplicates, finite values, stores `interpolated=False` and optional `irradiance`, and writes `region_code` cleanly.
  - `get_latest_window()` fetches the **most recent `n_samples` chronologically ordered observations** for the requested `region_code` (and optional `plant_id`) without filtering by wall-clock `now()`, so historical datasets (e.g., 2024 CSVs) work properly.
  - `upload_data()` stores `uploads.region_code`, validates UUID `plant_id`, marks failed uploads with `status="failed"` if `forecast_data` insertion throws, and returns HTTP `503 database_unavailable` when Supabase is unconfigured.
  - Fixed `POST /api/v1/data/realtime` UUID foreign-key mismatch by passing `upload_id=None` instead of `"realtime_<device_id>"`.
  - Added an additive, unexecuted SQL migration (`20261225_stage2_forecast_data_constraints.sql`) documenting indexes and optional uniqueness constraints.
- **No silent mock fallbacks & strict API contracts:**
  - `GET /api/v1/forecast` and `POST /api/v1/forecast/predict` enforce `target="load"`, `horizon_hours` in `1..24` (96 × 15-min steps), exact regional model matching (404 when missing — never falls back to `SWISS_GRID`), structured errors (`400`/`404`/`422`/`503`/`500`), and prediction timestamps anchored to `latest_data_timestamp + 15 minutes`.
  - `GET /api/v1/forecast/all` returns the real load forecast under `load` and sets `solar`, `wind`, and `net_load` to `null` with an explicit `unsupported_targets` explanation instead of duplicating load forecasts.
  - `app/api/forecast/route.ts` forwards `regionCode`, `plantId`, `historicalData`, and `horizon` to FastAPI, propagates backend errors honestly, returns `503` when FastAPI is unreachable, and isolates simulated demo output behind explicit `demoMode: true`.
- **Dashboard, Data tab, and Forecasts tab integration:**
  - `DashboardTab` queries `/api/v1/forecast/regions`, adds a regional model selector, connects the primary button to `POST /api/v1/data` → `GET /api/v1/forecast`, surfaces clear progress/error/`database_unavailable` banners, provides an explicit secondary non-persisted **Run Direct XGBoost (No DB Persistence)** button for ≥ 672-row CSVs, separates **Launch Simulated Demo (Not XGBoost)** clearly, and removes the hardcoded `97.2%` accuracy KPI.
  - `DataTab` replaces simulated uploads and fake history rows with real `POST /api/v1/data`, `GET /api/v1/data`, and `DELETE /api/v1/data/{id}` calls plus real persistence summary cards.
  - `ForecastsTab` displays honest provenance banners (`XGBOOST · PERSISTED`, `XGBOOST · DIRECT CSV (NOT PERSISTED)`, `SIMULATED DEMO`), model name, region, timezone, latest data timestamp, history sample count, `24H` max real horizon (`06H`/`12H`/`24H`), and accurate **`Q10–Q90 (Nominal 90% Conformal)`** labeling matching the backend's `conformal_margins["q90"]` semantics (replacing the misleading `95%` label).
  - Updated `useModelStore` so `setActiveRegion()` no longer falsely sets `modelStatus='loaded'` before backend confirmation, and added `'invalid'` / `'unavailable'` states across `ActiveModelIndicator` and `SystemIntelligenceStatus`.

---

## 2. Exact Files Modified and Created

### Created in Stage 2 (3 files)
- `supabase/migrations/20261225_stage2_forecast_data_constraints.sql` — Additive migration documenting index & optional uniqueness guard (not executed against any external DB).
- `backend/tests/test_stage2_pipeline.py` — Focused backend validation, mocked-persistence, API contract, and real `.joblib.bak` XGBoost pipeline tests.
- `__tests__/forecast-integration.test.ts` — Focused frontend Jest tests (mocked `fetch`) for CSV validation, metrics, and error handling.

### Modified in Stage 2 (14 files)
- `backend/app/services/data_sanitizer.py`
- `backend/app/services/real_data_store.py`
- `backend/app/services/ml_inference.py`
- `backend/app/api/data.py`
- `backend/app/api/forecast.py`
- `app/api/forecast/route.ts`
- `lib/services/forecast-service.ts`
- `lib/store/model-store.ts`
- `lib/store/plant-session-store.ts`
- `lib/utils/csv-parser.ts`
- `components/dashboard/dashboard-tab.tsx`
- `components/data/data-tab.tsx`
- `components/forecasts/forecasts-tab.tsx`
- `components/layout/active-model-indicator.tsx`
- `components/dashboard/system-intelligence-status.tsx`

*(Total Stage 2 changes: 3 new + 15 modified files. Stage 1 files `model_registry.py`, `main.py`, `docker-compose.yml`, `backend/Dockerfile`, `test_health.py`, and `test_ml_stabilization.py` were retained intact.)*

---

## 3. How CSV Data Travels Through the Application

1. User configures plant metadata, chooses a grid region (`SOUTH_TN_TNEB` / `SWISS_GRID`), and selects a `.csv` file in `DashboardTab` or `DataTab`.
2. Client-side `parseCSV()` and `validateCSV()` trim/lowercase headers, check required columns (`timestamp`, `output_mw`), finite numeric load values, duplicate timestamps, 15-minute gaps, and ≥ 672-sample readiness.
3. **Primary persisted path:** `uploadCSVToBackend()` sends `multipart/form-data` (`file`, `region_code`, optional `plant_id`) to FastAPI `POST /api/v1/data`.
4. FastAPI validates file size (≤ 25 MB), extension (case-insensitive), UTF-8 decoding, `DataSanitizer` rules, single-region consistency, and optional UUID `plant_id`.
5. If Supabase is configured, FastAPI creates an `uploads` row (`status="processing"`), writes validated original rows (`interpolated=False`) in batches of 1,000 via `RealDataStore.store_csv_data()`, and updates `uploads` to `status="completed"` (or `"failed"` on insert error).
6. If Supabase is **not** configured, `POST /api/v1/data` returns HTTP `503 database_unavailable` (data validated, explicitly **not** persisted).
7. **Direct non-persisted path (explicit user action):** When a CSV has ≥ 672 valid rows and DB persistence is unavailable, the user can click **Run Direct XGBoost (No DB Persistence)**, sending rows through Next.js `POST /api/forecast` → FastAPI `POST /api/v1/forecast/predict` with `persisted=false`.

---

## 4. How Historical Observations Reach XGBoost

- **Persisted mode (`GET /api/v1/forecast`):** Calls `RealDataStore.get_latest_window(region_code, n_samples=672, plant_id=plant_id)`. It queries `forecast_data` ordered `timestamp DESC LIMIT 672`, reverses to chronological ascending order, validates timestamps, zero duplicates, and finite `output_mw`, reports any missing intervals without fabricating rows, and returns the exact 672-sample window plus `earliest_timestamp` and `latest_timestamp`.
- **Direct mode (`POST /api/v1/forecast/predict` with `historical_data`):** Validates inline records using `DataSanitizer(interpolate_gaps=False)`, sorts chronologically, rejects duplicates / non-finite / major gaps / < 672 samples, and takes the latest 672 observations.
- **Inference anchor:** `forecast_start` is computed as `latest_data_timestamp + 15 minutes` and passed into `MLInferenceService.predict_from_history()` → `_create_features_from_history()` (preserving the exact 21-feature order and timezone conversion) → `normalize_features()` (zero-centering constant training features with `std == 0.0`) → 96 horizon XGBoost estimators.

---

## 5. Which Regional Model Is Selected and Why

- Model selection is strictly driven by the requested `region_code` (from the UI selector or a consistent CSV `region_code` column).
- `SOUTH_TN_TNEB` loads `backend/app/models/xgboost_model_SOUTH_TN_TNEB.joblib.bak` (`Asia/Kolkata`, zero-std indices `[16, 17, 18, 19, 20]` zero-centered during normalization).
- `SWISS_GRID` loads `backend/app/models/xgboost_model.joblib.bak` (`Europe/Zurich`, default artifact).
- Unknown regions return HTTP `404 model_not_found` with `available_regions`; `SOUTH_TN_TNEB` **never** falls back to `SWISS_GRID`.

---

## 6. How Predictions Reach the Dashboard

- FastAPI returns `predictions` (96 items of `{timestamp, point, q10, q90}`) and `metadata` (`model_type`, `model_name`, `region_code`, `timezone`, `horizon_hours`, `interval_minutes`, `forecast_start`, `generated_at`, `confidence: 0.90`, `interval_label: "Q10-Q90 (nominal 90% conformal)"`, `data_source`, `source: "xgboost"`, `persisted`, `history_samples`, `latest_data_timestamp`).
- `lib/services/forecast-service.ts` normalizes points (`output_mw`, `q10`, `q50`, `q90`) without swallowing errors or returning mock fallbacks.
- `usePlantSessionStore` stores forecast points, metadata, and derived KPIs (without hardcoded `97.2%` accuracy or `95%` confidence).
- `ForecastsTab` renders the Recharts `ForecastChart` with honest provenance banners, 24h (`06H`/`12H`/`24H`) real horizon controls, and nominal **90% conformal Q10–Q90** labels.
  - **Interval semantics rationale:** Stored `training_config.json` records `coverage_90: 91.04`, `output.txt` records `q80` / `q90` / `q95` conformal margins, and `ml_inference.py` computes `point ± conformal_margins["q90"]` with `confidence: 0.90`. Therefore the displayed band retains the backend's documented **nominal 90% conformal** semantics (not 95% and not relabeled to 80%).

---

## 7. Tests Executed and Results

- **`python -m py_compile`** on `data_sanitizer.py`, `real_data_store.py`, `ml_inference.py`, `data.py`, `forecast.py`, and `test_stage2_pipeline.py`: **exit `0`**.
- **`python -m unittest -v backend.tests.test_ml_stabilization backend.tests.test_stage2_pipeline`**: **32/32 tests passed in 9.694s (`exit 0`)**.
  - Verified CSV validation (clean 672-row, missing columns, `NaN`/`inf`/non-numeric, duplicate timestamps, out-of-order sorting, minor gap preserved without fabrication, major gap rejection, region mismatch/mixed region rejection, UUID `plant_id` validation, `meets_min_history`).
  - Verified persistence & retrieval (historical 2024 window retrieved, region + plant isolation, insufficient history rejected, `database_unavailable` returned, duplicate DB rows flagged invalid).
  - Verified **real** regional XGBoost inference using actual `.joblib.bak` artifacts for both `SOUTH_TN_TNEB` and `SWISS_GRID` (96 steps, distinct regional outputs, June 2024 anchored timestamps, finite `q10 <= point <= q90`, zero-std indices `[16..20]` zero-centered).
  - Verified API contract checks: unsupported targets (`solar`) return `400`, unknown regions return `404`, missing DB returns `503` (no mock fallback), short inline history returns `400`, valid 672-row inline CSV triggers real `SOUTH_TN_TNEB` XGBoost (`persisted=false`), `/all` returns `load` + `null` for `solar`/`wind`/`net_load`.
- **Model artifact integrity:** SHA-256 hashes unchanged:
  - `xgboost_model.joblib.bak`: `504a3dfef8eec10f2ba696ec723a01e65ffeb816e43cccab789059dc45c385b6`
  - `xgboost_model_SOUTH_TN_TNEB.joblib.bak`: `f0be8a99bd87a42ca07e9db6b6be46a6a7f21fb75c13afeebfe380c25505c57a`
- **Git HEAD unchanged:** `a068ea5`.
- **Blocked checks (not fabricated):**
  - Frontend Jest (`__tests__/forecast-integration.test.ts`) and `tsc --noEmit` could not run locally because `node_modules` is not installed in the workspace.
  - Full FastAPI HTTP `TestClient` execution (`test_health.py`) remains blocked locally because system Python 3.10 lacks `slowapi`, `pydantic_settings`, and `pytest` (and `venv` points to missing `C:\Python314\python.exe`).

---

## 8. Which Tests Used Mocks

- **Mocked:**
  - `TestPersistenceMockedSupabase` and the persistence portion of `TestEndToEndPipelineRealXGBoost` use an isolated in-memory `FakeSupabaseClient` (no external Supabase database was contacted).
  - `_load_data_api_module()` supplies minimal `pydantic_settings` / `app.core.config` / `app.core.supabase` module stubs solely because `pydantic_settings` is absent in system Python 3.10.
  - `__tests__/forecast-integration.test.ts` mocks global `fetch` (and was not executed locally due to missing `node_modules`).
- **Real (NOT mocked):**
  - `MLInferenceService` loaded and executed the **real** `xgboost_model_SOUTH_TN_TNEB.joblib.bak` and `xgboost_model.joblib.bak` artifacts in both `test_ml_stabilization.py` and `test_stage2_pipeline.py` (`test_full_csv_to_mock_db_to_real_regional_xgboost` and `test_forecast_api_no_mock_fallback_and_unsupported_targets`).

---

## 9. Manual Configuration / Supabase Credentials Still Required

1. Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and (if needed for admin/server ops) `SUPABASE_SERVICE_ROLE_KEY` in `backend/.env` (and corresponding `NEXT_PUBLIC_SUPABASE_*` variables in `.env.local`).
2. Apply `supabase/migrations/001_initial_schema.sql`, `supabase/migrations/20260129_model_registry.sql`, and review/apply `supabase/migrations/20261225_stage2_forecast_data_constraints.sql` against your Supabase project (optionally enabling the commented uniqueness indexes after confirming no duplicate rows exist).
3. Restore/create a Python 3.10 virtualenv installing `backend/requirements.txt` (for `slowapi`, `pydantic_settings`, `pytest`) and run `pnpm install` / `npm install` to enable local Next.js build, `tsc --noEmit`, and Jest tests.
4. Set `NEXT_PUBLIC_API_URL` / `FASTAPI_BACKEND_URL` appropriately when running outside `localhost`.

---

## 10. Remaining Blockers

- **Live Supabase persistence unverified:** Because Supabase credentials are empty in `backend/.env`, real database insert/query persistence has **not** been executed against a live Supabase project (only against the isolated in-memory mock).
- **Live Next.js → FastAPI browser smoke test unverified:** `node_modules` is absent and local `venv` is broken, so neither the Next.js dev server nor the full `uvicorn` server (requiring `slowapi` and `pydantic_settings`) could be booted end-to-end here.
- **Historical dataset length:** Bundled demo CSVs under `public/demo-data/` contain only 48 rows (12 hours), whereas XGBoost requires **672** 15-minute observations (1 week). Users testing real XGBoost inference need to upload ≥ 672 rows of 15-minute load data (never silently fabricated).
- **Single-target model scope:** Only regional **load** XGBoost models exist; `solar`, `wind`, and `net_load` remain explicitly reported as unsupported.
- **Deferred to later stages:** Model training reproducibility & real weather feature wiring (Stage 3), remaining command-center/plants/optimize mock UI (Stage 4), JWT auth / strict RLS / CORS hardening (Stage 5), and Git layout flattening cleanup + lockfile consolidation (Stage 6).
