<div align="center">

<h1>PowerCast AI — Short-Term Grid-Level Load Forecasting System Using a Multi-Horizon Ensemble with XGBoost</h1>

<p>
  <strong>Published Final-Year Electrical &amp; Electronics Engineering (EEE) Capstone Project — an end-to-end 15-minute electricity demand forecasting and analytics platform built with 96 direct XGBoost regressors, conformal uncertainty intervals, FastAPI, Next.js 15, Groq LLM, and optional Supabase persistence.</strong>
</p>

<p>
  <sub><em>Refurbished v1.0 software codebase accompanying the original college capstone report (which also documented an ESP32 IoT hardware sensing prototype).</em></sub>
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
  <a href="#application-screenshots">Screenshots</a> •
  <a href="#project-overview">Overview</a> •
  <a href="#system-architecture">Architecture</a> •
  <a href="#xgboost-model-architecture">XGBoost Details</a> •
  <a href="#model-evaluation-results">ML Results</a> •
  <a href="#original-capstone-hardware-setup">Hardware</a> •
  <a href="#quick-start">Quick Start</a> •
  <a href="#limitations">Limitations</a>
</p>

</div>

---

## Application Screenshots

<div align="center">

<img src="assets/screenshots/03-forecasts-waveform.png" alt="PowerCast AI 96-Step XGBoost Load Forecast Waveform with Q10-Q90 Conformal Band" width="96%">
<p><em><strong>24-Hour XGBoost Load Forecast (Real Backend Inference):</strong> 96 × 15-minute point predictions with shaded <code>Q10–Q90</code> (nominal 90%) conformal uncertainty band generated from a 672-row synthetic <code>SOUTH_TN_TNEB</code> test CSV.</em></p>

</div>

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="assets/screenshots/01-command-center.png" alt="PowerCast AI Command Center view" width="100%">
      <p><sub><strong>Command Center (Overview):</strong> Real FastAPI health check (<code>API: ONLINE</code>, <code>ML MODEL: LOADED</code>, <code>DATABASE: MOCK / OFF</code>), live <strong>OpenWeather</strong> telemetry (Chennai), and clearly labeled simulated grid load curve &amp; frequency.</sub></p>
    </td>
    <td width="50%" align="center" valign="top">
      <img src="assets/screenshots/02-dashboard-upload.png" alt="PowerCast AI Dashboard CSV Upload and Region Selection" width="100%">
      <p><sub><strong>Dashboard (CSV Upload &amp; Inference):</strong> Regional XGBoost model selector (<code>SOUTH_TN_TNEB [.bak]</code> / <code>SWISS_GRID [.bak]</code>), plant metadata inputs, and validated 672-row 15-minute CSV dropzone.</sub></p>
    </td>
  </tr>
</table>

---

## Project Overview

**PowerCast AI** *(Final-Year EEE Capstone)* forecasts regional electrical load **24 hours ahead** at **15-minute resolution** (`96` direct forecast steps) from the preceding **7 days** (`672` consecutive observations) of historical demand data.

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

## XGBoost Model Architecture

### 1. Multi-Horizon Design & 21 Engineered Features
Each regional artifact stores **96 independent XGBoost regressors** (one specialist model per 15-minute forecast horizon `h = 1..96`, covering 24 hours):

| Feature Group | Count | Exact Features |
|---|---:|---|
| **Load Lags** | `4` | `lag_1h` (4 steps), `lag_6h` (24 steps), `lag_24h` (96 steps), `lag_168h` (672 steps) |
| **Rolling Statistics** | `4` | `rolling_mean_24h`, `rolling_std_24h`, `rolling_mean_168h`, `rolling_std_168h` |
| **Cyclical / Calendar** | `8` | `hour_sin`, `hour_cos`, `dow_sin`, `dow_cos`, `month_sin`, `month_cos`, `is_weekend`, `is_peak_hour` |
| **Weather Slots** | `5` | `temperature`, `humidity`, `wind_speed`, `cloud_cover`, `irradiance` |
| **Total** | **`21`** | Standardized using train-only means/stds (zero-variance features safely zero-centered) |

### 2. Documented Optuna Tuning (`SWISS_GRID` Historical Metadata)
> **Provenance Note:** The original `SWISS_GRID` training dataset is absent from the repository; the parameters and metrics below are **documented historical artifact metadata** (from [`docs/AI_MODEL_ARCHITECTURE.md`](docs/AI_MODEL_ARCHITECTURE.md)), not independently re-verified against live grid telemetry.

- **Tuning setup:** `50` Optuna trials · Objective: CV MAPE · Best CV MAPE: `1.91%` · Tuning time: `1.21 min`
- **Selected hyperparameters:** `max_depth=7`, `learning_rate=0.0612`, `subsample=0.823`, `colsample_bytree=0.919`, `min_child_weight=5`, `gamma=0.0165`, `reg_alpha=0.00185`, `reg_lambda=0.656`, `n_estimators=500`
- **Reported historical test metrics:** Test MAPE `0.91%` · MAE `69.16 MW` · Q90 coverage `91.04%` · Inference `157.83 ms`
- **Reported horizon MAPE:** `15m`: `0.93%` · `3h`: `0.91%` · `6h`: `0.89%` · `12h`: `0.90%` · `18h`: `0.96%` · `24h`: `0.95%`

> **Transparency on Model Comparisons:** No verified evidence exists in this repository that other model families (e.g., LSTM, Prophet, ARIMA, Random Forest) were trained and benchmarked prior to selecting XGBoost. The recorded comparisons below evaluate **3 naive baselines** and **3 XGBoost architectures** on identical held-out timestamps.

---

## Model Evaluation Results

Diagnostic benchmark executed in [`backend/ml/experiments/run_stage3_1_diagnostic.py`](backend/ml/experiments/run_stage3_1_diagnostic.py) ([`results.json`](backend/ml/experiments/stage3_1_v2_diagnostic/results.json)) on a recovered **unverified** 6-month Tamil Nadu dataset (`17,472` consecutive 15-min rows, `2024-01-01` → `2024-06-30`, `16,704` supervised windows).

> **Dataset Provenance Warning:** This diagnostic CSV is **not** verified TANTRANSCO/TNEB utility telemetry. Results are reported strictly for reproducible engineering benchmarking.

### 1. Strict Purged Chronological Splits (`96`-step / 24h Purge Gap)

| Split | Samples | UTC Anchor Start | UTC Anchor End |
|---|---:|---|---|
| `train` | `10,670` | `2024-01-08T00:00Z` | `2024-04-28T03:15Z` |
| `val` | `1,641` | `2024-04-29T03:30Z` | `2024-05-16T05:30Z` |
| `calib` *(conformal only)* | `1,641` | `2024-05-17T05:45Z` | `2024-06-03T07:45Z` |
| **`test` *(held-out once)*** | **`2,464`** | **`2024-06-04T08:00Z`** | **`2024-06-29T23:45Z`** |

### 2. Master Benchmark Comparison (`n = 2,464` Test Windows)

| Method | MAPE (%) | MAE (MW) | RMSE (MW) | Bias (MW) | Q80 Cov | Q90 Cov | Q95 Cov | Q90 Width (MW) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `persistence` | `19.614` | `2,455.72` | `3,024.73` | `+14.86` | — | — | — | — |
| **`seasonal_naive_24h`** | **`2.115`** | **`265.56`** | **`331.56`** | **`+3.13`** | — | — | — | — |
| `seasonal_naive_168h` | `2.159` | `270.65` | `334.68` | `+1.23` | — | — | — | — |
| `existing_south_tn_bak` *(original artifact)* | `2.537` | `329.84` | `402.38` | `-253.07` | `63.62%` | `77.27%` | `85.88%` | `993.8` |
| `exp_a_direct_purged_nowx` | `4.517` | `593.45` | `700.25` | `-530.97` | `72.07%` | `84.77%` | `91.82%` | `1,849.0` |
| `exp_b_residual_24h_nowx` | `2.123` | `266.47` | `332.74` | `+27.10` | `78.85%` | **`90.99%`** | **`95.84%`** | `1,117.2` |
| `exp_c_residual_24h_anchor_wx` | `2.122` | `266.33` | `332.57` | `+28.05` | **`78.91%`** | **`90.94%`** | **`95.86%`** | `1,116.2` |

### 3. Key-Horizon MAPE (%)

| Method | `15m` | `1h` | `3h` | `6h` | `12h` | `18h` | `24h` |
|---|---:|---:|---:|---:|---:|---:|---:|
| `persistence` | `2.258` | `4.277` | `11.627` | `21.566` | `30.914` | `21.569` | `2.108` |
| `seasonal_naive_24h` | `2.114` | `2.113` | `2.113` | `2.112` | `2.115` | `2.118` | `2.108` |
| `seasonal_naive_168h` | `2.159` | `2.159` | `2.154` | `2.156` | `2.161` | `2.160` | `2.157` |
| `existing_south_tn_bak` | `1.891` | `2.122` | `2.654` | `2.941` | `3.112` | `2.123` | `2.005` |
| `exp_a_direct_purged_nowx` | `2.323` | `2.960` | `4.804` | `5.879` | `5.975` | `2.991` | `2.419` |
| `exp_b_residual_24h_nowx` | `1.906` | `2.125` | `2.121` | `2.124` | `2.126` | `2.128` | `2.117` |
| **`exp_c_residual_24h_anchor_wx`** | **`1.745`** | `2.122` | `2.123` | `2.122` | `2.126` | `2.130` | `2.113` |

**Key Takeaways:**
- Residual learning (`target = load[t+h] - load[t+h-96]`) + finite-sample split conformal calibration reduced MAE by **19.2%** vs. the original artifact, improved `Q90` coverage from **`77.27%` → `90.94%`**, and outperformed `seasonal_naive_24h` at the `15m` horizon (`1.745%` vs. `2.114%`).
- Because the diagnostic dataset is unverified, experimental V2 artifacts were **not** promoted to production.

---

## Original Capstone Hardware Setup

> **Version Distinction Note:** The hardware prototype and circuit architecture below were built and documented in Chapter 4 of the **original college capstone report** (paired with an earlier FastAPI + Streamlit dashboard). This repository contains the **refurbished v1.0 software platform** (Next.js 15 + FastAPI + validated CSV ingestion + Groq LLM + optional Supabase Auth/RLS). Live ESP32/SCADA streaming is **not** connected in this v1.0 web codebase.

### Hardware Connection Block Diagram (Report Fig. 4.1)

```mermaid
flowchart LR
    classDef ac fill:#1E293B,stroke:#F59E0B,stroke-width:2px,color:#ffffff
    classDef sens fill:#0F766E,stroke:#2DD4BF,stroke-width:1.5px,color:#ffffff
    classDef mcu fill:#0C203A,stroke:#38BDF8,stroke-width:2px,color:#ffffff
    classDef api fill:#153052,stroke:#ffffff,stroke-width:1.5px,color:#ffffff

    AC["AC Source &amp; Load<br/>(Test Bulb / Appliance)"]:::ac -->|"Series (Live Line)"| ACS["ACS712<br/>Current Sensor<br/>(5A, 185 mV/A)"]:::sens
    AC -. "Parallel (Mains Voltage)" .-> ZMPT["ZMPT101B<br/>Voltage Sensor<br/>(Isolated Transformer)"]:::sens
    PSU["5V DC Power Supply"]:::ac -->|"VIN / GND"| ESP["ESP32 Dev Board<br/>240 MHz · 12-bit ADC · Wi-Fi"]:::mcu
    ACS -->|"Analog OUT → GPIO34"| ESP
    ZMPT -->|"Analog OUT → GPIO35"| ESP
    ESP -->|"JSON over Wi-Fi<br/>P = V_RMS × I_RMS × cos(φ)"| BE["FastAPI Backend<br/>(Capstone v0 Pipeline)"]:::api
```

### Bench-Top Prototype (Report Fig. 4.8)

<div align="center">
  <img src="assets/hardware/01-esp32-hardware-prototype.jpg" alt="Original ESP32 bench-top hardware prototype for PowerCast AI capstone" width="80%">
  <p><em><strong>Original Capstone Hardware Prototype:</strong> Compact bench-top ESP32 setup using a breadboard for low-voltage signal paths, indicator LED test loads, and isolated sensor interfacing as documented in Chapter 4 of the college report.</em></p>
</div>

### Components & Implementation Summary (Report Chapters 2 & 4)

| Component | Spec / Role | Connection |
|---|---|---|
| **ESP32 Dev Board** | 240 MHz dual-core Xtensa LX6, 12-bit SAR ADCs, integrated Wi-Fi | Central controller & JSON transmitter (`5 V DC` supply) |
| **ACS712 Current Sensor** | Hall-effect isolated AC current sensing (`5 A` variant, `185 mV/A`) | Wired in **series** with live AC line → **`GPIO34`** |
| **ZMPT101B Voltage Sensor** | Toroidal isolation transformer for scaled-down AC voltage | Wired in **parallel** with AC load → **`GPIO35`** |
| **AC Test Load** | Resistive bulb test load (report discusses mixed resistive-inductive profiling) | Connected downstream of ACS712 |
| **Power & Prototyping** | Regulated `5 V DC` supply, breadboard, jumper wires, USB cable | Low-voltage logic isolated from mains wiring |

**Hardware Implementation (from the Capstone Report):**
- One ESP32 core continuously samples analog voltage and current waveforms through the internal 12-bit ADCs while the second core handles IEEE 802.11 b/g/n Wi-Fi communication.
- Active power is computed on-device using `P = V_RMS × I_RMS × cos(φ)` (accounting for lagging power factor on mixed resistive-inductive loads).
- Measurements are serialized as JSON payloads and transmitted over Wi-Fi to the backend API, while keeping the ESP32 centered between sensor modules to shorten analog wiring and reduce mains/RF EMI.

---

## Repository Structure

```text
PowerCast-AI/
├── app/                         # Next.js 15 App Router pages & API routes (/api/chat, /api/weather, /api/forecast)
├── assets/
│   ├── screenshots/             # README UI screenshots (Forecasts, Command Center & Dashboard)
│   └── hardware/                # Original ESP32 capstone prototype photo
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
