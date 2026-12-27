"""
Reproducible, leakage-free XGBoost multi-horizon training pipeline for Powercast AI.

Key fixes over the historical Colab script (`powercast_xgboost_training.py`):
1. Strict 4-way chronological split with purge gaps of `horizon_steps` (96) between
   train -> validation -> calibration -> test so target windows never overlap.
2. Fits `feature_means` and `feature_stds` on the TRAINING split ONLY.
3. Zero-variance features are zero-centered cleanly (no divide-by-zero or epsilon blowup).
4. Early stopping uses the validation split, NEVER the test split.
5. Finite-sample split conformal quantile `ceil((n + 1) * (1 - alpha)) / n` computed
   strictly on the held-out calibration split.
6. Validates the serialized artifact with Stage 1's `validate_model_artifact()`.
7. Refuses to overwrite existing artifact files.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import sys
from typing import Any, Dict, List, Optional, Tuple

import joblib
import numpy as np
import xgboost as xgb

from .features import (
    EXPECTED_HORIZON_STEPS,
    EXPECTED_LOOKBACK_STEPS,
    EXPECTED_N_FEATURES,
    FEATURE_NAMES,
    apply_scaler,
    build_supervised_dataset,
    compute_file_sha256,
    fit_scaler,
    load_and_prepare_dataframe,
)
from .evaluate import (
    compute_baselines,
    compute_interval_metrics,
    compute_regression_metrics,
)

# Allow importing Stage 1 artifact validator when run from backend/ or repo root
_BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from app.services.model_registry import validate_model_artifact  # noqa: E402

DEFAULT_HYPERPARAMETERS: Dict[str, Any] = {
    "max_depth": 6,
    "learning_rate": 0.05,
    "n_estimators": 200,
    "min_child_weight": 3,
    "subsample": 0.8,
    "colsample_bytree": 0.8,
    "gamma": 0.1,
    "reg_alpha": 0.01,
    "reg_lambda": 1.0,
    "objective": "reg:squarederror",
    "tree_method": "hist",
    "random_state": 42,
}


@dataclass
class PurgedChronologicalSplits:
    """Indices for non-overlapping, purged chronological splits."""
    train: slice
    val: slice
    calib: slice
    test: slice
    purge_gap: int

    def summary(self, timestamps: Optional[List[Any]] = None) -> Dict[str, Any]:
        out: Dict[str, Any] = {"purge_gap_steps": self.purge_gap}
        for name in ("train", "val", "calib", "test"):
            sl = getattr(self, name)
            info: Dict[str, Any] = {
                "start_idx": sl.start,
                "end_idx": sl.stop,
                "n_samples": sl.stop - sl.start,
            }
            if timestamps and sl.stop > sl.start:
                info["start_ts"] = timestamps[sl.start].isoformat()
                info["end_ts"] = timestamps[sl.stop - 1].isoformat()
            out[name] = info
        return out


def make_purged_chronological_splits(
    n_samples: int,
    train_frac: float = 0.65,
    val_frac: float = 0.10,
    calib_frac: float = 0.10,
    purge_gap: int = EXPECTED_HORIZON_STEPS,
) -> PurgedChronologicalSplits:
    """
    Create strictly ordered train / val / calib / test splits separated by
    ``purge_gap`` steps so no row's 96-step target horizon overlaps the next split.
    """
    test_frac = 1.0 - train_frac - val_frac - calib_frac
    if min(train_frac, val_frac, calib_frac, test_frac) <= 0.0:
        raise ValueError("All split fractions (train, val, calib, test) must be > 0")

    usable = n_samples - 3 * purge_gap
    if usable < 4:
        raise ValueError(
            f"Not enough samples ({n_samples}) for 4 purged splits with purge_gap={purge_gap}"
        )

    n_train = max(1, int(usable * train_frac))
    n_val = max(1, int(usable * val_frac))
    n_calib = max(1, int(usable * calib_frac))
    n_test = usable - n_train - n_val - n_calib
    if n_test < 1:
        raise ValueError("Test split ended up empty; adjust split fractions or dataset size")

    t0 = 0
    t1 = t0 + n_train
    v0 = t1 + purge_gap
    v1 = v0 + n_val
    c0 = v1 + purge_gap
    c1 = c0 + n_calib
    e0 = c1 + purge_gap
    e1 = e0 + n_test

    return PurgedChronologicalSplits(
        train=slice(t0, t1),
        val=slice(v0, v1),
        calib=slice(c0, c1),
        test=slice(e0, e1),
        purge_gap=purge_gap,
    )


def compute_split_conformal_margins(
    y_calib: np.ndarray,
    y_calib_pred: np.ndarray,
    alphas: Tuple[float, ...] = (0.20, 0.10, 0.05),
) -> Dict[str, np.ndarray]:
    """
    Compute finite-sample split conformal absolute-residual quantiles per horizon.

    Formula: ``q_level = min(1.0, ceil((n + 1) * (1 - alpha)) / n)`` with
    ``method='higher'`` (exact order statistic matching standard conformal prediction).
    """
    yc = np.asarray(y_calib, dtype=np.float64)
    yp = np.asarray(y_calib_pred, dtype=np.float64)
    if yc.shape != yp.shape or yc.ndim != 2 or yc.shape[0] < 1:
        raise ValueError(f"Invalid calibration arrays: {yc.shape} vs {yp.shape}")

    residuals = np.abs(yc - yp)
    n = residuals.shape[0]
    margins: Dict[str, np.ndarray] = {}

    for alpha in alphas:
        coverage = 1.0 - alpha
        q_level = min(1.0, math.ceil((n + 1) * coverage) / n)
        key = f"q{int(round(coverage * 100))}"
        margins[key] = np.quantile(residuals, q_level, axis=0, method="higher").astype(np.float64)

    return margins


def train_and_evaluate(
    csv_path: Path | str,
    region_code: Optional[str] = None,
    output_dir: Optional[Path | str] = None,
    hyperparameters: Optional[Dict[str, Any]] = None,
    use_weather_columns: bool = False,
    max_interp_gap_steps: int = 0,
    train_frac: float = 0.65,
    val_frac: float = 0.10,
    calib_frac: float = 0.10,
    early_stopping_rounds: Optional[int] = 25,
    seed: int = 42,
    save_artifacts: bool = True,
) -> Dict[str, Any]:
    """
    Train a 96-horizon XGBoost ensemble with zero leakage and evaluate it cleanly.

    Refuses to overwrite existing artifact files in ``output_dir``.
    """
    data_path = Path(csv_path)
    df, resolved_region, data_report = load_and_prepare_dataframe(
        data_path,
        region_code=region_code,
        max_interp_gap_steps=max_interp_gap_steps,
    )

    ds = build_supervised_dataset(
        df,
        region_code=resolved_region,
        lookback_steps=EXPECTED_LOOKBACK_STEPS,
        horizon_steps=EXPECTED_HORIZON_STEPS,
        use_weather_columns=use_weather_columns,
        require_consecutive=True,
    )

    splits = make_purged_chronological_splits(
        n_samples=len(ds.X),
        train_frac=train_frac,
        val_frac=val_frac,
        calib_frac=calib_frac,
        purge_gap=EXPECTED_HORIZON_STEPS,
    )

    # Fit scaler strictly on TRAIN split only
    feature_means, feature_stds, zero_std_idx = fit_scaler(ds.X[splits.train])
    X_train = apply_scaler(ds.X[splits.train], feature_means, feature_stds)
    X_val = apply_scaler(ds.X[splits.val], feature_means, feature_stds)
    X_calib = apply_scaler(ds.X[splits.calib], feature_means, feature_stds)
    X_test = apply_scaler(ds.X[splits.test], feature_means, feature_stds)

    y_train = ds.y[splits.train]
    y_val = ds.y[splits.val]
    y_calib = ds.y[splits.calib]
    y_test = ds.y[splits.test]

    params = {**DEFAULT_HYPERPARAMETERS, **(hyperparameters or {})}
    params["random_state"] = seed
    if early_stopping_rounds is not None:
        params["early_stopping_rounds"] = early_stopping_rounds

    models: List[xgb.XGBRegressor] = []
    for h in range(EXPECTED_HORIZON_STEPS):
        model = xgb.XGBRegressor(**params)
        model.fit(
            X_train,
            y_train[:, h],
            eval_set=[(X_val, y_val[:, h])],
            verbose=False,
        )
        models.append(model)

    # Conformal calibration on held-out calibration split
    calib_preds = np.column_stack([m.predict(X_calib) for m in models])
    conformal_margins = compute_split_conformal_margins(y_calib, calib_preds)

    # Independent evaluation on untouched test split
    test_preds = np.column_stack([m.predict(X_test) for m in models])
    test_metrics = compute_regression_metrics(y_test, test_preds)
    baselines = compute_baselines(ds.raw_load, ds.anchor_indices[splits.test], y_test)
    interval_metrics = compute_interval_metrics(y_test, test_preds, conformal_margins)

    artifact = {
        "models": models,
        "feature_means": feature_means,
        "feature_stds": feature_stds,
        "conformal_margins": conformal_margins,
        "output_horizon": EXPECTED_HORIZON_STEPS,
        "feature_names": list(FEATURE_NAMES),
        "params": params,
    }

    validation_errors = validate_model_artifact(artifact, check_prediction=True)
    if validation_errors:
        raise RuntimeError(f"Trained artifact failed compatibility validation: {validation_errors}")

    metadata: Dict[str, Any] = {
        "region_code": resolved_region,
        "timezone": ds.timezone,
        "training_version": "2.0.0",
        "model_type": "xgboost_purged_direct_96",
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "xgboost_version": xgb.__version__,
        "random_seed": seed,
        "output_horizon": EXPECTED_HORIZON_STEPS,
        "n_features": EXPECTED_N_FEATURES,
        "feature_names": list(FEATURE_NAMES),
        "weather_mode": ds.weather_mode,
        "zero_std_feature_indices": zero_std_idx,
        "dataset_path": str(data_path),
        "dataset_sha256": compute_file_sha256(data_path),
        "data_report": data_report,
        "skipped_gap_windows": ds.skipped_gap_windows,
        "splits": splits.summary(ds.anchor_timestamps),
        "capacity_scale": float(np.max(ds.raw_load)),
        "hyperparameters": params,
        "conformal_method": "split_conformal_finite_sample_higher",
        "metrics": {
            "test_mape": test_metrics["mape_pct"],
            "test_mae": test_metrics["mae_mw"],
            "test_rmse": test_metrics["rmse_mw"],
            "coverage_80": interval_metrics["q80"]["empirical_coverage_pct"],
            "coverage_90": interval_metrics["q90"]["empirical_coverage_pct"],
            "coverage_95": interval_metrics["q95"]["empirical_coverage_pct"],
            "key_horizon_mape_pct": test_metrics["key_horizon_mape_pct"],
            "horizon_mape_pct": test_metrics["horizon_mape_pct"],
        },
        "baselines": baselines,
        "interval_metrics": interval_metrics,
    }

    saved_paths: Dict[str, str] = {}
    if save_artifacts:
        if output_dir is None:
            raise ValueError("output_dir is required when save_artifacts=True")
        out_dir = Path(output_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        model_path = out_dir / f"xgboost_model_{resolved_region}.joblib"
        config_path = out_dir / f"training_config_{resolved_region}.json"

        # Never silently overwrite an existing artifact
        if model_path.exists() or config_path.exists():
            raise FileExistsError(
                f"Refusing to overwrite existing artifacts in {out_dir}. "
                "Specify a new versioned --output-dir."
            )

        joblib.dump(artifact, model_path)
        config_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")
        saved_paths = {"model_path": str(model_path), "config_path": str(config_path)}

    return {
        "metadata": metadata,
        "saved_paths": saved_paths,
        "validation_passed": True,
    }


def _cli() -> None:
    parser = argparse.ArgumentParser(
        description="Train a reproducible, leakage-free 96-horizon XGBoost model."
    )
    parser.add_argument("--csv", required=True, help="Path to real 15-minute load CSV")
    parser.add_argument("--region", required=False, help="Region code (e.g. SOUTH_TN_TNEB)")
    parser.add_argument("--output-dir", required=True, help="New output directory (no overwrites)")
    parser.add_argument("--use-weather", action="store_true", help="Use real weather columns if present")
    parser.add_argument("--max-interp-gap-steps", type=int, default=0)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--n-estimators", type=int, default=200)
    parser.add_argument("--early-stopping-rounds", type=int, default=25)
    args = parser.parse_args()

    result = train_and_evaluate(
        csv_path=args.csv,
        region_code=args.region,
        output_dir=args.output_dir,
        hyperparameters={"n_estimators": args.n_estimators},
        use_weather_columns=args.use_weather,
        max_interp_gap_steps=args.max_interp_gap_steps,
        early_stopping_rounds=args.early_stopping_rounds,
        seed=args.seed,
        save_artifacts=True,
    )
    print(json.dumps(result["saved_paths"], indent=2))


if __name__ == "__main__":
    _cli()
