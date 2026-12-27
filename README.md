<div align="center">

<h1>GridSense AI — Electricity Load Forecasting &amp; Grid Analytics</h1>

<p>
  <strong>Final-Year Electrical &amp; Electronics Engineering (EEE) Capstone Project — an end-to-end 15-minute electricity demand forecasting and analytics platform built with 96 direct XGBoost regressors, conformal uncertainty intervals, FastAPI, Next.js 15, Groq LLM, and optional Supabase persistence.</strong>
</p>

<p>
  <sub><em>Archived capstone edition (v1.0, repo: PowerCast-AI) — kept separate from future production-focused AI/ML portfolio iterations.</em></sub>
</p>

<p>
  <img src="https://img.shields.io/badge/Python-3.10-0C203A?style=for-the-badge&logo=python&logoColor=white" alt="Python 3.10">
  <img src="https://img.shields.io/badge/XGBoost-3.2.0-0F766E?style=for-the-badge" alt="XGBoost 3.2.0">
  <img src="https://img.shields.io/badge/FastAPI-0.115.0-0F766E?style=for-the-badge&logo=fastapi&logoColor=white" alt="FastAPI 0.115.0">
  <img src="https://img.shields.io/badge/Next.js-15.5.31-0C203A?style=for-the-badge&logo=nextdotjs&logoColor=2DD4BF" alt="Next.js 15.5.31">
  <img src="https://img.shields.io/badge/TypeScript-5-153052?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Groq_LLM-gpt--oss--120b-1E406B?style=for-the-badge" alt="Groq LLM">
  <img src="https://img.shields.io/badge/Supabase-Optional_Auth_%26_RLS-0F766E?style=for-the-badge&logo=supabase&logoColor=white" alt="Supabase">
  <img src="https://img.shields.io/badge/Docker-Ready-0C203A?style=for-the-badge&logo=docker&logoColor=2DD4BF" alt="Docker">
</p>

<p>
  <a href="#project-overview">Overview</a> •
  <a href="#real-vs-simulated-features">Features</a> •
  <a href="#system-architecture">Architecture</a> •
  <a href="#model-evaluation-results">ML Results</a> •
  <a href="#repository-structure">Structure</a> •
  <a href="#quick-start">Quick Start</a> •
  <a href="#docker-configuration">Docker</a> •
  <a href="#limitations">Limitations</a>
</p>

</div>

---

## Project Overview

**GridSense AI** *(Final-Year EEE Capstone)* forecasts regional electrical load **24 hours ahead** at **15-minute resolution** (`96` direct forecast steps) from the preceding **7 days** (`672` consecutive observations) of historical demand data.

Key engineering highlights:
- **Direct Multi-Horizon ML Pipeline:** 96 horizon-specific XGBoost regressors per regional model (`SOUTH_TN_TNEB` in `Asia/Kolkata`, `SWISS_GRID` in `Europe/Zurich`) with 21 engineered lag, rolling, and calendar features.
- **Strict Input Validation & Zero Silent Mock Fallback:** Rejects wrong columns (`HTTP 422`), short windows (`HTTP 400`), duplicates, gaps, and non-finite values instead of fabricating predictions.
- **Conformal Uncertainty Intervals:** Outputs `Q10`–`Q90` uncertainty bounds around every predicted step.
- **Honest Health & Telemetry Separation:** Distinguishes real FastAPI health, loaded XGBoost artifacts, and live OpenWeather data from clearly labeled simulated grid/demo views.
- **Live LLM Grid Assistant:** Context-aware chat powered by **Groq** (`openai/gpt-oss-120b`) for power grid questions and forecast interpretation.
- **Security Foundation:** Supabase JWT/JWKS verification, ownership checks, and strict SQL RLS migrations (with an explicit dev-only local demo mode for zero-login testing).

---

## Real vs. Simulated Features

Every tab in the UI explicitly labels its data source so simulated demos are never misrepresented as live utility telemetry:

| Module / Tab | Purpose | Data Source |
|---|---|---|
| **Dashboard** | Regional model selector, 672-row CSV upload, XGBoost trigger | **REAL** (FastAPI validation + XGBoost inference) |
| **Forecasts** | Interactive 24-hour (`96`-step) waveform & `Q10`–`Q90` band | **REAL** (direct XGBoost output) |
| **Command** | System overview, health check, weather, sample daily curve | **Mixed:** Health & OpenWeather **REAL**; grid frequency/reserves **SIMULATED** |
| **AI Chat (`>_`)** | Grid operations & forecasting Q&A | **REAL** (Groq `openai/gpt-oss-120b`) |
| **Plants** | Plant asset CRUD demo | **Mock / in-memory** (Supabase optional) |
| **Scenarios** | 200-sample Monte Carlo draws & static pattern catalog | **SIMULATED** |
| **Optimize** | Advisory recommendation cards (template / Groq) | **Advisory only** (no SCADA/generator control) |

---

## System Architecture

```mermaid
flowchart LR
    classDef fe fill:#0C203A,stroke:#2DD4BF,stroke-width:2px,color:#ffffff
    classDef api fill:#0F766E,stroke:#ffffff,stroke-width:1.5px,color:#ffffff
    classDef ml fill:#153052,stroke:#38BDF8,stroke-width:2px,color:#ffffff
    classDef ext fill:#1E293B,stroke:#94A3B8,stroke-width:1.5px,color:#ffffff

    UI["Next.js 15 Dashboard<br/>(TypeScript + Recharts)"]:::fe --> API["FastAPI Backend<br/>Validation &amp; Routing"]:::api
    API --> FE["21-Feature Pipeline<br/>(672 × 15-min window)"]:::ml
    FE --> XGB["96 XGBoost Regressors<br/>+ Conformal Q10–Q90"]:::ml
    XGB --> API
    API --> UI
    UI --> GROQ["Groq LLM<br/>(openai/gpt-oss-120b)"]:::ext
    UI --> WX["OpenWeather API<br/>(Live Weather)"]:::ext
    API -. "Optional" .-> SB["Supabase<br/>(Postgres + Auth + RLS)"]:::ext
```

---

## Model Evaluation Results

Diagnostic benchmark executed with **strict chronological splits**, **96-step purge gaps** between every boundary, train-only preprocessing, and held-out test evaluation (`n = 2,464` windows) on a recovered **unverified** 6-month Tamil Nadu dataset (`17,472` rows):

> **Dataset Provenance Note:** The recovered diagnostic CSV is **not** verified TANTRANSCO/TNEB utility telemetry. These metrics are reported transparently for engineering benchmarking — not as live operational accuracy guarantees.

| Method | MAPE (%) | MAE (MW) | RMSE (MW) | Q90 Coverage |
|---|---:|---:|---:|---:|
| Persistence baseline | `19.61%` | `2,455.7` | `3,024.7` | — |
| **Seasonal naive (24h)** | **`2.12%`** | **`265.6`** | **`331.6`** | — |
| Seasonal naive (168h) | `2.16%` | `270.7` | `334.7` | — |
| Existing `SOUTH_TN_TNEB.joblib.bak` | `2.54%` | `329.8` | `402.4` | `77.3%` *(under-covered)* |
| **Diagnostic V2 Residual XGBoost + Weather** | `2.12%` | `266.3` | `332.6` | **`90.9%` *(calibrated)*** |

**Key Engineering Takeaways:**
- Reproducible residual-learning (`target = load[t+h] - load[t+h-96]`) + finite-sample split conformal calibration reduced MAE by **19.2%** versus the original `.joblib.bak` artifact and achieved **90.9%** empirical `Q90` coverage (beating the 24h baseline at the 15-minute horizon: `1.75%` vs `2.11%`).
- `SWISS_GRID` artifact metadata records `0.91%` MAPE historically, though its original training dataset is absent from the repository and is treated as unverified historical metadata.
- Reproducible diagnostic code & metrics: [`backend/ml/experiments/run_stage3_1_diagnostic.py`](backend/ml/experiments/run_stage3_1_diagnostic.py) and [`results.json`](backend/ml/experiments/stage3_1_v2_diagnostic/results.json).

---

## Repository Structure

```text
PowerCast-AI/
├── app/                         # Next.js 15 App Router pages & API routes (/api/chat, /api/weather, /api/forecast)
├── components/                  # Modular UI components (command center, dashboard, forecasts, plants, scenarios, optimize)
├── lib/                         # API client, Zustand stores, CSV parser/validator, Supabase helpers
├── __tests__/                   # Frontend Jest suites (21 tests across 5 suites)
├── backend/
│   ├── app/
│   │   ├── api/                 # FastAPI route handlers (forecast, data, plants, assets, grid, optimization, weather)
│   │   ├── core/                # Config, JWT/JWKS auth, Supabase client & mock fallback
│   │   ├── models/              # Regional XGBoost .joblib.bak artifacts (Git LFS)
│   │   └── services/            # Model registry, artifact validation, inference service
│   ├── ml/                      # Training, evaluation & Stage 3.1 diagnostic experiment code
│   ├── tests/                   # Backend pytest suites (74 tests)
│   ├── Dockerfile               # FastAPI + XGBoost container recipe
│   └── requirements.txt         # Pinned Python 3.10 dependencies
├── supabase/                    # SQL schema & RLS security migrations
├── docs/AI_MODEL_ARCHITECTURE.md
├── Dockerfile                   # Next.js container recipe
├── docker-compose.yml           # Local multi-container orchestration template
├── .env.local.example           # Safe frontend environment template
├── backend/.env.example         # Safe backend environment template
└── SETUP.md                     # Detailed setup instructions
```

---

## Quick Start

### Prerequisites
- **Node.js** 18+ (tested with Node 24 / npm)
- **Python 3.10**
- **Git LFS** (to download the two `.joblib.bak` XGBoost models: `~194 MB` total)

### 1. Clone with Git LFS
```bash
git clone https://github.com/itzzkishore/PowerCast-AI.git
cd PowerCast-AI
git lfs pull
```

### 2. Configure Environment (Local Demo Mode)
Copy `.env.local.example` → `.env.local` and `backend/.env.example` → `backend/.env`.  
For zero-login local demo mode (with optional live Groq & OpenWeather):
```env
# .env.local
NEXT_PUBLIC_API_URL=http://localhost:8000
NEXT_PUBLIC_ALLOW_DEMO_AUTH=true
GROQ_API_KEY=
GROQ_MODEL=openai/gpt-oss-120b
OPENWEATHER_API_KEY=
```
```env
# backend/.env
ENVIRONMENT=development
ALLOW_DEMO_AUTH=true
OPENWEATHER_API_KEY=
GROQ_API_KEY=
GROQ_MODEL=openai/gpt-oss-120b
```

### 3. Run Backend & Frontend (Windows PowerShell)
```powershell
# Terminal 1 — FastAPI Backend
cd backend
py -3.10 -m venv venv
.\venv\Scripts\pip.exe install -r requirements.txt
.\venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

# Terminal 2 — Next.js Frontend
npm.cmd ci
npm.cmd run dev
```
Open **`http://localhost:3000`**.

### 4. Verification Suite
```powershell
# Backend tests (74 passed)
cd backend; .\venv\Scripts\python.exe -m pytest -v

# Frontend tests (5/5 suites, 21/21 passed) & TypeScript check
npx.cmd jest --ci --watchAll=false
npx.cmd tsc --noEmit
```

---

## Docker Configuration

Container build recipes are included for reproducible deployment:
- `Dockerfile` (Next.js frontend)
- `backend/Dockerfile` (FastAPI + XGBoost backend)
- `docker-compose.yml` (combined orchestration)

```bash
docker compose up --build
```

---

## Limitations

- **No live SCADA / utility grid feed:** Frequency, reserves, and Command Center curves are explicitly marked simulated.
- **Unverified dataset provenance:** Original `SWISS_GRID` training data is unavailable, and the recovered Tamil Nadu diagnostic CSV is unverified utility data.
- **Plant metadata vs. ML input:** Plant type (`solar`/`wind`/`thermal`/`hydro`/`nuclear`), name, and capacity are metadata only; the XGBoost models forecast **total regional electrical load**.
- **Production Auth:** Demo mode is strictly disabled when `NODE_ENV=production` / `ENVIRONMENT=production`; multi-user deployment requires configuring a live Supabase project and applying the SQL migrations.

---

<div align="center">
  <sub>Built by <a href="https://github.com/itzzkishore">Kishorekumar S</a> · Final-Year EEE Capstone Project (2026)</sub>
</div>
