# Stage 3.1: XGBoost V2 Diagnostic Experiment Results

Date: 2026-12-25  
References: `POWERCAST_AI_COMPLETE_TECHNICAL_AUDIT.md`, `STAGE_3_ML_CREDIBILITY_REPRODUCIBILITY_AND_EVALUATION.md`  
Experiment Directory: `backend/ml/experiments/stage3_1_v2_diagnostic/`

> **DATASET PROVENANCE WARNING:** All experiments below were run on `tneb_tamilnadu_load_6months_15min.csv` (recovered read-only from local Git commit `9579bcd`), treated strictly as an **UNVERIFIED diagnostic dataset**. It is **NOT** verified TANTRANSCO/TNEB utility telemetry, and these results must **NOT** be cited as real-world operational accuracy.

---

## 1. Dataset Handling & Limitations

| Property | Value |
|---|---|
| File | `tneb_tamilnadu_load_6months_15min.csv` (extracted read-only to scratch) |
| SHA-256 | `10824aa4a9d74c29181043ff59e953650d1eae7edb2d844d51c41c6f94ff8edb` |
| Row count | `17,472` consecutive 15-minute observations (`0` missing, `0` interpolated) |
| Date range | `2024-01-01T00:00:00+00:00` → `2024-06-30T23:45:00+00:00` |
| Supervised windows | `16,704` (`lookback=672`, `horizon=96`) |
| Known limitations | Exact `8000.00 MW` lower clamp; flat weekday (`11304.41 MW`) vs weekend (`11371.21 MW`) mean; single 6-month seasonal slice (Jan–Jun); no official utility source attribution. |

---

## 2. Experimental Methodology, Splits & Purge Boundaries

All 4 baselines/reference models and 3 new XGBoost experiments were evaluated on the **exact same held-out chronological test window** with:
- **No test leakage:** `feature_means` and `feature_stds` fit strictly on `train` only; zero-variance features zero-centered (`0.0`); early stopping and hyperparameter screening performed strictly on `val` only; `test` touched once at final evaluation.
- **96-step (24-hour) purge gap** between every consecutive split boundary (`train → val`, `val → calib`, `calib → test`) so no 96-step target window overlaps into the next split.
- **Fixed seed:** `random_state = 42`, `xgboost 3.2.0`, `early_stopping_rounds = 25`.
- **Finite-sample split conformal quantile** on `calib` only: `q_level = min(1.0, ceil((n + 1) * (1 - alpha)) / n)` with `np.quantile(..., method="higher")`.

| Split | Index Range | Samples | UTC Anchor Start | UTC Anchor End |
|---|---|---:|---|---|
| `train` | `0..10670` | `10,670` | `2024-01-08T00:00Z` | `2024-04-28T03:15Z` |
| *(purge gap)* | `10670..10766` | `96` | — | — |
| `val` | `10766..12407` | `1,641` | `2024-04-29T03:30Z` | `2024-05-16T05:30Z` |
| *(purge gap)* | `12407..12503` | `96` | — | — |
| `calib` | `12503..14144` | `1,641` | `2024-05-17T05:45Z` | `2024-06-03T07:45Z` |
| *(purge gap)* | `14144..14240` | `96` | — | — |
| **`test`** | **`14240..16704`** | **`2,464`** | **`2024-06-04T08:00Z`** | **`2024-06-29T23:45Z`** |

### Approaches Compared
1. `persistence` — last observed value (`load[a - 1]`) repeated 96 steps.
2. `seasonal_naive_24h` — previous day same time (`load[a - 96 + h]`).
3. `seasonal_naive_168h` — previous week same time (`load[a - 672 + h]`).
4. `existing_south_tn_bak` — original `xgboost_model_SOUTH_TN_TNEB.joblib.bak` evaluated read-only *(note: originally trained through May 2024 with leaked scaler and test-set `eval_set`)*.
5. **Exp A (`exp_a_direct_purged_nowx`)** — direct multi-horizon XGBoost (`target = load[t+h]`), purged splits, train-only scaler, no weather (`mean_best_iter=170.7`, `23.86s`).
6. **Exp B (`exp_b_residual_24h_nowx`)** — residual-learning XGBoost (`target = load[t+h] - load[t+h-96]`), added back to `seasonal_naive_24h`, no weather (`max_depth=6` selected on `val`, `mean_best_iter=8.9`, `5.67s`).
7. **Exp C (`exp_c_residual_24h_anchor_wx`)** — residual-learning XGBoost with CSV weather columns sampled strictly at **forecast anchor time** (no future observed weather leakage; `max_depth=6` selected on `val`, `mean_best_iter=9.3`, `7.36s`).

---

## 3. Master Comparison Table (Identical Unverified Test Set, `n = 2,464`)

| Method | MAPE (%) | MAE (MW) | RMSE (MW) | Bias (MW) | `h96` (24h) MAPE | Q80 Cov | Q90 Cov | Q95 Cov | Q90 Width (MW) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `persistence` | `19.614` | `2455.72` | `3024.73` | `+14.86` | `2.108%` | — | — | — | — |
| **`seasonal_naive_24h`** | **`2.115`** | **`265.56`** | **`331.56`** | **`+3.13`** | `2.108%` | — | — | — | — |
| `seasonal_naive_168h` | `2.159` | `270.65` | `334.68` | `+1.23` | `2.157%` | — | — | — | — |
| `existing_south_tn_bak` *(leaked)* | `2.537` | `329.84` | `402.38` | `-253.07` | **`2.005%`*** | `63.62%` | `77.27%` | `85.88%` | `993.8` |
| `exp_a_direct_purged_nowx` | `4.517` | `593.45` | `700.25` | `-530.97` | `2.419%` | `72.07%` | `84.77%` | `91.82%` | `1849.0` |
| `exp_b_residual_24h_nowx` | `2.123` | `266.47` | `332.74` | `+27.10` | `2.117%` | `78.85%` | **`90.99%`** | **`95.84%`** | `1117.2` |
| **`exp_c_residual_24h_anchor_wx`** | `2.122` | `266.33` | `332.57` | `+28.05` | `2.113%` | **`78.91%`** | **`90.94%`** | **`95.86%`** | **`1116.2`** |

*\*`existing_south_tn_bak` originally included 4 extra weeks of May peak training data and passed `eval_set=[(X_test, ...)]` into `fit()`, making its `h96` score not strictly comparable to purged models.*

---

## 4. Per-Horizon MAPE (%) Comparison

| Method | 15m (`h1`) | 1h (`h4`) | 3h (`h12`) | 6h (`h24`) | 12h (`h48`) | 18h (`h72`) | 24h (`h96`) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `persistence` | `2.258` | `4.277` | `11.627` | `21.566` | `30.914` | `21.569` | `2.108` |
| `seasonal_naive_24h` | `2.114` | `2.113` | `2.113` | `2.112` | `2.115` | `2.118` | `2.108` |
| `seasonal_naive_168h` | `2.159` | `2.159` | `2.154` | `2.156` | `2.161` | `2.160` | `2.157` |
| `existing_south_tn_bak` | `1.891` | `2.122` | `2.654` | `2.941` | `3.112` | `2.123` | `2.005` |
| `exp_a_direct_purged_nowx` | `2.323` | `2.960` | `4.804` | `5.879` | `5.975` | `2.991` | `2.419` |
| `exp_b_residual_24h_nowx` | `1.906` | `2.125` | `2.121` | `2.124` | `2.126` | `2.128` | `2.117` |
| **`exp_c_residual_24h_anchor_wx`** | **`1.745`** | `2.122` | `2.123` | `2.122` | `2.126` | `2.130` | `2.113` |

*(Full 96-horizon arrays for all models and baselines are saved in `backend/ml/experiments/stage3_1_v2_diagnostic/results.json`.)*

---

## 5. Conformal Prediction Interval Coverage & Width

| Model | Q80 Emp (err) / Mean W | Q90 Emp (err) / Mean W | Q95 Emp (err) / Mean W |
|---|---|---|---|
| `existing_south_tn_bak` | `63.62%` (`-16.38 pp`) / `774.2 MW` (`5.98%`) | `77.27%` (`-12.73 pp`) / `993.8 MW` (`7.68%`) | `85.88%` (`-9.12 pp`) / `1178.6 MW` (`9.11%`) |
| `exp_a_direct_purged_nowx` | `72.07%` (`-7.93 pp`) / `1536.6 MW` (`11.88%`) | `84.77%` (`-5.23 pp`) / `1849.0 MW` (`14.29%`) | `91.82%` (`-3.18 pp`) / `2122.2 MW` (`16.40%`) |
| `exp_b_residual_24h_nowx` | `78.85%` (`-1.15 pp`) / `849.3 MW` (`6.56%`) | **`90.99%` (`+0.99 pp`)** / `1117.2 MW` (`8.64%`) | **`95.84%` (`+0.84 pp`)** / `1329.0 MW` (`10.27%`) |
| `exp_c_residual_24h_anchor_wx` | **`78.91%` (`-1.09 pp`)** / `849.2 MW` (`6.56%`) | **`90.94%` (`+0.94 pp`)** / `1116.2 MW` (`8.63%`) | **`95.86%` (`+0.86 pp`)** / `1329.1 MW` (`10.27%`) |

- Both residual models (`exp_b` and `exp_c`) **achieved nominal Q90 (`~91%`) and Q95 (`~96%`) coverage** on the held-out test set (and `Q80` within `-1.1 pp`), with **40% narrower intervals** than purged direct XGBoost (`exp_a`).

---

## 6. Best-Performing Approach & Meaningful-vs-Marginal Assessment

- **Best overall by MAE / MAPE / RMSE:** `seasonal_naive_24h` (`265.56 MW`, `2.115%`, `331.56 MW`).
- **Best ML model overall:** `exp_c_residual_24h_anchor_wx` (`266.33 MW`, `2.122%`, `332.57 MW`), followed closely by `exp_b_residual_24h_nowx` (`266.47 MW`, `2.123%`).
- **Best short-term (15m / `h1`) forecast:** **`exp_c_residual_24h_anchor_wx` (`1.745%` vs `2.114%` baseline — `-0.369 pp`, meaningful improvement)**.
- **Best 24h (`h96`) step (strictly purged comparison):** `seasonal_naive_24h` (`2.108%`), virtually tied with `exp_c` (`2.113%`).
- **Best prediction interval calibration:** **`exp_b` / `exp_c` residual-learning XGBoost** (`Q90` = `90.99%` / `90.94%`, `Q95` = `95.84%` / `95.86%`).
- **Does XGBoost genuinely beat `seasonal_naive_24h` on this dataset?** **No overall — only at 15m (`h1`).**
  - **Meaningful improvement:** Residual learning vs direct XGBoost (`exp_b/c` vs `exp_a`): **-55.1% MAE**, **-503 MW bias**, **+6.2 pp Q90 coverage**, **-40% narrower width**. And vs existing `.joblib.bak`: **-19.2% MAE**, **+13.7 pp Q90 coverage**!
  - **Marginal / negligible:** Anchor-time weather (`exp_c` vs `exp_b`): **-0.14 MW MAE** overall (meaningful only at `15m`: `1.906% → 1.745%`). Beyond `h4`, early stopping stops around `~9` trees because the unverified dataset's day-over-day residual is nearly zero-mean noise.

---

## 7. Exact Files Created (Safety Verified)

- `backend/ml/experiments/run_stage3_1_diagnostic.py`
- `backend/ml/experiments/stage3_1_v2_diagnostic/results.json`
- `backend/ml/experiments/stage3_1_v2_diagnostic/exp_a_direct_purged_nowx.joblib`
- `backend/ml/experiments/stage3_1_v2_diagnostic/exp_b_residual_24h_nowx.joblib`
- `backend/ml/experiments/stage3_1_v2_diagnostic/exp_c_residual_24h_anchor_wx.joblib`
- `STAGE_3_1_XGBOOST_V2_DIAGNOSTIC_RESULTS.md` (this report)

**Untouched:** Both original `.joblib.bak` artifacts (SHA-256 identical), `ml_inference.py`, `model_registry.py`, frontend files, lockfiles, `requirements.txt`, and Git `HEAD` (`a068ea5`). None of the experimental models were registered or promoted.

---

## 8. Remaining Limitations

1. Unverified 6-month dataset (`tneb_tamilnadu_load_6months_15min.csv`) with `8000.00 MW` lower clamp and near-zero weekday/weekend variation limits how much non-trivial signal any ML model can learn.
2. Only **anchor-time** weather was tested (not real future weather forecasts for `t + h`, which are needed in genuine demand forecasting during heatwaves/storms).
3. Production `MLInferenceService` currently predicts direct load values (`target_mode="direct_load_mw"`); supporting residual-target artifacts in production would require explicit inference support when a V2 model is later approved.
4. No `SWISS_GRID` diagnostic re-training could run because the Swiss dataset is absent.

---

## 9. Recommendation

**YES — the residual-learning V2 architecture (`load[t+h] - load[t+h-96]` + finite-sample split conformal calibration) definitively deserves further development, *but NOT promotion on the current unverified dataset*.**

- Do **not** promote `exp_b` or `exp_c` to production yet, because the dataset is unverified and overall MAE trails `seasonal_naive_24h` by `0.77 MW`.
- **Next concrete ML step (when ready):** Acquire verified multi-season 15-minute load data (e.g., ENTSO-E / OPSD `CH` and official Grid-India/SRLDC/TANTRANSCO `TN`) **plus aligned weather forecasts** (e.g., Open-Meteo `minutely_15`), re-run this exact diagnostic script against real holidays, weekday/weekend cycles, and heatwaves, and promote V2 only when it **beats `seasonal_naive_24h` and `seasonal_naive_168h` with verified calibrated interval coverage**.
