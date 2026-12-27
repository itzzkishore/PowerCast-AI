# Stage 2.1: Final Runtime Verification

Date: 2026-12-25  
References: `POWERCAST_AI_COMPLETE_TECHNICAL_AUDIT.md`, `STAGE_0_1_REPOSITORY_PREPARATION_AND_STABILIZATION.md`, `STAGE_2_REAL_DATA_PIPELINE_AND_XGBOOST_DASHBOARD.md`  
Repository Root: `D:\POWERCAST AI PROJECT\Powercast AI`

---

## 1. Environment Findings & Commands Executed

### Available Tools
- **Node.js:** `v24.18.0` (`npm.cmd` `11.16.0`, `corepack.cmd` `0.35.0`; `npm.ps1` blocked by PowerShell execution policy, so `npm.cmd` / `npx.cmd` were used without changing policy). `pnpm` is not installed globally.
- **Python:** `Python 3.10.11` (`C:\Users\itzzk\AppData\Local\Programs\Python\Python310\python.exe`). Existing repo `venv/` points to a missing `C:\Python314\python.exe` from an earlier machine path and was preserved untouched.
- **Local CSV datasets:** All 5 CSVs under `public/demo-data/` contain 48 data rows (49 lines = 12 hours). No ≥672-row real historical dataset exists in the repository; all 672-row inference checks used a **clearly labeled synthetic test fixture**.

### Commands Executed
1. **Frontend dependencies (no manifest/lockfile edits):**
   - `npm.cmd ci --no-audit --no-fund` → **FAILED (`exit 1`)**: `ERESOLVE` peer conflict (`react@19.2.0` vs `@testing-library/react@14.3.1` requiring `react@^18.0.0`).
   - `npm.cmd ci --legacy-peer-deps --no-audit --no-fund` → **PASSED (`exit 0`)**: installed 713 packages using `package-lock.json`. *(Security warning printed by npm: `next@15.1.0` CVE-2025-66478; not upgraded per scope restriction.)*
2. **Backend Python 3.10 environment (outside repo to preserve old `venv/` and keep Git clean):**
   - `python -m venv "D:\POWERCAST AI PROJECT\venv_py310"` + `pip install -r backend\requirements.txt` → **FAILED (`exit 1`)**: PyPI `ReadTimeoutError` / `sqlalchemy` resolution failure on `pip 23.0.1` + Python `3.10.11`.
   - `python -m venv --system-site-packages "D:\POWERCAST AI PROJECT\venv_py310_sys"` + installed missing packages (`pydantic-settings==2.7.0`, `slowapi==0.1.9`, `pytest`, `pytest-asyncio`, `uvicorn==0.32.0`, `python-multipart==0.0.12`, `openai>=1.0.0`, `supabase>=2.10.0`) → **PASSED (`exit 0`)**. *(Note: unrelated system package `mlflow-skinny` warned about `python-multipart 0.0.12`.)*
   - Note on `supabase` namespace shadowing: running `pytest` from repo root caused `import supabase` to shadow on the local `supabase/` SQL migrations directory; running from `backend/` revealed the `supabase` PyPI package was missing until installed above.
3. **Validation commands:**
   - `npx.cmd jest --ci --watchAll=false`
   - `npx.cmd tsc --noEmit`
   - `npm.cmd run build`
   - `python -m unittest -v backend.tests.test_ml_stabilization backend.tests.test_stage2_pipeline`
   - `Push-Location backend; & "D:\POWERCAST AI PROJECT\venv_py310_sys\Scripts\python.exe" -m pytest -v tests/test_health.py tests/test_ml_stabilization.py tests/test_stage2_pipeline.py`
4. **Live server startup & HTTP verification:**
   - Backend: `uvicorn app.main:app --host 127.0.0.1 --port 8000` (inside `backend/`)
   - Frontend: `npm.cmd run start -- -p 3000 -H 127.0.0.1`
   - Python `httpx` live verification script executing 14 HTTP checks across both servers, followed by clean shutdown of both daemon tasks (ports `8000` and `3000` confirmed released).

---

## 2. Checks Passed and Failed

| Check | Result | Details |
|---|---|---|
| `npm.cmd ci` (strict peer deps) | **FAIL** | Pre-existing `react@19.2.0` vs `@testing-library/react@14.3.1` (`^18.0.0`) peer conflict |
| `npm.cmd ci --legacy-peer-deps` | **PASS** | 713 packages installed from `package-lock.json` (`exit 0`) |
| `pip install -r backend\requirements.txt` (isolated venv) | **FAIL** | `ReadTimeoutError` / `sqlalchemy` version lookup failure |
| Missing backend runtime packages in `venv_py310_sys` | **PASS** | `pydantic-settings`, `slowapi`, `pytest`, `pytest-asyncio`, `uvicorn`, `python-multipart`, `openai`, `supabase-2.33.0` installed (`exit 0`) |
| `pytest` (before `slowapi` fix) | **FAIL** | `tests/test_health.py` returned HTTP `500` on every request (`ValueError: no granularity matched for s` from `"100/60s"`) |
| `pytest` (after `slowapi` fix, run in `backend/`) | **PASS** | **40/40 passed** (`exit 0`) in 15.32s, including real FastAPI `TestClient` tests in `test_health.py` |
| `unittest` (with new strict 672-window tests) | **PASS** | **35/35 passed** (`exit 0`) in 13.46s |
| `npx.cmd jest --ci --watchAll=false` | **PARTIAL FAIL** | `__tests__/forecast-integration.test.ts`: **6/6 PASS**. Pre-existing `__tests__/layout.test.tsx`: **FAIL** (`POWERCAST <span>AI</span>` splits text across elements + `fetch` undefined in jsdom). `exit 1`. |
| `npx.cmd tsc --noEmit` | **FAIL (pre-existing only)** | **0 errors** in all Stage 2 files. `exit 2` due to pre-existing errors in unrelated legacy files (`multi-plant-chart.tsx`, `dispatch-tab.tsx`, legacy `components/forecasts-tab.tsx`, `kpi-grid.tsx`, `portfolio-chart.tsx`, `scenarios-tab.tsx`, `sidebar-config.tsx`, `skeleton.tsx`, `lib/gemini.ts`, `use-forecasts.ts`, `use-optimization.ts`, `use-plants.ts`). |
| `npm.cmd run build` | **PASS** | Next.js `15.1.0` production build succeeded (`exit 0`, noting `next.config.mjs` skips TS validation during build) |
| Live HTTP end-to-end verification script | **PASS** | **14/14 checks passed** (`exit 0`) |

---

## 3. Can Frontend and Backend Run Together?

**Yes.** Both the FastAPI backend (`uvicorn app.main:app --host 127.0.0.1 --port 8000`) and Next.js production server (`npm.cmd run start -- -p 3000 -H 127.0.0.1`) started cleanly, communicated over HTTP, and reported honest dependency health:
- `GET http://127.0.0.1:8000/health` → HTTP `200`, `status="degraded"`, `model_loaded=true`, `database_connected=false`, `degraded_reasons=["supabase_database_not_configured"]`
- `GET http://127.0.0.1:3000/` → HTTP `200` (`text/html; charset=utf-8`, 32,144 bytes)
- `GET http://127.0.0.1:3000/api/forecast` → HTTP `200`, `status="degraded"`, `backend="degraded"`

---

## 4. Direct CSV-to-XGBoost-to-Dashboard Workflow Verification

**Verified over live HTTP using a synthetic 672-row 15-minute test fixture** (clearly **not** a real historical dataset; no ≥672-row CSV exists in the repo):

- `POST /api/v1/data/validate` (672 valid rows) → HTTP `200`, `valid=true`, `meets_min_history=true`
- `POST /api/v1/data/validate` (duplicate timestamp) → HTTP `200`, `valid=false`
- `POST /api/v1/data` (no Supabase configured) → HTTP `503`, `error="database_unavailable"`
- `GET /api/v1/forecast?target=solar` → HTTP `400`, `error="unsupported_target"`
- `POST http://127.0.0.1:3000/api/forecast` → FastAPI → **real `SOUTH_TN_TNEB` XGBoost `.joblib.bak`**:
  - HTTP `200`, **96 finite predictions**, `region_code="SOUTH_TN_TNEB"`, `timezone="Asia/Kolkata"`, `first_ts="2024-06-08T05:30:00+05:30"`, `mean=10549.9 MW`, `source="xgboost"`, `persisted=false`, all `q10 <= output_mw <= q90`
- `POST http://127.0.0.1:3000/api/forecast` → FastAPI → **real `SWISS_GRID` XGBoost `.joblib.bak`**:
  - HTTP `200`, **96 finite predictions**, `region_code="SWISS_GRID"`, `timezone="Europe/Zurich"`, `first_ts="2024-06-08T02:00:00+02:00"`, `mean=6240.1 MW`, `source="xgboost"`, `persisted=false`, distinct from `SOUTH_TN_TNEB`, all `q10 <= output_mw <= q90`
- Strict negative/rejection checks over live Next.js proxy (zero silent mock fallback):
  - Gapped 672-row CSV → HTTP `422`, `error="incomplete_window"`, `source="unavailable"`
  - Duplicate timestamp in 672-row CSV → HTTP `422`, `error="invalid_historical_data"`, `source="unavailable"`
  - Unknown region (`NONEXISTENT_GRID`) → HTTP `404`, `error="model_not_found"`, `source="unavailable"`
  - No DB & no inline history → HTTP `503`, `error="database_unavailable"`, `source="unavailable"`

*Note: Interactive browser click-through (uploading via the browser file picker and visually inspecting the rendered Recharts canvas) was NOT executed in a browser; HTTP rendering (`GET /` 200), production build, Jest unit tests, and the full Next.js `/api/forecast` → FastAPI → XGBoost HTTP path were verified.*

---

## 5. Live Database Persistence Status

**Remains blocked.** `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are empty in `backend/.env`. No external database was contacted, and live Supabase persistence has **not** been tested. Both `POST /api/v1/data` and DB-backed `POST /api/forecast` correctly return HTTP `503 database_unavailable`.

---

## 6. Minimal Code Changes Made in Stage 2.1

1. **`backend/app/main.py` (critical runtime bug fix):**
   - Fixed `slowapi` `default_limits` syntax from `f"{settings.rate_limit_requests}/{settings.rate_limit_period}s"` (`"100/60s"`, which raised `ValueError: no granularity matched for s` and caused HTTP `500` on every request) to `f"{settings.rate_limit_requests} per {settings.rate_limit_period} second"`.
2. **`backend/app/services/real_data_store.py` (strict consecutive 672-window enforcement):**
   - `get_latest_window()` now rejects any 672-sample window containing missing or irregular non-15-minute intervals with `status="incomplete_window"` and `load_values=None` (never fabricates rows).
3. **`backend/app/api/forecast.py` (strict consecutive 672-window enforcement):**
   - `_raise_for_window_status()` maps `"incomplete_window"` to HTTP `422`.
   - `_validate_inline_history()` now requires ISO8601 `timestamp` on every inline observation (rejecting missing timestamps with HTTP `400 missing_timestamps`) and verifies the final 672 observations are strictly consecutive 15-minute steps (rejecting gaps/irregular steps with HTTP `422 incomplete_window`).
4. **`backend/tests/test_stage2_pipeline.py`:**
   - Added 3 focused tests: `test_incomplete_window_with_gap_rejected_in_store`, `test_irregular_sub_15min_step_rejected_in_store`, and `test_inline_history_rejects_gap_duplicates_and_missing_timestamps`.

### Integrity Check vs Stage 0 Backup
- `package.json`, `package-lock.json`, `pnpm-lock.yaml`, `backend/requirements.txt`: **UNCHANGED**
- `xgboost_model.joblib.bak` & `xgboost_model_SOUTH_TN_TNEB.joblib.bak`: **UNCHANGED** (SHA-256 verified identical)
- Git `HEAD`: **UNCHANGED** (`a068ea5`)

---

## 7. Can Stage 2 Genuinely Be Declared Complete?

- **Direct CSV → Next.js Proxy → FastAPI → Real Regional XGBoost pipeline:** **YES — verified live** on both `SOUTH_TN_TNEB` and `SWISS_GRID` with strict timestamp/gap/duplicate/region enforcement and zero silent mock fallbacks (using a synthetic 672-row test fixture).
- **Full DB-persisted end-to-end Stage 2 pipeline:** **Conditionally blocked on external configuration** — live Supabase persistence cannot be marked verified until Supabase credentials are configured and migrations are applied, and a real ≥672-row historical CSV is tested.
- **Pre-existing non-Stage-2 failures remaining:** `npm.cmd ci` React 18/19 peer conflict, `next@15.1.0` CVE warning, `__tests__/layout.test.tsx` failure, legacy `tsc --noEmit` errors outside Stage 2 files, and `pip install -r backend/requirements.txt` `sqlalchemy` timeout/resolution error.
