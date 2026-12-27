# Stage 3: ML Model Credibility, Training Reproducibility and Evaluation

Date: 2026-12-25  
References: `POWERCAST_AI_COMPLETE_TECHNICAL_AUDIT.md`, `STAGE_0_1_REPOSITORY_PREPARATION_AND_STABILIZATION.md`, `STAGE_2_REAL_DATA_PIPELINE_AND_XGBOOST_DASHBOARD.md`, `STAGE_2_1_FINAL_RUNTIME_VERIFICATION.md`  
Repository Root: `D:\POWERCAST AI PROJECT\Powercast AI`

---

## 1. Original Model Provenance Findings

Read-only inspection of both `.joblib.bak` artifacts, `training_config*.json`, `output.txt`, `docs/AI_MODEL_ARCHITECTURE.md`, and local Git history (`9579bcd` → `a068ea5`) established the following:

### A. `xgboost_model_SOUTH_TN_TNEB.joblib.bak` (82,759,123 bytes)
- **Recovered from Git history (`9579bcd`, deleted in `a068ea5`):**
  - `POWERCAST AI/powercast_xgboost_training.py` (500 lines — the exact Colab training script matching `backend/app/models/output.txt`).
  - `POWERCAST AI/tneb_tamilnadu_load_6months_15min.csv` (17,472 data rows, 1,251,794 bytes, SHA-256 `10824aa4a9d74c29181043ff59e953650d1eae7edb2d844d51c41c6f94ff8edb`).
- **Date range:** `2024-01-01T00:00:00+00:00` to `2024-06-30T23:45:00+00:00` (17,472 consecutive 15-min rows, 0 missing values).
- **Architecture:** 96 independent `XGBRegressor` models (`n_estimators=200` each, `reg:squarederror`, 21 input features).
- **Hyperparameters declared in recovered script:** `max_depth=6`, `learning_rate=0.05`, `n_estimators=200`, `min_child_weight=3`, `subsample=0.8`, `colsample_bytree=0.8`, `gamma=0.1`, `reg_alpha=0.01`, `reg_lambda=1.0`, `tree_method='hist'`, `random_state=42`. *(Note: XGBoost 3.2.0 prints default values for some `tree_train_param` keys when deserializing older pickled estimators.)*
- **Optuna tuning:** **NOT used** for `SOUTH_TN_TNEB` (fixed hyperparameters).
- **Methodological flaws verified in `powercast_xgboost_training.py`:**
  1. **Scaler leakage:** `feature_means` and `feature_stds` were computed over the **entire** dataset (`X`) **before** splitting into train/calibration/test.
  2. **Boundary horizon overlap leakage:** `X_train` targets (`i..i+95`) overlap the first 95 rows of `X_calib`, and `X_calib` targets overlap the first 95 rows of `X_test` (no 96-step purge gap).
  3. **Test-set leakage during training:** `model.fit(..., eval_set=[(X_test, y_test[:, h])])` passed the test split into `fit()`.
  4. **Weather ignored:** The script ignored the CSV's `temperature`, `humidity`, `cloud_cover`, and `wind_speed` columns and hardcoded `[15.0, 50.0, 30.0, 5.0, 7.5]` with unguarded division by `0.0`.
  5. **Partial horizon reporting:** `horizon_mape` sliced `horizon_errors[:24]` (the first **6 hours**, 15m–6h) and labeled them `h1..h24`, omitting horizons `h25..h96` (6h–24h).
  6. **Conformal quantile approximation:** Used `np.percentile(residuals, q)` instead of the finite-sample conformal quantile `⌈(n + 1)(1 - α)⌉ / n`.
  7. **No baseline or empirical coverage reporting.**
- **Dataset authenticity caveat:** Although `tneb_tamilnadu_load_6months_15min.csv` exists in Git history, its real-world provenance is **unverified** — it has an exact `8000.00 MW` lower clamp and nearly identical weekday (`11304.41 MW`) vs weekend (`11371.21 MW`) means, with no official TANTRANSCO/SRLDC source attribution or URL.

### B. `xgboost_model.joblib.bak` — `SWISS_GRID` default (120,874,608 bytes)
- **Training script & dataset:** **NOT found** anywhere in the workspace, sibling directories, or Git history.
- **Verified artifact facts:** 96 `XGBRegressor` models (`n_estimators=500` each, 21 input features, `reg:squarederror`), stored `params` dictionary (`max_depth=7`, `learning_rate=0.0612`, `subsample=0.823`, `colsample_bytree=0.919`, `min_child_weight=5`, `gamma=0.0165`, `reg_alpha=0.00185`, `reg_lambda=0.656`, `n_estimators=500`), stored `feature_means` / `feature_stds` (with `1e-8` at indices `16–20`), and `conformal_margins` (`q80`, `q90`, `q95`).
- **Unverified claims:** Optuna tuning (`50` trials, `best_cv_mape=1.9093`), training date range, split strategy, and test metrics (`test_mape=0.9108%`, `test_mae=69.16 MW`, `coverage_90=91.04%`) exist **only** in `training_config.json` and `docs/AI_MODEL_ARCHITECTURE.md` and **cannot be reproduced** without the original Swiss script and dataset.

### C. Feature Importance Verification (Both Saved Artifacts)
Measured gain share aggregated across all 96 trees per artifact:
- **Weather features `f16`–`f20`:** **`0.00%` gain and `0` splits** in **both** `SWISS_GRID` and `SOUTH_TN_TNEB`.
- **Top gain contributors:**
  - `SWISS_GRID`: `hour_cos` (21.39%), `is_peak_hour` (18.82%), `weekday_sin` (12.79%), `hour_sin` (12.78%), `weekday_cos` (8.64%), `rolling_168h_mean` (6.38%).
  - `SOUTH_TN_TNEB`: `hour_cos` (20.88%), `hour_sin` (12.66%), `is_peak_hour` (11.49%), `lag_6h` (10.59%), `lag_24h` (8.20%), `lag_1h` (7.52%). Notably, `weekday_sin`, `weekday_cos`, and `is_weekend` each contribute only `0.03%` gain (reflecting the flat weekday/weekend load in the CSV).

---

## 2. Dataset Availability

- **Recovered read-only from Git commit `9579bcd` (NOT checked out into repo):** `tneb_tamilnadu_load_6months_15min.csv` (17,472 rows, Jan–Jun 2024, extracted only to conversation scratch dir for independent read-only evaluation). Real utility provenance remains unverified.
- **Unrecoverable:** The original `SWISS_GRID` training CSV and Optuna tuning script are absent from the repository and Git history.
- **Dataset requirements for credible retraining:**
  - Minimum **6–12+ months** (ideally 2 full years to capture summer/monsoon/winter seasonality and avoid tree extrapolation bias) of genuine **15-minute** electricity demand (`timestamp`, `output_mw`, `region_code`).
  - Verified source attribution, UTC/ISO8601 timestamps, documented missing-data handling, and no silent fabrication.
- **Publicly obtainable electricity-demand datasets:**
  - **Switzerland (`SWISS_GRID`):**
    - [ENTSO-E Transparency Platform](https://transparency.entsoe.eu/) — Actual Total Load (`12.1.G`), 15-minute resolution for `CH`.
    - [Open Power System Data (OPSD)](https://open-power-system-data.org/) — Time Series 15-minute single-index CSV (`CH_load_actual_entsoe_transparency`).
    - Swiss Federal Office of Energy / [opendata.swiss](https://opendata.swiss/) Energy Dashboard Switzerland CSVs.
  - **South Tamil Nadu (`SOUTH_TN_TNEB`):**
    - Regional/state demand reports from **Grid-India / NLDC** and **SRLDC** / **SRPC** (15-minute block operational/SEM accounts) and **TANTRANSCO SLDC** (`https://www.tantransco.org/`).
    - **Note:** Official public bulk 15-minute Tamil Nadu SCADA CSVs are harder to obtain than ENTSO-E `CH` data; Kaggle/community datasets exist (e.g., NLDC daily PSP aggregations or regional subsets) and must be verified for authenticity before claiming production accuracy. Regional data **is required** for South Tamil Nadu forecasting (load scale, evening peak, monsoon/cooling seasonality, and IST timezone differ sharply from Switzerland).
- **Mapping to the 21-feature schema:** Rename datetime column to `timestamp` (UTC/ISO8601), load MW column to `output_mw`, set `region_code` (`SWISS_GRID` or `SOUTH_TN_TNEB`), optionally join aligned `temperature` (°C), `humidity` (%), `cloud_cover` (%), and `wind_speed` (m/s). `backend/ml/features.py` computes the remaining lags, rolling stats, cyclic calendar encodings, and `temp_x_humidity` deterministically.

---

## 3. Training Pipeline Architecture (`backend/ml/`)

Implemented as an offline, modular package with zero changes to the working inference service or original artifacts:

- **`backend/ml/features.py`:** Exact 21-feature schema (`FEATURE_NAMES`), SHA-256 dataset hashing, UTC-to-local timezone conversion, strict consecutive 15-minute windowing (skips gap windows when `require_consecutive=True`), optional real-weather extraction (`use_weather_columns`), and `fit_scaler()` / `apply_scaler()` (zero-centering `std == 0.0`).
- **`backend/ml/train.py`:** 4-way **purged chronological splits**, train-only scaler fitting, validation-only early stopping, fixed `random_state` seed across all 96 `XGBRegressor` models, finite-sample split conformal calibration, Stage 1 `validate_model_artifact()` gate before saving, full provenance metadata JSON, and **non-overwrite safety** (`FileExistsError` if target files already exist).
- **`backend/ml/evaluate.py`:** Read-only evaluator computing overall & all-96 per-horizon regression metrics, 3 benchmark baselines, and empirical Q80/Q90/Q95 coverage & width.
- **`backend/ml/README.md`:** Usage documentation and provenance warnings.

---

## 4. Exact Feature and Target Definitions

Matches `backend/app/services/ml_inference.py` verbatim:

| # | Feature | Definition |
|---:|---|---|
| 0–3 | `lag_1h`, `lag_6h`, `lag_24h`, `lag_168h` | `history[-4]`, `history[-24]`, `history[-96]`, `history[-672]` |
| 4–7 | `rolling_24h_mean`, `rolling_24h_std`, `rolling_168h_mean`, `rolling_168h_std` | Mean & std over last 96 and 672 samples |
| 8–13 | `hour_sin/cos`, `weekday_sin/cos`, `month_sin/cos` | Cyclic encodings in region local timezone (`Europe/Zurich` or `Asia/Kolkata`) |
| 14–15 | `is_weekend`, `is_peak_hour` | Binary flags (`dow >= 5`; region-specific peak hours) |
| 16–20 | `temperature`, `humidity`, `cloud_cover`, `wind_speed`, `temp_x_humidity` | Optional aligned weather (`temp * humidity / 100`) or constant placeholders (`15, 50, 30, 5, 7.5`) |

- **Targets (`y`):** Direct multi-horizon matrix `(n_samples, 96)` predicting `load[anchor : anchor + 96]` (15 min to 24 h ahead).

---

## 5. Time-Series Evaluation Strategy

- **No random splitting.** Strictly chronological 4-way purged split (`make_purged_chronological_splits`):
  - Default fractions of usable samples: **65% train / 10% validation / 10% calibration / 15% test**.
  - **Purge gap of 96 steps (24 h)** inserted between every boundary (`train → val`, `val → calib`, `calib → test`) so no 96-step target window overlaps into the next split.
- **Metrics evaluated:** Overall & all-96 per-horizon MAPE (excluding zero targets safely), MAE (MW), RMSE (MW), signed bias (MW), plus key summaries at `15m`, `1h`, `3h`, `6h`, `12h`, `18h`, `24h`.
- **Benchmark baselines (identical test anchors):**
  - `persistence` (`load[anchor - 1]` repeated 96 steps)
  - `seasonal_naive_24h` (`load[anchor - 96 : anchor]`)
  - `seasonal_naive_168h` (`load[anchor - 672 : anchor - 576]`)

---

## 6. Conformal Calibration Methodology

- Implemented `compute_split_conformal_margins()` strictly on the held-out `calib` split using absolute residuals `|y_calib - y_calib_pred|` per horizon.
- Uses the exact **finite-sample split conformal quantile** `q_level = min(1.0, ceil((n + 1) * (1 - alpha)) / n)` with `np.quantile(..., method="higher")` for `alpha ∈ {0.20, 0.10, 0.05}` (`q80`, `q90`, `q95`).
- Evaluator reports both **empirical coverage (%)** vs nominal target and **interval width** (mean/median MW and % of mean load).
- **Important time-series caveat:** Exchangeability does not strictly hold under seasonal drift (as proven below on `SOUTH_TN_TNEB`, where empirical `q90` coverage dropped to `78.17%`). Adaptive conformal inference (ACI) or rolling recalibration should be considered in future model iterations.

---

## 7. Weather-Feature Recommendations

1. **Did weather contribute to existing models?** **No.** Gain = `0.00%` and splits = `0` for `f16`–`f20` in both saved artifacts.
2. **Would removing them require retraining?** **Yes** — changing the input vector from 21 to 16 features breaks the existing artifacts' `n_features_in_ == 21` contract and would require retraining new artifacts and updating `EXPECTED_N_FEATURES`. Keep the 21-feature contract unchanged for existing models.
3. **Are real weather observations and forecasts obtainable?** **Yes** — e.g., **Open-Meteo** (`/v1/forecast` supports `minutely_15` free for non-commercial use; archive ERA5 provides hourly historical reanalysis) or **OpenWeather** (already stubbed in backend config).
4. **How to align weather to 15-minute load:** Align strictly by forecast target timestamp in UTC; interpolate **hourly** historical reanalysis to 15-min only with documented linear/time interpolation and flag it; at inference time, supply **actual weather forecasts** for `anchor + h*15m` (never future observed weather, which causes leakage). Note that for Indian grid scale, use multiple representative load-center stations (e.g., Chennai, Coimbatore, Madurai) or population-weighted averages rather than one point.
5. **Is the current deterministic weather generation misleading?** **Yes, conceptually.** Although it has **zero numerical effect** on the two current models (because `f16`–`f20` have 0 splits), generating pseudo-random timestamp-seeded weather inside `_create_features_from_history()` could silently distort predictions if a future model **does** split on weather features. Replacing it with explicit weather-forecast injection (or clearly gated placeholders when `weather_mode == "constant_placeholders"`) is recommended for the next model version.

---

## 8. Existing vs Newly Measured Metrics

Independent read-only evaluation of **`backend/app/models/xgboost_model_SOUTH_TN_TNEB.joblib.bak`** on the recovered `tneb_tamilnadu_load_6months_15min.csv` (chronological last 20% = `3,341` samples, `2024-05-26T04:45Z` → `2024-06-29T23:45Z`, `weather_mode=constant_placeholders`):

| Metric | Historic JSON Claim | Newly Measured (Independent Eval) |
|---|---:|---:|
| Test MAPE | `2.4923%` | **`2.4923%`** |
| Test MAE | `323.24 MW` | **`323.24 MW`** |
| Test RMSE | `395.86 MW` | **`395.86 MW`** |
| Test Bias | *(not reported)* | **`-246.93 MW`** (systematic under-prediction) |
| Key Horizon MAPE | `h1=1.90% .. h24=2.84%` *(actually 15m–6h)* | `15m=1.90%`, `1h=2.10%`, `3h=2.60%`, `6h=2.84%`, `12h=2.98%`, `18h=2.15%`, `24h=1.99%` |
| Baseline: `persistence` | *(not reported)* | `MAPE=19.62%`, `MAE=2455.80 MW`, `RMSE=3024.31 MW` |
| Baseline: `seasonal_naive_24h` | *(not reported)* | **`MAPE=2.13%`, `MAE=267.15 MW`, `RMSE=334.32 MW`** *(beats XGBoost!)* |
| Baseline: `seasonal_naive_168h` | *(not reported)* | **`MAPE=2.18%`, `MAE=273.61 MW`, `RMSE=339.01 MW`** *(beats XGBoost!)* |
| `q80` coverage / mean width | *(not reported)* | **`64.94%`** (`-15.06 pp` vs 80%) / `774.2 MW` (`5.99%`) |
| `q90` coverage / mean width | *(not reported)* | **`78.17%`** (`-11.83 pp` vs 90%) / `993.8 MW` (`7.69%`) |
| `q95` coverage / mean width | *(not reported)* | **`86.47%`** (`-8.53 pp` vs 95%) / `1178.6 MW` (`9.12%`) |

**Key takeaway:** Our independent evaluation **exactly reproduced** the historic `SOUTH_TN_TNEB` JSON numbers — **and exposed two critical scientific weaknesses**: (1) the saved XGBoost model **underperforms simple 24h and 168h seasonal naive baselines** on the test window due to `-246.93 MW` bias (non-stationary May–June peak load), and (2) the conformal intervals **under-cover by 8.5–15.1 percentage points**.

**`SWISS_GRID` (`xgboost_model.joblib.bak`):** No independent re-evaluation could be run because the Swiss dataset and training script are absent; its JSON metrics (`0.9108%` MAPE, `69.16 MW` MAE, `91.04%` coverage) remain **unverified historic claims**.

---

## 9. Files Created or Modified

**Created (6 files):**
- `backend/ml/__init__.py`
- `backend/ml/features.py`
- `backend/ml/evaluate.py`
- `backend/ml/train.py`
- `backend/ml/README.md`
- `backend/tests/test_ml_training_pipeline.py`
- *(plus this report `STAGE_3_ML_CREDIBILITY_REPRODUCIBILITY_AND_EVALUATION.md`)*

**Modified:** None. Zero changes to original `.joblib.bak` artifacts, `ml_inference.py`, `model_registry.py`, frontend files, lockfiles, `requirements.txt`, or Git history (`HEAD` remains `a068ea5`).

---

## 10. Remaining Blockers & Decisions Requiring Input

1. **Confirm dataset authenticity & approve retraining:** Do you want to obtain verified multi-season public data (e.g., ENTSO-E / OPSD 15-min `CH` for `SWISS_GRID`, and official Grid-India/SRLDC/TANTRANSCO data for `SOUTH_TN_TNEB`) before approving a Stage 3 retraining run into a new versioned model directory?
2. **Handle `tneb_tamilnadu_load_6months_15min.csv`:** Confirm whether you know its original source (the exact `8000.00 MW` floor and flat weekday/weekend mean suggest it may be synthetic/clamped) — do **not** present it as verified live TANTRANSCO telemetry without provenance.
3. **Weather & schema version decision:** For future v2 models, decide whether to (a) wire genuine weather observations + forecasts (`--use-weather`), or (b) drop unused weather features cleanly in a v2 16-feature contract.
4. **Conformal recalibration:** Given the `-11.83 pp` empirical `q90` under-coverage on `SOUTH_TN_TNEB`, approve whether future v2 models should adopt adaptive/rolling conformal calibration and/or residual/difference targets (`load[t+h] - load[t+h-96]`) so trees can extrapolate seasonal load shifts and beat the `seasonal_naive_24h` baseline.
5. **UI claim honesty (Stage 4):** Update any dashboard/README wording implying `SOUTH_TN_TNEB` achieves calibrated 90% coverage or beats baselines, or implying `SWISS_GRID`'s `0.91%` MAPE is independently reproduced.
