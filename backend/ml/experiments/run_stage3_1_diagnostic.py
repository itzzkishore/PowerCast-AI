"""
Stage 3.1 — XGBoost V2 Diagnostic Experiment Runner

Compares on IDENTICAL purged chronological test timestamps using the UNVERIFIED
diagnostic dataset `tneb_tamilnadu_load_6months_15min.csv` (recovered from local
Git commit 9579bcd):
  - Existing saved artifact: SOUTH_TN_TNEB .joblib.bak (read-only)
  - Baseline 1: Persistence (last observed value repeated 96 steps)
  - Baseline 2: Seasonal naive 24h (previous day same time)
  - Baseline 3: Seasonal naive 168h (previous week same time)
  - Experiment A: Direct multi-horizon XGBoost (purged, train-only scaler, no weather)
  - Experiment B: Residual-learning XGBoost (target = load[t+h] - load[t+h-96], no weather)
  - Experiment C: Residual-learning XGBoost + anchor-time CSV weather columns (strictly past/current)

Safety:
- Never modifies original `.joblib.bak` artifacts or production inference/registry.
- Saves outputs ONLY under `backend/ml/experiments/stage3_1_v2_diagnostic/`.
- Refuses to overwrite an existing results directory.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import time
from typing import Any, Dict, List
import warnings

import joblib
import numpy as np
import xgboost as xgb

_BACKEND_ROOT = Path(__file__).resolve().parent.parent.parent
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from ml.features import (  # noqa: E402
    EXPECTED_HORIZON_STEPS,
    EXPECTED_LOOKBACK_STEPS,
    FEATURE_NAMES,
    apply_scaler,
    build_supervised_dataset,
    compute_file_sha256,
    fit_scaler,
    load_and_prepare_dataframe,
)
from ml.evaluate import (  # noqa: E402
    compute_baselines,
    compute_interval_metrics,
    compute_regression_metrics,
)
from ml.train import (  # noqa: E402
    DEFAULT_HYPERPARAMETERS,
    compute_split_conformal_margins,
    make_purged_chronological_splits,
)
from app.services.model_registry import validate_model_artifact  # noqa: E402

SEED = 42
TRAIN_FRAC = 0.65
VAL_FRAC = 0.10
CALIB_FRAC = 0.10
PURGE_GAP = EXPECTED_HORIZON_STEPS  # 96 steps (24h)
EARLY_STOPPING_ROUNDS = 25


def _build_seasonal_24h_matrix(raw_load: np.ndarray, anchor_indices: np.ndarray) -> np.ndarray:
    """Return matrix (n, 96) where row i is load[a - 96 : a] (previous day same time)."""
    out = np.empty((len(anchor_indices), EXPECTED_HORIZON_STEPS), dtype=np.float64)
    for row_idx, a in enumerate(anchor_indices):
        out[row_idx, :] = raw_load[a - 96 : a - 96 + EXPECTED_HORIZON_STEPS]
    return out


def _train_96_models(
    X_train: np.ndarray,
    y_train: np.ndarray,
    X_val: np.ndarray,
    y_val: np.ndarray,
    params: Dict[str, Any],
) -> tuple:
    t0 = time.perf_counter()
    models: List[xgb.XGBRegressor] = []
    best_iters: List[int] = []
    for h in range(EXPECTED_HORIZON_STEPS):
        m = xgb.XGBRegressor(**params)
        m.fit(
            X_train,
            y_train[:, h],
            eval_set=[(X_val, y_val[:, h])],
            verbose=False,
        )
        models.append(m)
        best_iters.append(int(getattr(m, "best_iteration", params["n_estimators"] - 1)))
    elapsed = time.perf_counter() - t0
    return models, best_iters, elapsed


def _summarize_model(
    name: str,
    y_test: np.ndarray,
    preds_test: np.ndarray,
    margins: Dict[str, np.ndarray],
    extra: Dict[str, Any],
) -> Dict[str, Any]:
    reg = compute_regression_metrics(y_test, preds_test)
    iv = compute_interval_metrics(y_test, preds_test, margins)
    return {
        "name": name,
        "regression": {
            "mape_pct": reg["mape_pct"],
            "mae_mw": reg["mae_mw"],
            "rmse_mw": reg["rmse_mw"],
            "bias_mw": reg["bias_mw"],
            "key_horizon_mape_pct": reg["key_horizon_mape_pct"],
            "horizon_mape_pct": reg["horizon_mape_pct"],
            "horizon_mae_mw": reg["horizon_mae_mw"],
            "horizon_rmse_mw": reg["horizon_rmse_mw"],
        },
        "intervals": iv,
        "conformal_mean_margin_mw": {k: float(np.mean(v)) for k, v in margins.items()},
        **extra,
    }


def _evaluate_existing_artifact(
    artifact_path: Path,
    X_test_raw: np.ndarray,
    y_test: np.ndarray,
) -> Dict[str, Any]:
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        art = joblib.load(artifact_path)

    X_norm = apply_scaler(X_test_raw, art["feature_means"], art["feature_stds"])
    preds = np.column_stack([m.predict(X_norm) for m in art["models"]])
    return _summarize_model(
        name="existing_south_tn_bak",
        y_test=y_test,
        preds_test=preds,
        margins=art["conformal_margins"],
        extra={
            "artifact_path": str(artifact_path),
            "artifact_sha256": compute_file_sha256(artifact_path),
            "note": "Read-only evaluation of original artifact (trained with leaked scaler & no purge gap).",
        },
    )


def _select_residual_params(
    X_train: np.ndarray,
    y_train: np.ndarray,
    X_val: np.ndarray,
    y_val: np.ndarray,
) -> Dict[str, Any]:
    """
    Lightweight validation-only depth/regularization screen on representative
    horizons (15m, 3h, 6h, 12h, 18h, 24h) — NEVER touches test split.
    """
    probe_horizons = [0, 11, 23, 47, 71, 95]
    candidates = [
        {"max_depth": 4, "learning_rate": 0.05, "min_child_weight": 5, "reg_lambda": 2.0, "reg_alpha": 0.1},
        {"max_depth": 6, "learning_rate": 0.05, "min_child_weight": 3, "reg_lambda": 1.0, "reg_alpha": 0.01},
    ]
    best_cfg = candidates[0]
    best_mae = float("inf")
    for cfg in candidates:
        p = {**DEFAULT_HYPERPARAMETERS, **cfg, "random_state": SEED, "early_stopping_rounds": EARLY_STOPPING_ROUNDS}
        maes = []
        for h in probe_horizons:
            m = xgb.XGBRegressor(**p)
            m.fit(X_train, y_train[:, h], eval_set=[(X_val, y_val[:, h])], verbose=False)
            pred = m.predict(X_val)
            maes.append(float(np.mean(np.abs(y_val[:, h] - pred))))
        mean_mae = float(np.mean(maes))
        if mean_mae < best_mae:
            best_mae = mean_mae
            best_cfg = cfg
    return {**DEFAULT_HYPERPARAMETERS, **best_cfg, "random_state": SEED, "early_stopping_rounds": EARLY_STOPPING_ROUNDS}


def run_experiment(csv_path: Path, existing_artifact: Path, out_dir: Path) -> Dict[str, Any]:
    if out_dir.exists() and any(out_dir.iterdir()):
        raise FileExistsError(
            f"Refusing to overwrite existing output directory: {out_dir}"
        )
    out_dir.mkdir(parents=True, exist_ok=True)

    df, region_code, data_report = load_and_prepare_dataframe(csv_path, region_code="SOUTH_TN_TNEB")
    dataset_sha = compute_file_sha256(csv_path)

    # Build both no-weather and weather-enabled supervised matrices on identical anchors
    ds_nowx = build_supervised_dataset(
        df, region_code=region_code, use_weather_columns=False, require_consecutive=True
    )
    ds_wx = build_supervised_dataset(
        df, region_code=region_code, use_weather_columns=True, require_consecutive=True
    )
    assert np.array_equal(ds_nowx.anchor_indices, ds_wx.anchor_indices), "Anchor alignment mismatch!"

    splits = make_purged_chronological_splits(
        n_samples=len(ds_nowx.X),
        train_frac=TRAIN_FRAC,
        val_frac=VAL_FRAC,
        calib_frac=CALIB_FRAC,
        purge_gap=PURGE_GAP,
    )

    y_train = ds_nowx.y[splits.train]
    y_val = ds_nowx.y[splits.val]
    y_calib = ds_nowx.y[splits.calib]
    y_test = ds_nowx.y[splits.test]

    anchors_train = ds_nowx.anchor_indices[splits.train]
    anchors_val = ds_nowx.anchor_indices[splits.val]
    anchors_calib = ds_nowx.anchor_indices[splits.calib]
    anchors_test = ds_nowx.anchor_indices[splits.test]

    base24_train = _build_seasonal_24h_matrix(ds_nowx.raw_load, anchors_train)
    base24_val = _build_seasonal_24h_matrix(ds_nowx.raw_load, anchors_val)
    base24_calib = _build_seasonal_24h_matrix(ds_nowx.raw_load, anchors_calib)
    base24_test = _build_seasonal_24h_matrix(ds_nowx.raw_load, anchors_test)

    # Residual targets: load[t+h] - load[t+h-96]
    yr_train = y_train - base24_train
    yr_val = y_val - base24_val

    # Train-only scalers
    means_nowx, stds_nowx, zero_nowx = fit_scaler(ds_nowx.X[splits.train])
    X_tr_nw = apply_scaler(ds_nowx.X[splits.train], means_nowx, stds_nowx)
    X_va_nw = apply_scaler(ds_nowx.X[splits.val], means_nowx, stds_nowx)
    X_ca_nw = apply_scaler(ds_nowx.X[splits.calib], means_nowx, stds_nowx)
    X_te_nw = apply_scaler(ds_nowx.X[splits.test], means_nowx, stds_nowx)

    means_wx, stds_wx, zero_wx = fit_scaler(ds_wx.X[splits.train])
    X_tr_wx = apply_scaler(ds_wx.X[splits.train], means_wx, stds_wx)
    X_va_wx = apply_scaler(ds_wx.X[splits.val], means_wx, stds_wx)
    X_ca_wx = apply_scaler(ds_wx.X[splits.calib], means_wx, stds_wx)
    X_te_wx = apply_scaler(ds_wx.X[splits.test], means_wx, stds_wx)

    # 1. Baselines on exact test split
    baselines = compute_baselines(ds_nowx.raw_load, anchors_test, y_test)

    # 2. Existing saved model (read-only) on exact test split
    existing_eval = _evaluate_existing_artifact(
        existing_artifact, ds_nowx.X[splits.test], y_test
    )

    # 3. Experiment A: Direct multi-horizon XGBoost (purged, train-only scaler, no weather)
    params_a = {**DEFAULT_HYPERPARAMETERS, "random_state": SEED, "early_stopping_rounds": EARLY_STOPPING_ROUNDS}
    models_a, iters_a, time_a = _train_96_models(X_tr_nw, y_train, X_va_nw, y_val, params_a)
    calib_preds_a = np.column_stack([m.predict(X_ca_nw) for m in models_a])
    margins_a = compute_split_conformal_margins(y_calib, calib_preds_a)
    test_preds_a = np.column_stack([m.predict(X_te_nw) for m in models_a])
    exp_a = _summarize_model(
        name="exp_a_direct_purged_nowx",
        y_test=y_test,
        preds_test=test_preds_a,
        margins=margins_a,
        extra={
            "training_seconds": round(time_a, 2),
            "mean_best_iteration": float(np.mean(iters_a)),
            "zero_std_feature_indices": zero_nowx,
            "hyperparameters": params_a,
            "weather_mode": "constant_placeholders",
            "target_mode": "direct_load_mw",
        },
    )
    art_a = {
        "models": models_a,
        "feature_means": means_nowx,
        "feature_stds": stds_nowx,
        "conformal_margins": margins_a,
        "output_horizon": EXPECTED_HORIZON_STEPS,
        "feature_names": list(FEATURE_NAMES),
        "target_mode": "direct_load_mw",
        "params": params_a,
    }
    assert validate_model_artifact(art_a, check_prediction=True) == []
    joblib.dump(art_a, out_dir / "exp_a_direct_purged_nowx.joblib")

    # 4. Experiment B: Residual-learning XGBoost (target = load[t+h] - load[t+h-96], no weather)
    params_b = _select_residual_params(X_tr_nw, yr_train, X_va_nw, yr_val)
    models_b, iters_b, time_b = _train_96_models(X_tr_nw, yr_train, X_va_nw, yr_val, params_b)
    calib_preds_b = base24_calib + np.column_stack([m.predict(X_ca_nw) for m in models_b])
    margins_b = compute_split_conformal_margins(y_calib, calib_preds_b)
    test_preds_b = base24_test + np.column_stack([m.predict(X_te_nw) for m in models_b])
    exp_b = _summarize_model(
        name="exp_b_residual_24h_nowx",
        y_test=y_test,
        preds_test=test_preds_b,
        margins=margins_b,
        extra={
            "training_seconds": round(time_b, 2),
            "mean_best_iteration": float(np.mean(iters_b)),
            "zero_std_feature_indices": zero_nowx,
            "hyperparameters": params_b,
            "weather_mode": "constant_placeholders",
            "target_mode": "residual_vs_seasonal_naive_24h",
        },
    )
    art_b = {
        "models": models_b,
        "feature_means": means_nowx,
        "feature_stds": stds_nowx,
        "conformal_margins": margins_b,
        "output_horizon": EXPECTED_HORIZON_STEPS,
        "feature_names": list(FEATURE_NAMES),
        "target_mode": "residual_vs_seasonal_naive_24h",
        "params": params_b,
    }
    assert validate_model_artifact(art_b, check_prediction=True) == []
    joblib.dump(art_b, out_dir / "exp_b_residual_24h_nowx.joblib")

    # 5. Experiment C: Residual-learning XGBoost + anchor-time weather columns (no future weather)
    params_c = _select_residual_params(X_tr_wx, yr_train, X_va_wx, yr_val)
    models_c, iters_c, time_c = _train_96_models(X_tr_wx, yr_train, X_va_wx, yr_val, params_c)
    calib_preds_c = base24_calib + np.column_stack([m.predict(X_ca_wx) for m in models_c])
    margins_c = compute_split_conformal_margins(y_calib, calib_preds_c)
    test_preds_c = base24_test + np.column_stack([m.predict(X_te_wx) for m in models_c])
    exp_c = _summarize_model(
        name="exp_c_residual_24h_anchor_wx",
        y_test=y_test,
        preds_test=test_preds_c,
        margins=margins_c,
        extra={
            "training_seconds": round(time_c, 2),
            "mean_best_iteration": float(np.mean(iters_c)),
            "zero_std_feature_indices": zero_wx,
            "hyperparameters": params_c,
            "weather_mode": "real_columns_at_anchor",
            "target_mode": "residual_vs_seasonal_naive_24h",
        },
    )
    art_c = {
        "models": models_c,
        "feature_means": means_wx,
        "feature_stds": stds_wx,
        "conformal_margins": margins_c,
        "output_horizon": EXPECTED_HORIZON_STEPS,
        "feature_names": list(FEATURE_NAMES),
        "target_mode": "residual_vs_seasonal_naive_24h",
        "params": params_c,
    }
    assert validate_model_artifact(art_c, check_prediction=True) == []
    joblib.dump(art_c, out_dir / "exp_c_residual_24h_anchor_wx.joblib")

    # Save full diagnostic JSON
    results = {
        "experiment_id": "stage3_1_v2_diagnostic",
        "run_at_utc": datetime.now(timezone.utc).isoformat(),
        "dataset_warning": "UNVERIFIED DIAGNOSTIC DATASET — NOT verified TANTRANSCO/TNEB utility telemetry.",
        "dataset_path": str(csv_path),
        "dataset_sha256": dataset_sha,
        "data_report": data_report,
        "xgboost_version": xgb.__version__,
        "random_seed": SEED,
        "splits": splits.summary(ds_nowx.anchor_timestamps),
        "baselines": baselines,
        "models": {
            "existing_south_tn_bak": existing_eval,
            "exp_a_direct_purged_nowx": exp_a,
            "exp_b_residual_24h_nowx": exp_b,
            "exp_c_residual_24h_anchor_wx": exp_c,
        },
    }

    (out_dir / "results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Stage 3.1 XGBoost V2 diagnostic experiment.")
    parser.add_argument("--csv", required=True, help="Path to unverified diagnostic CSV")
    parser.add_argument(
        "--existing-artifact",
        default=str(_BACKEND_ROOT / "app" / "models" / "xgboost_model_SOUTH_TN_TNEB.joblib.bak"),
    )
    parser.add_argument(
        "--out-dir",
        default=str(Path(__file__).resolve().parent / "stage3_1_v2_diagnostic"),
    )
    args = parser.parse_args()

    res = run_experiment(
        csv_path=Path(args.csv),
        existing_artifact=Path(args.existing_artifact),
        out_dir=Path(args.out_dir),
    )

    print("\n=== STAGE 3.1 DIAGNOSTIC SUMMARY (UNVERIFIED DATASET) ===")
    print("Splits:", json.dumps(res["splits"], indent=2))
    print("\nBASELINES:")
    for bname, bm in res["baselines"].items():
        print(
            f"  {bname:>28} | MAPE={bm['mape_pct']:6.3f}% | MAE={bm['mae_mw']:7.2f} MW | RMSE={bm['rmse_mw']:7.2f} MW | Bias={bm['bias_mw']:+7.2f} MW"
        )
    print("\nMODELS:")
    for mname, mm in res["models"].items():
        r = mm["regression"]
        q90 = mm["intervals"]["q90"]
        print(
            f"  {mname:>28} | MAPE={r['mape_pct']:6.3f}% | MAE={r['mae_mw']:7.2f} MW | RMSE={r['rmse_mw']:7.2f} MW | Bias={r['bias_mw']:+7.2f} MW | Q90_cov={q90['empirical_coverage_pct']:5.2f}% (w={q90['mean_width_mw']:.1f} MW)"
        )
    print(f"\nSaved experimental artifacts and results.json to: {args.out_dir}")


if __name__ == "__main__":
    main()
