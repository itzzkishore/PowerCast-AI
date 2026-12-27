# Powercast AI — Regional Electricity Load Forecasting & Decision Support

Powercast AI is a full-stack electricity load forecasting and grid analysis application combining a **Next.js (React 19 + TypeScript)** frontend dashboard, a **FastAPI** backend, optional **Supabase (PostgreSQL + Auth + RLS)** persistence, and local **XGBoost** 96-step (24-hour, 15-minute resolution) forecasting models with split conformal uncertainty intervals.

> **Important Honesty & Data Provenance Notice:**
> - **Real ML Inference Path:** CSV Upload → Validation (`DataSanitizer`) → Storage (`uploads` + `forecast_data`, or explicit direct non-persisted CSV mode) → Chronological 672-sample Window Check → Regional XGBoost Inference (96 horizons) → FastAPI JSON → Next.js Dashboard.
> - **Simulated / Demo Modules:** Grid telemetry (frequency, generation mix, IEX prices), SCADA/ESP32 connector status, scenarios, patterns, and fallback weather/optimization templates are **explicitly simulated** unless live external services are configured.
> - **ML Evaluation Caveat:** Existing `.joblib.bak` model artifacts (`SOUTH_TN_TNEB`, `SWISS_GRID`) lack complete original training datasets/logs in this repository. Diagnostic testing on an unverified 6-month Tamil Nadu dataset (`STAGE_3_1_XGBOOST_V2_DIAGNOSTIC_RESULTS.md`) showed baseline limitations for the legacy `SOUTH_TN_TNEB` artifact. **Do not claim verified operational utility accuracy** without retraining and validating on verified telemetry.

---

## Architecture

```
Next.js 15 Frontend (port 3000)
  ├── Dashboard & Command Center (explicitly labels real vs. simulated data)
  ├── CSV Upload & Data Pipeline (strict validation, no silent mock fallback)
  ├── Forecasts (96-step XGBoost load forecast + Q10/Q90 conformal bounds)
  ├── Plants, Optimization, Grid, Weather, Scenarios & Patterns
  └── Supabase Auth + Server-Side Session Checks (/api/chat, middleware.ts)
          │  (Authorization: Bearer <Supabase JWT>)
          ▼
FastAPI Backend (port 8000)
  ├── JWT Verification (ES256/RS256 via JWKS or legacy HS256 secret)
  ├── Ownership Checks (explicit user_id filtering, even on service_role)
  ├── Model Registry & Inference (SOUTH_TN_TNEB & SWISS_GRID .joblib.bak)
  ├── Data Sanitizer & Real Data Store (strict 672 × 15-min continuity)
  └── Optional Integrations: Supabase, OpenWeather, Groq LLM
```

---

## Prerequisites

- **Node.js** 20+ (verified on Node 24) and **npm** (this project standardizes on **`npm` + `package-lock.json`**; `pnpm-lock.yaml` was removed to keep one reproducible workflow).
- **Python** 3.10+ (backend dependencies pinned in `backend/requirements.txt`).
- *(Optional)* **Supabase project** for live persistence, Auth, and Row Level Security.
- *(Optional)* **Groq API key** for AI chat and LLM-assisted optimization suggestions.
- *(Optional)* **OpenWeather API key** for live weather lookups (otherwise simulated fallback weather is clearly labelled).

---

## Environment Variables

**Never commit real secrets.** Configure the following variables in `backend/.env` and `.env.local`:

### Backend (`backend/.env`)
```env
ENVIRONMENT=development          # development | staging | production
DEBUG=false                      # keep false in production
ALLOW_DEMO_AUTH=true             # ONLY honored outside production; must be false in production
CORS_ORIGINS=["http://localhost:3000","http://127.0.0.1:3000"]

# Supabase (optional for local direct-CSV forecasting; required in production)
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

# JWT Verification (match your Supabase Auth signing setup)
SUPABASE_JWKS_URL=               # Optional override; defaults to <SUPABASE_URL>/auth/v1/.well-known/jwks.json
SUPABASE_JWT_ISSUER=             # Optional override; defaults to <SUPABASE_URL>/auth/v1
SUPABASE_JWT_AUDIENCE=authenticated
SUPABASE_JWT_SECRET=             # Legacy HS256 secret (only if your project uses symmetric HS256)

# Optional external services
OPENWEATHER_API_KEY=
GROQ_API_KEY=
GROQ_MODEL=llama3-8b-8192
```

### Frontend (`.env.local`)
```env
NEXT_PUBLIC_API_URL=http://localhost:8000
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
NEXT_PUBLIC_ALLOW_DEMO_AUTH=true   # Ignored in production builds (NODE_ENV=production)
GROQ_API_KEY=
GROQ_MODEL=llama-3.3-70b-versatile
```

---

## Installation & Startup

### 1. Frontend (npm)
```bash
npm ci
npm run dev
# Dashboard: http://localhost:3000
```

### 2. Backend (Python 3.10)
```bash
python -m venv venv
# Windows: venv\Scripts\activate.bat
# macOS/Linux: source venv/bin/activate
pip install -r backend/requirements.txt

cd backend
python -m uvicorn app.main:app --reload
# API: http://localhost:8000
# Health: http://localhost:8000/health
```

> **Note:** Always run backend commands (`pytest`, `uvicorn`) from inside `backend/` so the root `supabase/` SQL migrations directory does not shadow the Python `supabase` package.

---

## Database & Authentication Setup (Supabase)

1. Apply migrations in order on your Supabase project:
   - `supabase/migrations/001_initial_schema.sql`
   - `supabase/migrations/20260129_model_registry.sql`
   - `supabase/migrations/20261225_stage2_forecast_data_constraints.sql`
   - `supabase/migrations/20261225_stage5_strict_rls.sql`
2. **Pre-flight before enabling strict RLS:** Remove or reassign any legacy `'demo-user'` seed rows from `001_initial_schema.sql` to real `auth.users.id` UUIDs.
3. **Production guard:** Both backend (`ALLOW_DEMO_AUTH`) and frontend (`NEXT_PUBLIC_ALLOW_DEMO_AUTH`) refuse to activate demo identity when running in production mode. Unauthenticated requests to protected routes (`/api/v1/plants`, `/api/v1/data`, `/api/v1/optimization`, `/api/v1/forecast`, `/api/chat`) return HTTP `401`.

---

## CSV Upload & Regional XGBoost Forecasting

- **Required CSV columns:** `timestamp` (ISO 8601), `output_mw` (finite numeric MW). Optional: `region_code`, `temperature`, `humidity`, `wind_speed`, `cloud_cover`, `irradiance`.
- **History requirement:** Exactly **672 consecutive 15-minute observations** (7 days) with no duplicate timestamps and no missing intervals. Missing values are **never silently fabricated**.
- **Supported regional load models:**
  - `SOUTH_TN_TNEB` (`Asia/Kolkata`, `backend/app/models/xgboost_model_SOUTH_TN_TNEB.joblib.bak`)
  - `SWISS_GRID` (`Europe/Zurich`, `backend/app/models/xgboost_model.joblib.bak`)
- **Supported forecast targets:** `load` only. `solar`, `wind`, and `net_load` explicitly report as unsupported rather than duplicating the load forecast.
- **No silent fallback:** Missing models, insufficient history, incomplete 672-step windows, or unconfigured databases return structured HTTP `400`/`403`/`404`/`422`/`503` errors.
- **Direct-CSV mode (without Supabase):** You can validate and generate a genuine 96-step forecast via `POST /api/v1/forecast/predict` (proxied through `/api/forecast`). Responses explicitly indicate `data_source: "direct_csv"` and `persisted: false`.

---

## Demo vs. Real Functionality

| Area | Status | Notes |
|---|---|---|
| CSV validation & XGBoost 96-step load forecast | **Real** | Runs actual local `.joblib.bak` artifacts; no mock fallback |
| Direct-CSV → Dashboard forecast chart | **Real (non-persisted)** | Clearly marked `direct_csv`, `persisted: false` |
| Supabase persistence, Auth & strict RLS | **Implemented locally / pending live test** | Tested with mocked clients & ephemeral JWTs; needs live Supabase env |
| AI Chat (`/api/chat`) | **Real when `GROQ_API_KEY` set** | Protected by server-side Supabase session verification |
| Weather (`/api/weather`) | **Real when `OPENWEATHER_API_KEY` set** | Clearly labelled `SIMULATED` on fallback |
| Grid status, IEX prices, SCADA, scenarios, patterns | **Simulated** | Explicitly labelled; no live Indian grid / SCADA integration |

---

## Testing & Verification

```bash
# Backend tests (from inside backend/)
pytest -v

# Frontend tests
npm test -- --ci --watchAll=false

# TypeScript strict check
npx tsc --noEmit

# Production build
npm run build
```

---

## Deployment

- `docker-compose.yml` and `backend/Dockerfile` / `Dockerfile` define containerized frontend and backend services.
- Always configure explicit `CORS_ORIGINS`, `ENVIRONMENT=production`, `DEBUG=false`, `ALLOW_DEMO_AUTH=false`, and Supabase JWT verification keys before exposing the service.
- Note: `slowapi` rate limiting is in-memory per process; use Redis or an API gateway for multi-worker deployments.

---

## Project Reports & Provenance

Full audit, ML evaluation, runtime verification, and hardening history are preserved in the repository root:
- `POWERCAST_AI_COMPLETE_TECHNICAL_AUDIT.md`
- `STAGE_0_1_REPOSITORY_PREPARATION_AND_STABILIZATION.md`
- `STAGE_2_REAL_DATA_PIPELINE_AND_XGBOOST_DASHBOARD.md`
- `STAGE_2_1_FINAL_RUNTIME_VERIFICATION.md`
- `STAGE_3_ML_CREDIBILITY_REPRODUCIBILITY_AND_EVALUATION.md`
- `STAGE_3_1_XGBOOST_V2_DIAGNOSTIC_RESULTS.md`
- `STAGE_4_FRONTEND_COMPLETION_REPORT.md`
- `STAGE_5_SECURITY_AUTHENTICATION_REPORT.md`
- `STAGE_6_FINAL_HARDENING_AND_CODE_QUALITY_REPORT.md`
