# Stage 0 + Stage 1: Safe Repository Preparation and Backend/ML Stabilization

Date: 2026-12-25  
Baseline: `POWERCAST_AI_COMPLETE_TECHNICAL_AUDIT.md`  
Repository Root: `D:\POWERCAST AI PROJECT\Powercast AI`

This document records the Stage 0 repository protection checks and Stage 1 backend/ML stabilization changes completed without modifying frontend features, Supabase auth/RLS migrations, database schema, model artifacts, lockfiles, or Git history.

---

## 1. Repository Safety Assessment

- **Git state:** `HEAD` is `a068ea5` (local only — no Git remote is configured). Before changes, `git status` reported `D: 167` (all tracked paths nested under `POWERCAST AI/`) and `??: 160` (flattened copies at repo root plus 11 untracked additions).
- **Ignored entries:** `.env.local`, `.env.local.example`, `.next/`, `backend/.env`, `backend/.env.example`, `__pycache__/`, `next-env.d.ts`, `venv/`.
- **Deleted-path / untracked-replacement investigation:** The repository previously stored project files under a `POWERCAST AI/` subdirectory, which was later flattened to the root without `git mv`.
  - **119** root files are byte-identical to their `HEAD:POWERCAST AI/...` blobs.
  - **46** root files differ from `HEAD` (real subsequent edits, including `backend/app/main.py`, `package.json`, `tsconfig.json`, `AGENTS.md`, `app/api/chat/route.ts`, and UI components).
  - **2** missing tracked paths (`xgboost_model.joblib`, `xgboost_model_SOUTH_TN_TNEB.joblib`) are Git LFS pointers in `HEAD`, and the local `.joblib.bak` files match their LFS SHA-256 digests and sizes byte-for-byte:
    - `xgboost_model.joblib.bak`: `504a3dfef8eec10f2ba696ec723a01e65ffeb816e43cccab789059dc45c385b6` (120,874,608 bytes)
    - `xgboost_model_SOUTH_TN_TNEB.joblib.bak`: `f0be8a99bd87a42ca07e9db6b6be46a6a7f21fb75c13afeebfe380c25505c57a` (82,759,123 bytes)
  - **11** untracked items not in `HEAD`: the PRD PDF (Unicode dash path), `POWERCAST_AI_COMPLETE_TECHNICAL_AUDIT.md`, both `.joblib.bak` files, `project_structure.txt`, `fix_classes.py`, `fix_duplicates.py`, `fix_industrial_bugs.py`, `fix_lints.py`, `fix_rounded.py`, and `test_regions.py`.
- **Environment note:** Local `venv\Scripts\python.exe` points to missing `C:\Python314\python.exe`. System Python `3.10.11` has `xgboost 3.2.0`, `joblib 1.6.0`, `numpy 2.2.6`, `pandas 2.3.3`, `scikit-learn 1.7.2`, `fastapi 0.162.5`, `pydantic 2.14.4`, and `httpx 0.28.1`, but lacks `pytest`, `pydantic_settings`, and `slowapi`.
- **Env file check (key names and state only, no values printed):** `backend/.env` has `OPENWEATHER_API_KEY`, `GROQ_API_KEY`, `GROQ_MODEL`, `ENVIRONMENT`, `DEBUG`, and `LOG_LEVEL` set; `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are empty.
- **Backup strategy executed:** Full copy (excluding `venv/`, `node_modules/`, `.next/`, `.git/`, `__pycache__/`) saved outside the repository at:
  - `D:\POWERCAST AI PROJECT\Powercast AI_stage0_backup_2026-12-25`
  - **165 files (197.53 MB)**, `robocopy` exit code `1` (success), both `.joblib.bak` SHA-256 hashes verified identical to originals.
- **Git diff limitation:** Because current working files are untracked, `git diff` cannot show edits. All Stage 1 changes were diff-checked directly against the Stage 0 backup directory.

---

## 2. Files Changed and Reasons

| File | Action | Reason |
|---|---|---|
| `backend/app/services/model_registry.py` | Modified | Discover `.joblib` and `.joblib.bak` (preferring `.joblib`), add artifact validation, track discovery/load errors and warnings, reject invalid artifacts on load/register, add `reset_model_registry()`. |
| `backend/app/services/ml_inference.py` | Modified | Add `normalize_features()` with zero-std zero-centering and finite/shape validation, validate predictions and conformal margins (`q80`/`q90`/`q95` and `q10 <= point <= q90`), validate history input, expose richer model health/error state. |
| `backend/app/main.py` | Modified | Add `build_health_report()` and update `/health` (and startup DB log) to distinguish API, model, database, inference, and external service states and report `degraded` when core dependencies are missing. |
| `backend/app/api/forecast.py` | Modified | Surface `discovery_errors` and `load_errors` in `/api/v1/forecast/regions` and make `/api/v1/forecast/health` distinguish discovered vs loaded regions and database configuration state. |
| `docker-compose.yml` | Modified | Forward `SUPABASE_ANON_KEY`, `GROQ_MODEL`, `INDIA_GRID_API_KEY`, `ENVIRONMENT`, `DEBUG`, and `LOG_LEVEL` to backend using `${VAR:-...}` defaults without inventing credentials. |
| `backend/Dockerfile` | Modified | Change `mkdir -p app/models/ml/outputs` to `mkdir -p app/models` to match `ModelRegistry`'s `_MODELS_DIR` (`/app/app/models`). |
| `backend/tests/test_health.py` | Modified | Replace unconditional `"healthy"` expectation with assertions for distinct dependency states and degraded health reports. |
| `backend/tests/test_ml_stabilization.py` | Added | Focused `unittest`- and `pytest`-compatible suite covering discovery, validation, zero-std normalization, feature/history checks, real `.joblib.bak` inference shapes/intervals, and degraded health states. |

---

## 3. Technical Fixes Implemented

### A. XGBoost Model Registry (`backend/app/services/model_registry.py`)

- Added `extract_region_code()` to support both canonical `.joblib` and existing `.joblib.bak` names without renaming or overwriting original artifacts:
  - `xgboost_model.joblib` / `xgboost_model.joblib.bak` → `SWISS_GRID` (default model)
  - `xgboost_model_{REGION}.joblib` / `xgboost_model_{REGION}.joblib.bak` → `{REGION}`
- Canonical `.joblib` files take precedence over `.joblib.bak` when both exist for the same region.
- `ModelMetadata.to_dict()` and `get_status()` expose `is_default`, `is_backup_filename`, `artifact_path`, `load_error`, and `warnings`.
- Malformed JSON training configs, empty model files, and unrecognized filenames are recorded in `get_discovery_errors()` instead of failing silently or crashing startup.
- Added `reset_model_registry()` for isolated testing.

### B. Artifact Validation (`validate_model_artifact`)

- Validates:
  - Artifact is a `dict`.
  - Optional `output_horizon == 96`.
  - `models` is a sequence of length `96`.
  - Every estimator has callable `predict()`, and if `n_features_in_` is present, equals `21`.
  - `feature_means` and `feature_stds` exist, convert to numeric 1D arrays of shape `(21,)`, contain only finite values, and `feature_stds` has no negative values.
  - `conformal_margins` is a `dict` containing `q80`, `q90`, and `q95`, each numeric 1D shape `(96,)`, finite, and non-negative.
  - Finite 96-output smoke prediction using a centered zero vector `(1, 21)`.
- Invalid or incompatible artifacts are rejected in both `_load_model()` (not cached, status `"invalid"`, error recorded in `get_load_errors()`) and `register_model()` (raises `ValueError`).

### C. Zero-Standard-Deviation & Normalization Reliability (`normalize_features`)

- Read-only inspection of both `.joblib.bak` artifacts confirmed:
  - **Both** artifacts have constant training weather placeholder means `[15.0, 50.0, 30.0, 5.0, 7.5]` at feature indices `16–20`.
  - **None** of the 96 trees in either artifact split on `f16`–`f20` (`total_used=16`, `weather_feats_used=[]`, `max|p_zero - p_large| = 0.0`, `max|p_zero - p_nan| = 0.0`).
  - `SOUTH_TN_TNEB` stores exact `0.0` standard deviations at indices `16–20`; `SWISS_GRID` already stores `1e-8` in its saved artifact.
- Strategy implemented:
  - Do **not** divide by `0.0` or substitute an arbitrary tiny epsilon (which turns inference drift into `±1e9` outliers).
  - For columns where `std > 0.0`, compute standard `(X - mean) / std`.
  - For columns where `std == 0.0` (constant training features), set `X_norm[:, idx] = 0.0` (the exact centered training value) and log a warning recording the affected indices via `inspect_zero_variance_features()`.
  - Reject non-numeric values, wrong shapes, negative stds, and `NaN`/`inf` in input features, normalization parameters, or `X_norm` with `ValueError`.

### D. Inference Reliability (`backend/app/services/ml_inference.py`)

- `predict()` re-validates artifact structure and margins before inference, validates normalized features via `normalize_features()`, verifies 96 finite point predictions, verifies finite non-negative `q80`/`q90`/`q95` arrays, verifies `q10 <= point <= q90`, and preserves the existing 15-minute / 24-hour output contract (`timestamp`, `point`, `q10`, `q90`, `metadata`).
- `predict_from_history()` validates at least `672` finite numeric load samples and preserves `ValueError` for invalid inputs vs `RuntimeError` for internal model failures.
- `_model_not_found_response()` distinguishes `"model_invalid"` (with `load_error`) from `"training_required"`.
- `health_check()` reports `model_available`, `model_loaded`, `inference_available`, `artifact_path`, `is_backup_filename`, `load_error`, and `warnings`.

### E. Backend Health and Status (`backend/app/main.py`, `backend/app/api/forecast.py`)

- Added `build_health_report()` to report distinct component states without contacting external services:
  - `api_operational`: `True`
  - `model_loaded`: boolean from default ML service health
  - `database_connected`: `False` when Supabase is unconfigured; `None` (status `"configured_unverified"`) when credentials exist without a live connectivity check
  - `forecast_inference_available`: matches validated `model_loaded`
  - `external_services`: distinguishes `unavailable`, `configured_unverified` (OpenWeather / Groq), and `placeholder_simulated` (India Grid API)
  - `degraded_reasons`: explicit list of missing/failing dependencies
  - Overall `status` is `"degraded"` whenever `degraded_reasons` is non-empty, and `"healthy"` only when all core dependencies are ready with no discovery errors.
- Updated startup log in `lifespan()` to log `"SUPABASE (configured, unverified)"` vs `"IN-MEMORY MOCK (unconfigured)"`.
- Updated `GET /api/v1/forecast/regions` to include `discovery_errors` and `load_errors`, and `GET /api/v1/forecast/health` to distinguish discovered vs loaded regions and database configuration state.

### F. Deployment Configuration (`docker-compose.yml`, `backend/Dockerfile`)

- Forwarded `SUPABASE_ANON_KEY` (required by `settings.use_supabase`) plus existing backend config keys (`GROQ_MODEL`, `INDIA_GRID_API_KEY`, `ENVIRONMENT`, `DEBUG`, `LOG_LEVEL`) in `docker-compose.yml` with `${VAR:-...}` defaults and no invented credentials.
- Fixed `backend/Dockerfile` to run `mkdir -p app/models` instead of `mkdir -p app/models/ml/outputs`, matching `ModelRegistry`'s `_MODELS_DIR` (`/app/app/models`).

---

## 4. Tests Executed and Results

- **Syntax check (`python -m py_compile`)** on `model_registry.py`, `ml_inference.py`, `main.py`, `forecast.py`, `test_health.py`, and `test_ml_stabilization.py`: **exit `0`**.
- **Focused unit and real-artifact suite (`python -m unittest -v backend.tests.test_ml_stabilization`)**: **17/17 tests passed in 6.279s**, covering:
  - `.joblib` / `.joblib.bak` filename parsing and canonical priority
  - Discovery of both real `SWISS_GRID` and `SOUTH_TN_TNEB` `.joblib.bak` artifacts
  - Discovery error tracking for empty files and invalid JSON configs
  - Rejection of invalid artifacts on `_load_model()` and `register_model()`
  - Validation of model count, feature count, means/stds, conformal margins, `output_horizon`, and non-finite predictions
  - Zero-std zero-centering and rejection of invalid/non-finite features and history
  - Degraded ML health for missing region
  - Real end-to-end 96-step, 15-min, 24h prediction and interval checks on both `SWISS_GRID` (`zero_std_feature_indices=[]`) and `SOUTH_TN_TNEB` (`zero_std_feature_indices=[16, 17, 18, 19, 20]`)
  - `build_health_report` logic for missing model, unconfigured DB, and ready core dependencies (extracted via AST because `slowapi`/`pydantic_settings` are absent locally)
- **YAML parse check on `docker-compose.yml`**: **valid YAML**; confirmed all 10 backend environment keys (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GROQ_API_KEY`, `GROQ_MODEL`, `OPENWEATHER_API_KEY`, `INDIA_GRID_API_KEY`, `ENVIRONMENT`, `DEBUG`, `LOG_LEVEL`).
- **Blocked checks (not fabricated):**
  - `pytest` is not installed in system Python 3.10.
  - Direct import/execution of `backend/tests/test_health.py` via FastAPI `TestClient` failed with `ModuleNotFoundError: No module named 'slowapi'` (`pydantic_settings` is also missing in system Python 3.10, and the repo `venv` points to a missing `C:\Python314\python.exe`).

---

## 5. Remaining Issues

- **Git layout discrepancy:** `POWERCAST AI/` deleted vs root untracked state was preserved and not repaired.
- **Python environment:** `venv` is broken and system Python lacks `pytest`, `pydantic_settings`, and `slowapi`. Full FastAPI endpoint tests cannot run locally until a working virtualenv is created/restored.
- **Default artifact tiny stds:** `SWISS_GRID` (`xgboost_model.joblib.bak`) stores `1e-8` (not `0.0`) at indices `16–20`; left untouched since existing artifacts must not be modified and those features are unused by all 96 trees.
- **XGBoost version warning:** Loading the `.joblib.bak` artifacts under `xgboost 3.2.0` still emits a serialization compatibility `UserWarning`.
- **Stage 2–5 items intentionally untouched:** `POST /api/v1/forecast/predict` mock fallback, `/api/v1/forecast/all` reusing one load forecast, Supabase config/schema/RLS/auth, synthetic weather generation in `_create_features_from_history`, frontend data paths, `backend/app/core/config.py`'s legacy `model_path` default, and `NEXT_PUBLIC_API_URL=http://localhost:8000` (valid for host browser, not container-to-container SSR).

---

## 6. Decisions Requiring Input

1. **Git layout repair:** Leave the `POWERCAST AI/` → root discrepancy as-is for now, or plan a dedicated Git cleanup step before committing Stage 1 changes?
2. **Python environment:** Recreate the local `venv` with Python 3.10 and install `backend/requirements.txt` so `test_health.py` and the full FastAPI app can run locally?
3. **Artifact naming:** Keep `.joblib.bak` filenames supported long-term, or later promote/copy them to canonical `.joblib` names (with matching LFS tracking)?
4. **Stage 2 readiness:** Confirm the target database/auth setup (configuring Supabase credentials vs keeping a local store) and whether `POST /api/v1/forecast/predict` should return explicit errors instead of mock fallbacks.

---

## 7. Confirmation of Scope and Integrity

Direct comparison of the working tree against `D:\POWERCAST AI PROJECT\Powercast AI_stage0_backup_2026-12-25` confirmed:

- **Added (1):** `backend\tests\test_ml_stabilization.py`
- **Modified (7):** `backend\app\api\forecast.py`, `backend\app\main.py`, `backend\app\services\ml_inference.py`, `backend\app\services\model_registry.py`, `backend\Dockerfile`, `backend\tests\test_health.py`, `docker-compose.yml`
- **Removed (0)**
- **Unchanged:** Both `.joblib.bak` model artifacts (SHA-256 verified identical), all frontend files, Supabase migrations, mock-data modules, lockfiles, `backend/requirements.txt`, and Git history (`HEAD` remains `a068ea5`; status changed solely from `D: 167, ??: 160` to `D: 167, ??: 161` prior to creating this stage report markdown file).
