# Powercast AI — Offline ML Training & Evaluation Pipeline

This package provides a reproducible, leakage-free training and evaluation workflow compatible with the Stage 1/2 `ModelRegistry` and `MLInferenceService`.

## Modules

- `features.py`: Exact 21-feature schema matching `backend/app/services/ml_inference.py`, UTC-to-local timezone conversion, strict consecutive 15-minute window builder, optional real-weather support, and train-only scaler with zero-variance zero-centering.
- `train.py`: 4-way **purged chronological split** (`train` / `val` / `calib` / `test` with `purge_gap=96`), train-only scaling, validation-only early stopping, finite-sample split conformal calibration (`q80`/`q90`/`q95`), artifact validation via `validate_model_artifact()`, SHA-256 dataset provenance, and non-overwrite protection.
- `evaluate.py`: Read-only evaluator computing MAPE, MAE, RMSE, bias, all 96 per-horizon metrics, simple benchmarks (`persistence`, `seasonal_naive_24h`, `seasonal_naive_168h`), and empirical Q80/Q90/Q95 interval coverage & width.

## Usage (requires a genuine 15-minute historical CSV)

```bash
# Independent read-only evaluation of an existing artifact
python -m ml.evaluate \
  --artifact app/models/xgboost_model_SOUTH_TN_TNEB.joblib.bak \
  --csv /path/to/real_load_data.csv \
  --region SOUTH_TN_TNEB \
  --out eval_report.json

# Train a new versioned artifact (refuses to overwrite existing files)
python -m ml.train \
  --csv /path/to/real_load_data.csv \
  --region SOUTH_TN_TNEB \
  --output-dir app/models_v2_candidate \
  --seed 42
```

Add `--use-weather` only when the CSV contains genuine aligned weather observations (`temperature`, `humidity`, `cloud_cover`, `wind_speed`) **and** matching weather forecasts are wired into inference.

> **Important:** Do not treat metrics measured on synthetic fixtures as real-world accuracy. Original `.joblib.bak` artifacts in `backend/app/models/` must remain untouched unless explicitly replaced after independent validation.
