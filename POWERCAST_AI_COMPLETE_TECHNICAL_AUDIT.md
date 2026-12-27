# PowerCast AI: Repository Audit

This report is based on read-only inspection of the current worktree, source files, configs, migrations, tests and local model artifacts. No project files or Git state were modified during the audit. No external services were contacted, no secret values were printed, and no models were trained.

The repo root is `D:\POWERCAST AI PROJECT\Powercast AI`. The worktree has a pre-existing Git discrepancy: paths stored under `POWERCAST AI/` show deleted, while current-root copies show untracked. This state was observed and preserved; it was not repaired. Git history/status therefore cannot safely be interpreted as ordinary edits in place.

## 1. Executive Summary

PowerCast AI is currently a dashboard/demo application with some real backend infrastructure and locally loadable XGBoost artifacts. It is not a connected end-to-end ML forecasting product.

- Two `.joblib.bak` files load locally and each contains 96 XGBoost regressors.
- The backend registry searches for `.joblib` files, so it does not discover those artifacts. Runtime model discovery currently returns no regions.
- The dashboard’s primary forecast is generated in the browser from an uploaded CSV with repeated source rows and random perturbations. It does not invoke the backend or XGBoost.
- A separate frontend API proxy can call the backend, but falls back to generated forecasts. The backend POST route also returns mock forecasts when model/data/inference is unavailable.
- Backend CSV upload and historical retrieval use Supabase. Supabase variables are empty in the checked local backend configuration, so this path is unavailable in the inspected configuration.
- Training and metric claims are not reproducible from the repository: no training script or original dataset is present.
- Many dashboard signals, grid values, scenarios, patterns, histories, confidence figures and “optimization” results are fixed or simulated.
- Authentication is demo-oriented. Frontend middleware skips protection when Supabase is unconfigured, and backend identity helpers return `demo-user`.
- The first database migration creates permissive `allow_all_demo` RLS policies. This is unsuitable for real multi-user data.
- The project has separate UI/data paths: the local plant-session demo and backend-connected plants/optimization API hooks. They are not consistently integrated.

Overall assessment: retain the current structure as a prototype and repair it in stages. Evidence points to targeted integration and security refactoring, not an obligatory full rewrite.

## 2. Overall Architecture and Technology Stack

```text
Next.js App Router / React UI
  ├─ local Zustand plant session (primary dashboard forecast)
  ├─ Next.js API routes (weather, chat, forecast proxy)
  └─ backend hooks/client (plants, optimization, forecasts)
         │
         ▼
FastAPI backend
  ├─ API routers
  ├─ data / mock services
  ├─ model registry + ML inference
  ├─ Supabase client and in-memory MockDatabase
  └─ weather/grid integrations
         │
         ├─ Supabase tables
         ├─ OpenWeather (when configured)
         ├─ Groq (when configured)
         └─ Indian grid integration placeholders / simulated values
```

Frontend: Next.js 15.1, React 19, TypeScript 5, Zustand, TanStack Query, Recharts, Supabase JS/SSR.

Backend: FastAPI, Pydantic 2, Python 3.10 declared in Docker/CI, pandas, NumPy, scikit-learn, XGBoost, joblib, Supabase Python client, OpenAI-compatible SDK for Groq.

Data/infrastructure: Supabase SQL migrations, Docker Compose, two Dockerfiles, GitHub Actions workflow, npm and pnpm lockfiles.

Entry points:

- Frontend pages and layouts: [app/page.tsx](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/app/page.tsx), [app/layout.tsx](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/app/layout.tsx)
- Next API routes: [app/api](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/app/api)
- FastAPI app and router wiring: [main.py:123](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/main.py:123), [main.py:172](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/main.py:172)
- Backend start documented in README: `python -m uvicorn app.main:app --reload`; package script `backend` uses `python -m app.main`.

## 3. Repository and Project Structure

Major directories:

- `app/`: Next.js routes, layouts and API routes.
- `components/`: dashboard, charts, upload, optimization, auth and shared UI.
- `lib/`: API clients, hooks, Zustand stores, Supabase clients, types and mock generators.
- `backend/app/api/`: FastAPI routers for assets, data, forecasts, grid, optimization, patterns, plants and scenarios.
- `backend/app/services/`: data service, sanitizer, external APIs, inference, registry and real data store.
- `backend/app/core/`: settings and Supabase client/mock database.
- `backend/app/models/`: configs, training output transcript and two `.joblib.bak` files.
- `supabase/migrations/`: initial application tables and model registry.
- `public/demo-data/`: five plant-type CSV examples.
- `docs/`: model architecture markdown and PDF prompt.
- `__tests__/`, `backend/tests/`: one frontend layout test and two backend health tests.
- Root scripts such as `fix_*.py`, `industrialize.py`, `test_regions.py`: utility/fix scripts; they do not constitute a model training pipeline.

The `venv`, `.next`, `.swc`, and generated `project_structure.txt` are local/generated material. Two package lockfiles exist, and scripts refer to pnpm, npm, and a local Windows virtualenv; this creates environment ambiguity.

## 4. Frontend Audit

### Routing and state

The home page is a client-side tab switcher, not a set of independently routed pages. It renders command center, dashboard, forecasts and optimization tabs ([page.tsx](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/app/page.tsx)). Other components such as plant, data, scenario and dispatch views exist, but their connection to the main navigation is not consistently apparent from the active page flow.

State is split between multiple Zustand stores and React Query:

- `plant-session-store` holds local plant setup, uploaded CSV rows, local forecasts and metrics.
- `model-store` holds UI model/region status.
- `plants-store` and API hooks support backend plant data.
- Query hooks are used for backend plants and optimization, but the main forecast tab reads the local session store.

### Forecast flow

The main dashboard parses the CSV in the browser, waits one second, stores its rows locally, then calls `generateForecastFromCSV` for a 12-week horizon ([dashboard-tab.tsx:191](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/components/dashboard/dashboard-tab.tsx:191), [dashboard-tab.tsx:213](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/components/dashboard/dashboard-tab.tsx:213)). That generator cycles through CSV rows, perturbs values randomly and constructs uncertainty bands ([plant-session-store.ts:267](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/lib/store/plant-session-store.ts:267)). This displayed forecast is not XGBoost output.

The separate `fetchForecast` helper calls `/api/forecast` ([forecast-service.ts:27](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/lib/services/forecast-service.ts:27)), but the primary `ForecastsTab` does not use it. The Next proxy calls FastAPI `/api/v1/forecast/predict` and falls back to local generated values on failure ([route.ts:93](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/app/api/forecast/route.ts:93), [route.ts:131](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/app/api/forecast/route.ts:131)).

The forecasts UI offers up to 12 weeks while the trained artifacts predict 96 steps (24 hours). In the main flow those longer horizons are simulated. The chart draws Q10/Q90 areas ([forecast-chart.tsx:172](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/components/charts/forecast-chart.tsx:172)), but the dashboard labels the band 95% and shows a fixed 95.0 confidence KPI. Backend intervals are Q10/Q90 with nominal confidence 90%.

### Other frontend features

- **Command Center:** random local 24-point “actual/predicted” values; frequency/load update randomly; many values/status labels are fixed ([command-center.tsx:30](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/components/dashboard/command-center.tsx:30)).
- **Data tab:** parses/validates locally, then simulates upload with a delay and updates local history ([data-tab.tsx:110](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/components/data/data-tab.tsx:110)).
- **Dashboard CSV path:** distinct from DataTab; also browser-only and creates a mock forecast.
- **Plants tab:** uses `usePlants()` backend API data; its sparklines are fabricated multipliers of current output, and Add/Edit/Config buttons are mostly UI without connected actions ([plants-tab.tsx](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/components/plants/plants-tab.tsx)).
- **Optimize tab:** computes basic generator threshold and low-load windows from local simulated forecast data, but plant suggestions are hardcoded and Apply/Dismiss only update local component state ([optimize-tab.tsx:29](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/components/optimization/optimize-tab.tsx:29), [optimize-tab.tsx:138](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/components/optimization/optimize-tab.tsx:138)).
- **Data/quality indicators:** model/region state is set from CSV column presence and completeness heuristics; this does not establish that a backend model exists or training occurred.
- **SCADA connector:** connection test is simulated; no live SCADA protocol path was found.
- **Chat:** frontend uses `/api/chat`, which makes a real Groq completion request if configured; no key yields 503 ([route.ts:29](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/app/api/chat/route.ts:29)).
- **Weather:** Next route uses OpenWeather if its environment key is configured, otherwise random demo weather ([route.ts:16](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/app/api/weather/route.ts:16)).
- **Responsive/accessibility:** responsive classes exist, but broad accessibility testing is absent. Some buttons have no accessible labels or functional action; only one layout test exists.

## 5. Backend and API Inventory

All router prefixes are mounted in [main.py:172](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/main.py:172).

| Method and route | Function | Behavior / dependency | Status and notable issue |
|---|---|---|---|
| `GET /` | `root` | App name/version/status | Static “operational”; not a dependency check. |
| `GET /health` | `health` | Reports ML, database, weather, grid, AI modes | Always reports overall healthy even when ML is degraded or DB mocked ([main.py:203](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/main.py:203)). |
| `GET /api/v1/config` | public config | Reports enabled flags/horizon/confidence | Config summary only. |
| `GET /api/v1/weather/current` | weather | OpenWeather service or simulated data | Real request possible when configured; fallback simulated. |
| `GET /api/v1/weather/forecast` | weather forecast | OpenWeather or generated forecast | Real request possible; fallback simulated. |
| `GET /api/v1/grid/prices` | grid service | IEX-shaped price data | No actual IEX implementation; deterministic simulated results. |
| `GET /api/v1/grid/load` | grid service | Southern grid load | Placeholder integration; simulated data. |
| `GET /api/v1/forecast` | `get_forecast` | Requires discovered model and 672 Supabase samples | HTTP 400 if model or history missing; inference otherwise ([forecast.py:19](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/api/forecast.py:19)). |
| `POST /api/v1/forecast/predict` | `predict_forecast` | Optional history, otherwise Supabase | Returns mock on model/data/error; request horizon/capacity bounds are incomplete ([forecast.py:101](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/api/forecast.py:101)). |
| `GET /api/v1/forecast/all` | `get_all_forecasts` | One load inference reused for load/solar/wind/net load | Not distinct target models ([forecast.py:139](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/api/forecast.py:139)). |
| `GET /api/v1/forecast/regions` | list regions | Registry list | Empty with current `.bak` filenames. |
| `GET /api/v1/forecast/regions/{region_code}` | region info | Registry metadata | 404 when region absent. |
| `GET /api/v1/forecast/accuracy` | accuracy | Reads JSON registry metrics | Metadata, not freshly measured. |
| `GET /api/v1/forecast/health` | forecast health | Registry status | Currently model not found. |
| `GET /api/v1/forecast/data-summary` | data summary | Supabase history and model status | Depends on Supabase; no bridge from browser session. |
| `GET /api/v1/grid/status` | grid status | DataService random load/generation plus fixed regional/reserve values | Synthetic/hybrid. |
| `GET /api/v1/grid/reserves` | reserve values | Fixed primary/secondary/tertiary numbers | Mock/static. |
| `GET /api/v1/grid/uncertainty` | uncertainty | Fixed risk and confidence values | Static. |
| `GET /api/v1/grid/optimization` | optimization status | Fixed objective, runtime and pending count | Static. |
| `GET /api/v1/assets` | asset list | DataService predefined assets, optional filters | Demo/static domain data. |
| `GET /api/v1/assets/{asset_id}` | asset detail | Same predefined assets | Unknown ID returns error JSON without 404. |
| `GET /api/v1/assets/{asset_id}/forecast` | asset forecast | DataService forecast or stable output | May mock; solar/wind scaling; incomplete types. |
| `GET /api/v1/assets/summary/by-type` | summary | Builds summary from predefined asset map | Fixed/demo data. |
| `GET /api/v1/scenarios` | scenarios | DataService Monte Carlo generator | Generated scenarios; not an optimizer. |
| `GET /api/v1/scenarios/heatmap` | heatmap | Uses scenarios but fixed power range | Simplified; no actual density estimation. |
| `GET /api/v1/scenarios/optimization-strategies` | strategies | Three static descriptions | Catalog only. |
| `GET /api/v1/patterns` | patterns | Current DataService pattern collection | No demonstrated adaptive learner/training loop. |
| `GET /api/v1/patterns/library` | library | Current patterns plus hardcoded history/stats | Static historical claims. |
| `GET /api/v1/patterns/{pattern_id}` | detail | Adds fixed trigger, adjustment and “before/after” figures | Claims not verified by stored evidence. |
| `GET /api/v1/plants` | list plants | Supabase or in-memory MockDatabase | Uses `demo-user`; pagination lacks bounds. |
| `GET /api/v1/plants/{plant_id}` | get plant | Supabase or mock | Ownership checks ineffective across users because identity is fixed. |
| `POST /api/v1/plants` | create plant | Supabase or mock | Pydantic validation exists; demo identity. |
| `PATCH /api/v1/plants/{plant_id}` | update | Supabase or mock | Ownership check read filters user; update query filters only ID. |
| `DELETE /api/v1/plants/{plant_id}` | delete | Supabase or mock | Identity depends on fixed demo user. |
| `GET /api/v1/plants/{id}/forecast` | plant forecast | Supabase rows or seeded mock rows | Returns stored values; no inference. |
| `GET /api/v1/plants/{id}/metrics` | metrics | Supabase latest telemetry or mock null | No UI-connected telemetry writer to this table found. |
| `POST /api/v1/data/realtime` | realtime ingest | Real data store and Supabase | Supabase required; identifier/schema mismatch risks. |
| `GET /api/v1/data` | uploads list | Supabase or in-memory registry | Mock path only reflects local records. |
| `POST /api/v1/data/validate` | validate CSV | Reads full upload and validates | No size/row limit; validation is incomplete. |
| `POST /api/v1/data` | CSV upload | Validates, sanitizes, writes uploads and forecast_data | 503 if DB unset. |
| `GET /api/v1/data/{upload_id}` | upload detail | Supabase or mock record | Demo identity. |
| `DELETE /api/v1/data/{upload_id}` | delete upload | Supabase or mock record | No real auth. |
| `GET /api/v1/optimization` | list suggestions | Supabase or in-memory template suggestions | Templates if DB absent. |
| `GET /api/v1/optimization/summary` | summary | Counts statuses; fixed savings/efficiency | Savings values hardcoded. |
| `POST /api/v1/optimization/generate` | generate suggestions | Groq or template fallback; persists if DB available | LLM text, not constrained mathematical dispatch. |
| `GET /api/v1/optimization/{id}` | get suggestion | Supabase or mock | Demo identity. |
| `PATCH /api/v1/optimization/{id}/apply` | apply | Changes suggestion status | Does not dispatch or control equipment. |
| `PATCH /api/v1/optimization/{id}/dismiss` | dismiss | Changes status | Suggestion record state only. |
| `DELETE /api/v1/optimization/{id}` | delete | Supabase or mock | Demo identity. |

Router files are under [backend/app/api](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/api). No training router is registered, despite responses referring to `/api/train`.

## 6. AI/ML and XGBoost

### Artifacts

Both files load with local Python 3.10.11, joblib 1.6.0 and XGBoost 3.2.0. XGBoost emitted a warning about older serialized estimators. A minimal prediction succeeded locally.

- [xgboost_model.joblib.bak](<D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/models/xgboost_model.joblib.bak>): 96 regressors, each expecting 21 features, 500 estimators; means/stds; Q80/Q90/Q95 arrays; parameter dictionary; horizon 96.
- [xgboost_model_SOUTH_TN_TNEB.joblib.bak](<D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/models/xgboost_model_SOUTH_TN_TNEB.joblib.bak>): 96 regressors, each expecting 21 features, 200 estimators; means/stds; Q80/Q90/Q95 arrays. It contains no feature names, region metadata, params or horizon field.

The South TN artifact has five exact zero standard deviations at the final five feature positions. Backend normalization divides directly by these values with no guard ([ml_inference.py:97](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/services/ml_inference.py:97)). This can create NaN or infinity. The default artifact stores `1e-8` for those positions instead.

### Feature order

Artifacts do not contain feature names. Source constructs this order ([ml_inference.py:224](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/services/ml_inference.py:224)):

| # | Feature | Meaning/source |
|---:|---|---|
| 1 | `lag_1h` | Load 4 intervals ago. |
| 2 | `lag_6h` | Load 24 intervals ago. |
| 3 | `lag_24h` | Load 96 intervals ago. |
| 4 | `lag_168h` | Load 672 intervals ago. |
| 5 | `rolling_24h_mean` | Mean load over last 96 samples. |
| 6 | `rolling_24h_std` | Standard deviation over last 96 samples. |
| 7 | `rolling_168h_mean` | Mean load over last 672 samples. |
| 8 | `rolling_168h_std` | Standard deviation over last 672 samples. |
| 9 | `hour_sin` | Cyclic local hour encoding. |
| 10 | `hour_cos` | Cyclic local hour encoding. |
| 11 | `weekday_sin` | Cyclic day-of-week encoding. |
| 12 | `weekday_cos` | Cyclic day-of-week encoding. |
| 13 | `month_sin` | Cyclic month encoding. |
| 14 | `month_cos` | Cyclic month encoding. |
| 15 | `is_weekend` | 1.0 on Saturday/Sunday, otherwise 0.0. |
| 16 | `is_peak_hour` | Region-specific peak-hour flag. |
| 17 | `temperature` | Deterministically generated in inference code. |
| 18 | `humidity` | Deterministically generated in inference code. |
| 19 | `cloud_cover` | Deterministically generated in inference code. |
| 20 | `wind_speed` | Deterministically generated in inference code. |
| 21 | `temp_x_humidity` | Temperature × humidity / 100. |

All are numeric values in a NumPy vector. Historical values and rolling statistics derive from 672 load samples. Calendar values derive from timestamp/timezone. Weather features are generated by inference code, not read from uploaded CSV or weather API ([ml_inference.py:273](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/services/ml_inference.py:273)).

### Inference chain

Source implements feature construction, normalization, prediction across all models, and margins ([ml_inference.py:162](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/services/ml_inference.py:162), [ml_inference.py:98](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/services/ml_inference.py:98)). Each model predicts one horizon position from the same feature vector. The 96 predictions are stacked. Per-horizon Q90 margin is subtracted/added to create nominal Q10/Q90 bands. `point` is the central forecast; there is no learned Q50 quantile model.

The registry scans only `xgboost_model_*.joblib` and `xgboost_model.joblib` ([model_registry.py:163](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/services/model_registry.py:163)). Current filenames end in `.joblib.bak`, so they are not discovered. Artifact loadability is verified, but runtime integration is broken.

### Training and metrics

There is no Python training source in the repository. Optuna is listed as a dependency but no executable training/tuning code was found. `backend/app/models/output.txt` is a Colab output transcript describing an uploaded six-month CSV and 96-model training. The CSV itself is absent. JSON configs document scores but do not independently establish training/evaluation.

The default config reports test MAPE 0.9108%; South TN config reports 2.4923% and MAE/RMSE. No reproducible metric computation exists in source. These values are metadata claims, not reproduced evidence.

## 7. Data Pipeline and Database

### Data sources

- Five CSVs under `public/demo-data/` contain timestamp/output/weather and plant-specific columns. They are demo assets; the primary dashboard does not automatically use or upload them to FastAPI.
- Browser CSV parser supports local parsing and validation.
- FastAPI upload validates and sanitizes, then writes to Supabase.
- Backend inference reads `forecast_data` by region and needs 672 records.
- No local file-backed backend data store or automatic bridge from dashboard’s local CSV store to Supabase was found.
- Grid values and many other metrics are random, fixed, or generated.

### Sanitization

`DataSanitizer` checks required timestamp/output columns and 15-minute gaps, then interpolates small gaps ([data_sanitizer.py:32](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/services/data_sanitizer.py:32), [data_sanitizer.py:91](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/services/data_sanitizer.py:91), [data_sanitizer.py:206](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/services/data_sanitizer.py:206)). Risks include duplicates/non-monotonic behavior and incomplete invalid numeric handling. It is called on backend CSV upload only; realtime ingestion stores one row directly.

### Supabase tables

Migration `001_initial_schema.sql` defines `plants`, `uploads`, `forecast_data`, `optimization_suggestions`, and `plant_metrics`. The second migration adds `model_registry`. No migration defines other table names expected by code.

`forecast_data` declares `plant_id TEXT`; `plant_metrics.plant_id` references UUID plants. Realtime ingestion passes a device ID as `plant_id` and `upload_id="realtime_<device>"`, while SQL declares `uploads.id` UUID and `forecast_data.upload_id` a foreign key. This is a likely failure for realtime writes.

The first migration enables RLS but creates `allow_all_demo` policies with `USING (true)` for all five tables ([001_initial_schema.sql:175](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/supabase/migrations/001_initial_schema.sql:175)). This is demo-permissive, not user isolation. The model registry migration has authenticated read and service-role management policies.

Backend local environment was inspected for key names/configured state only: Supabase URL and anon/service credentials are empty. No values were printed and no DB connection was attempted. Upload explicitly returns 503 without Supabase.

## 8. External Integrations and Business Logic

- **OpenWeather (backend):** real HTTP calls in `external_apis.py` when configured, with simulated fallback. The frontend weather route separately uses OpenWeather current-weather endpoint or random mock values. These are distinct paths.
- **Indian grid/IEX:** a configured key toggles a branch, but `_fetch_real_iex_prices` and `_fetch_real_srldc_load` are placeholders returning simulated data. No provider request is implemented.
- **Groq chat:** genuine HTTP request path exists in Next route. Missing key returns configuration error; no synthetic answer fallback.
- **Groq optimization:** backend can request LLM suggestions and falls back to templates. It asks for JSON; suggestions are language recommendations, not a constrained dispatch solution. No physical constraint enforcement or SCADA control.
- **Scenarios:** Monte Carlo-like generation exists in DataService, but strategy routes are static descriptions and no optimizer consumes them.
- **SCADA:** UI connection test is simulated; no protocol client or control endpoint is evidenced.
- **Caching/background:** React Query caching exists; no server-side scheduled jobs, model retraining worker, or operational streaming pipeline was found.

## 9. Security and Reliability Review

Confirmed source-level concerns:

- **No real backend user authentication:** plant, data and optimization helpers return `demo-user` regardless of Authorization header. This defeats expected per-user ownership checks. Evidence: [plants.py:94](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/api/plants.py:94), [optimization.py:309](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/api/optimization.py:309), [data.py:86](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/api/data.py:86).
- **Permissive RLS:** first migration allows all operations under demo policies; unsuitable for multi-user production.
- **Demo auth mode:** frontend middleware skips auth when Supabase is unconfigured; client hook creates demo identity/session ([middleware.ts:20](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/middleware.ts:20), [use-auth.ts:46](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/lib/hooks/use-auth.ts:46)). The actual main app is served at `/` with tab switching; protected route list does not include `/`, so those checks do not protect the primary dashboard ([middleware.ts:9](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/middleware.ts:9), [app/page.tsx](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/app/page.tsx)).
- **Development CORS allows all origins:** `debug=True` causes `allow_origins=["*"]` ([main.py:158](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/main.py:158)).
- **Uploads have no evident size/row limit** before reading the full file; extension check is case-sensitive; validation does not fully validate every stored numeric field.
- **Error detail leakage:** debug middleware returns exception text, and upload error paths include DB exception details ([main.py:139](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/main.py:139), [data.py:463](/D:/POWERCAST%20AI%20PROJECT/Powercast%20AI/backend/app/api/data.py:463)).
- **Unsafe artifact format:** joblib/pickle deserialization is unsafe for untrusted artifacts. Current artifacts are local; production must trust artifact provenance.
- **Prompt/LLM input:** chat accepts unbounded `history`/`context` shape and uses `.slice` without request schema validation; resource impact is a potential concern, not a demonstrated exploit.
- **Model normalization:** zero stds can yield invalid values; no input shape/finite checks exist.
- **Health status is misleading:** `/health` reports healthy unconditionally when ML may be degraded.

No exploit or external system was tested. Operational impact depends on deployment exposure/configuration.

## 10. Testing, Dependencies and Deployment

Tests found:

- Backend: `test_root`, `test_health`; root/health only.
- Frontend: one RootLayout title render test.
- No ML artifact/inference tests, API route behavior tests, upload/sanitizer tests, auth tests, database tests, or frontend forecast integration tests.

A GitHub Actions workflow exists. Lint command uses `|| true`; backend tests also use `|| echo`, so failures do not fail CI. No builds or tests were run for this audit.

Dependency/config issues:

- Both `package-lock.json` and `pnpm-lock.yaml` exist. Docker uses pnpm; CI uses npm.
- Several JS dependencies use `latest`, reducing reproducibility.
- Backend numerical/ML dependencies are mostly unpinned.
- Requirements include SQLAlchemy/Alembic/asyncpg/Redis and Optuna, though code usage should be checked before removal; no training code was found.
- `xgboost>=2` is not pinned to artifact-origin version; local load warns about serialization compatibility.

Deployment blockers/risks:

- Backend Dockerfile copies `backend/` into `/app`; model registry path resolution and artifact packaging are not aligned clearly. It creates `/app/app/models/ml/outputs`, while registry’s second search path resolves toward `/app/ml/outputs`. Current artifact names also fail the registry glob.
- Docker Compose backend passes `SUPABASE_URL` and service key but omits `SUPABASE_ANON_KEY`, while backend `use_supabase` requires URL plus anon key.
- Compose sets `NEXT_PUBLIC_API_URL=http://localhost:8000`; in a container/browser deployment that may point at the wrong host depending on where the URL is used.
- Frontend container bind mounts and build output arrangement are development-oriented.
- Docker does not establish production secret, RLS, healthcheck, artifact, or migration guarantees.
- Package `backend` runs `python -m app.main`; module run block invokes uvicorn, while README’s `uvicorn` command is clearer.

## 11. Documentation Consistency

- README says the app includes 96 XGBoost models and conformal intervals. Artifact evidence supports 96-model objects and margins; registry/runtime naming prevents current discovery.
- Architecture docs claim a 115 MB default artifact, Optuna tuning and high accuracy; JSON metadata/transcript are present, but training code/data are absent.
- Architecture feature descriptions should not supersede source-defined order. Runtime order comes from `ml_inference.py`.
- README describes Mock Database Mode, but backend CSV upload is rejected without Supabase; mock plant CRUD and real-data inference storage are separate.
- README’s Groq model naming/configuration does not exactly match code defaults across frontend/backend.
- ESP32 README example targets `/api/v1/data/realtime`, but realtime persistence requires Supabase and current local config lacks it.
- The detailed blueprint contains proposed source/code and training instructions; the document is not proof those modules exist.
- Setup instructions reference `ml/outputs` and artifact paths that do not match current registry resolution.

## 12. Functionality Matrix

| Feature / Module | Frontend | Backend | Data source | Actual behavior | Status | Evidence |
|---|---|---|---|---|---|---|
| Main dashboard forecast | Browser | Not called | Uploaded CSV in browser + random noise | Cycles rows and simulates future values | MOCKED | `dashboard-tab.tsx`, `plant-session-store.ts` |
| XGBoost inference | Indirect proxy only | Inference/registry implemented | Local `.bak` artifacts; Supabase history required | Artifacts load manually, registry finds none | BROKEN | `model_registry.py`, `ml_inference.py` |
| Forecast proxy | `/api/forecast` helper | POST inference route | Backend or mock fallback | Returns mock after non-2xx/backend failure | PARTIAL | `app/api/forecast/route.ts` |
| CSV Data tab | Local parser/UI | Real upload endpoint exists | Local state or Supabase | Data tab simulates upload; backend upload is separate | DISCONNECTED | `data-tab.tsx`, `data.py` |
| Backend CSV validation | Not connected from main dashboard | Implemented | Uploaded file | Basic checks; no evident resource cap | PARTIAL | `data.py`, sanitizer |
| Historical forecast data | No dashboard bridge | Supabase store | `forecast_data` table | Requires >=672 records, unavailable with current config | BROKEN | `real_data_store.py`, `forecast.py` |
| Plants list | React Query | CRUD endpoints | Supabase or in-memory seed | Lists mock or real DB plants | PARTIAL | `plants-tab.tsx`, `plants.py` |
| Plant edit/add controls | UI buttons | CRUD routes exist | API | Some visible controls unconnected | DISCONNECTED | `plants-tab.tsx` |
| Command center telemetry | UI chart | Separate grid endpoints exist | Random local generator | Random local updates and static labels | MOCKED | `command-center.tsx` |
| Grid status/reserves | No proven main flow | APIs exist | Random service + fixed values | Demo status data | MOCKED | `grid.py`, `data_service.py` |
| Weather | UI/API paths | OpenWeather integration | OpenWeather or synthetic | Can be real when configured; not wired into ML feature input | PARTIAL | Next route, `external_apis.py` |
| India grid/IEX | API endpoints | Placeholder methods | Synthetic | No real provider calls | MOCKED | `external_apis.py` |
| Groq chat | Connected Next route | N/A | Groq API | Real LLM call when configured | PARTIAL | `app/api/chat/route.ts` |
| Optimization suggestions | UI local list | Groq/templates API exists | Hardcoded templates or Groq text | Main OptimizeTab uses local hardcoded suggestions | DISCONNECTED | `optimize-tab.tsx`, `optimization.py` |
| Mathematical dispatch optimization | UI language only | No solver identified | None | No constrained solver/control observed | DOCUMENTATION ONLY | Source search |
| Apply recommendation | Local toast/state or backend status route | Status update only | Local/DB record | Does not control equipment | PARTIAL | `optimize-tab.tsx`, `optimization.py` |
| Scenario Monte Carlo | No primary integration found | Generates scenarios | Generated random samples | Not used by dispatch optimizer | PARTIAL | `scenarios.py`, `data_service.py` |
| Pattern/adaptive learning | UI/API surfaces | Static patterns/details | Hardcoded figures | No actual learner evidenced | MOCKED | `patterns.py` |
| SCADA connection/control | UI | No protocol backend | Simulated | No live SCADA | MOCKED | `scada-connector.tsx` |
| Auth | Supabase client plus demo mode | Fixed demo identity | Supabase or demo | Production identity not verified by backend | BROKEN for multi-user security | middleware, auth hook, backend helpers |
| Supabase CRUD | Hooks/routes | Present | Supabase | Empty local credentials; demo fallback for some modules | PARTIAL | clients, routes, env state |
| Tests | One layout test | Two health tests | Local | Core functionality untested | PARTIAL | test directories |
| Deployment | Docker/Compose/CI | Config exists | Env-dependent | Several path/config/CI reliability gaps | PARTIAL | Dockerfiles, Compose, workflow |

## 13. Consolidated Issue Register

### Critical

- **C1 — User isolation is not implemented.** Backend identity functions return `demo-user`; first migration policies permit all table operations. Real multi-user data would not be isolated as expected. Evidence: backend API helpers; SQL migration lines 175–191.
- **C2 — Dashboard presents simulated forecasts and status as operational telemetry.** Primary forecast and command center are synthetic; this can mislead users evaluating performance or operational decisions. Evidence: `plant-session-store.ts:267`, `command-center.tsx:30`.

### High

- **H1 — Model artifacts are not discoverable.** `.bak` suffix conflicts with registry `.joblib` glob; no models registered.
- **H2 — South TN normalization can generate NaN/inf.** Five zero standard deviations and no guard.
- **H3 — Main CSV upload/forecast path is disconnected from backend.** Dashboard stores local rows; DataTab simulates upload; backend upload requires Supabase.
- **H4 — Supabase config blocks real upload/inference locally.** Supabase variables are unconfigured; upload returns 503; historical inference needs 672 rows.
- **H5 — Reported model metrics cannot be reproduced.** Training source and dataset absent.
- **H6 — Production deployment wiring is inconsistent.** Compose omits backend anon key; artifact paths/names and Docker layout do not align clearly.
- **H7 — API status/accuracy can imply stronger capability than exists.** `/health` always healthy; displayed accuracy is fixed; `/forecast/all` reuses one load forecast.

### Medium

- **M1 — Real weather is not part of inference feature construction.** Forecast weather features are generated.
- **M2 — Real-time ingestion likely conflicts with schema.** Device/upload identifiers and `plant_id` types do not match declared UUID/text relationships.
- **M3 — Optimization is suggestion text, not a validated dispatch optimizer.** Groq/template outputs are not constrained by unit capabilities; Apply only changes status.
- **M4 — Upload validation lacks resource limits and full numerical checks.**
- **M5 — CI suppresses lint and backend test failure.**
- **M6 — Frontend data handling is split across disconnected stores and API clients.**
- **M7 — Confidence labels and horizons conflict with backend model semantics.**
- **M8 — Model serialization compatibility is not pinned or versioned.**
- **M9 — Error details can leak internals in debug or upload error responses.**
- **M10 — Mutation endpoints are not meaningfully authenticated while demo identity is active.**

### Low / Informational

- **L1 — Both npm and pnpm lockfiles are present with different workflows.**
- **L2 — Demo data and `project_structure.txt` add noise; scripts may be temporary. Verify references before cleanup.**
- **L3 — Several frontend controls (plant actions, spreadsheet export, command buttons) are visual-only or incomplete.**
- **I1 — There are no model training scripts in source despite Optuna dependency and documentation claims.**
- **I2 — Existing tests cover only root/health and layout title.**

## 14. Prioritized Implementation Roadmap

| Stage | Objectives and likely areas | Dependencies / risks | Acceptance criteria and suggested checks |
|---|---|---|---|
| **1 — Stabilization** | Decide canonical artifact filenames/paths; register models; add schema checks and zero-std handling; correct health semantics; align Compose Supabase variables and artifact packaging. Likely: `model_registry.py`, `ml_inference.py`, `main.py`, Dockerfiles, Compose. | Artifact provenance/version compatibility; avoid blindly renaming user data. | Registry reports intended region; artifact compatibility and 96-output shape validated; non-finite input handled; health reflects degraded service. Unit tests. |
| **2 — Core functionality** | Select one canonical data ingestion path; connect dashboard CSV upload to backend; retrieve 672 ordered 15-minute observations; use one API response contract. Likely: dashboard, upload client, `data.py`, `real_data_store.py`, forecast routes. | Supabase credentials and identity model must be designed; avoid duplicate data. | Upload is persisted and queryable; coverage/gaps/region validated; API forecast uses that exact history; UI displays source/errors. Isolated DB integration tests. |
| **3 — AI/ML reproducibility** | Recover/provide dataset and training script; encode feature schema in artifact metadata; temporal validation, calibration, artifact versions; reproduce metrics. | Original training data absent; old metrics must not be claimed without it. | Fresh run records data hash/date range/split and reproduces metrics within tolerance; all 21 features tested; interval coverage measured on untouched time test set. |
| **4 — Frontend UX** | Replace fake dashboard data with API-derived values or clearly labeled demo mode; correct confidence/horizon displays; connect plant controls; unify state. | Requires Stage 2 API contracts. | UI distinguishes real/demo/stale/unavailable; chart maps backend fields; no XGBoost label for mock data; tests cover loading/error/empty/real. |
| **5 — Security/production** | Implement backend JWT verification; replace permissive RLS; bound uploads/requests; restrict CORS; remove debug errors; validate LLM inputs; trusted artifact handling. | Requires Supabase Auth identity mapping and migration plan. | Cross-user access tests fail closed; RLS ownership verified; upload limits enforced; no demo identity in production; security/dependency audit recorded. |
| **6 — Cleanup/maintainability** | Choose package manager; remove verified dead code; consolidate duplicate forecast/data components; pin dependencies; update docs. | Establish references and production path first. | One documented install/build path; no contradictory source of truth; removal backed by reference audit; CI fails on errors. |

Retain FastAPI modular routers/services, typed frontend/components, sanitizer, React Query hooks, Supabase migration approach, and XGBoost inference service. Refactor/reconnect overlapping local-vs-backend forecast/data flows. Replace demo identity/RLS model before production. Do not remove demo components until their role and references are decided.

## 15. Final Overall Assessment

1. **What can it do today?** Render a polished dashboard, parse CSV locally, produce simulated forecasts, show seeded/demo plants, call Groq chat when configured, call OpenWeather when configured, and expose FastAPI endpoints for mock/static data and Supabase-backed CRUD.
2. **Which features genuinely work?** Local UI/state, CSV parsing, basic generator threshold calculations, backend plant CRUD logic, basic Supabase client paths, Groq request code, OpenWeather request code, and XGBoost artifact deserialization/prediction when loaded manually.
3. **Which are simulated?** Main forecast, command-center telemetry, local DataTab upload history, regional grid/IEX data, many grid metrics, static pattern history, several plant sparklines, optimization templates and UI suggestions.
4. **Is XGBoost implemented and used by the running app?** Inference source exists and artifacts are loadable; current registry does not discover `.joblib.bak`, and the main dashboard does not call the backend. XGBoost is not evidenced as used in the primary running dashboard.
5. **Is the data pipeline complete?** No. Browser upload, backend storage and inference are separate paths; Supabase is required for backend history and is unavailable in current config.
6. **Can it run as a complete application with available config?** Frontend can run in demo mode; backend can serve demo/static endpoints. A complete real-data XGBoost workflow cannot run from current configuration and artifact naming.
7. **Biggest problems?** Demo values presented as live/model output, ineffective auth/RLS, model registry mismatch, zero standard deviations, disconnected data paths, unreproducible metrics, and deployment configuration issues.
8. **What should be fixed first?** Establish safe identity/data path, make artifact discovery and normalization robust, then connect one upload-to-forecast path and label source/status honestly.
9. **What should be retained?** FastAPI modular routers/services, typed frontend/components, sanitizer, inference architecture, Supabase schema direction, and useful demo mode when clearly labeled.
10. **Major refactor needed?** Evidence supports targeted integration and security refactoring, not an obligatory full rewrite.
11. **What makes it reliable and demonstrable?** Reproducible dataset/training/evaluation pipeline, versioned artifacts, robust feature and normalization validation, one genuine upload→storage→inference→visualization path, real auth/RLS, honest operational status, and tests around those flows.

### Evidence and verification limits

- **Direct source evidence:** cited source paths and line references above establish the described code paths and current fallback behavior.
- **Artifact evidence:** local `joblib.load` and minimal prediction checks established that both `.bak` artifacts deserialize and produce 96 predictions in the inspected Python/XGBoost environment. Loading emitted an XGBoost serialization warning.
- **Documentation claims:** README, architecture documents, JSON training configs and Colab output transcript document model/training metrics, but do not independently reproduce them.
- **Unverified:** production runtime behavior, external API success, actual Supabase schema state, deployed RLS behavior, and metric validity were not tested because the audit did not connect to external services or run a deployed system.
- **Tests/build:** existing test scope was inspected; no test/build commands were run for this audit. CI configuration suppresses some command failures as described above.
- No source, model, config, dependency, database, or Git state was changed.
