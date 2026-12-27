"""
Independent model evaluation for Powercast AI XGBoost load forecasting.

Computes:
- Overall and per-horizon MAPE, MAE, RMSE, and bias (all 96 horizons)
- Simple benchmark baselines (persistence, 24h seasonal naive, 168h seasonal naive)
- Empirical prediction interval coverage and width for Q80, Q90, Q95 margins

Does NOT modify any saved model artifact.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Dict, List, Optional
import warnings

import joblib
import numpy as np

from .features import (
    EXPECTED_HORIZON_STEPS,
    EXPECTED_LOOKBACK_STEPS,
    apply_scaler,
    build_supervised_dataset,
    compute_file_sha256,
    load_and_prepare_dataframe,
)

KEY_HORIZON_INDICES = {
    "15m": 0,
    "1h": 3,
    "3h": 11,
    "6h": 23,
    "12h": 47,
    "18h": 71,
    "24h": 95,
}


def compute_regression_metrics(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    epsilon_mape: float = 1e-9,
) -> Dict[str, Any]:
    """Compute overall and per-horizon MAPE, MAE, RMSE, and bias."""
    yt = np.asarray(y_true, dtype=np.float64)
    yp = np.asarray(y_pred, dtype=np.float64)
    if yt.shape != yp.shape or yt.ndim != 2:
        raise ValueError(f"Expected matching 2D arrays, got {yt.shape} and {yp.shape}")

    errors = yp - yt
    abs_err = np.abs(errors)
    sq_err = errors ** 2

    # Exclude zero/near-zero actuals from MAPE denominator to avoid div-by-zero blowup
    valid_mape_mask = np.abs(yt) > epsilon_mape
    if np.any(valid_mape_mask):
        overall_mape = float(np.mean(abs_err[valid_mape_mask] / np.abs(yt[valid_mape_mask])) * 100.0)
    else:
        overall_mape = float("nan")

    horizon_mape: Dict[str, float] = {}
    horizon_mae: Dict[str, float] = {}
    horizon_rmse: Dict[str, float] = {}
    n_horizons = yt.shape[1]

    for h in range(n_horizons):
        hm = valid_mape_mask[:, h]
        horizon_mape[f"h{h + 1}"] = (
            float(np.mean(abs_err[hm, h] / np.abs(yt[hm, h])) * 100.0) if np.any(hm) else float("nan")
        )
        horizon_mae[f"h{h + 1}"] = float(np.mean(abs_err[:, h]))
        horizon_rmse[f"h{h + 1}"] = float(np.sqrt(np.mean(sq_err[:, h])))

    key_mape = {
        label: horizon_mape[f"h{idx + 1}"]
        for label, idx in KEY_HORIZON_INDICES.items()
        if idx < n_horizons
    }

    return {
        "n_samples": int(yt.shape[0]),
        "n_horizons": int(n_horizons),
        "mape_pct": overall_mape,
        "mae_mw": float(np.mean(abs_err)),
        "rmse_mw": float(np.sqrt(np.mean(sq_err))),
        "bias_mw": float(np.mean(errors)),
        "zero_targets_excluded_from_mape": int((~valid_mape_mask).sum()),
        "key_horizon_mape_pct": key_mape,
        "horizon_mape_pct": horizon_mape,
        "horizon_mae_mw": horizon_mae,
        "horizon_rmse_mw": horizon_rmse,
    }


def compute_baselines(
    raw_load: np.ndarray,
    anchor_indices: np.ndarray,
    y_true: np.ndarray,
    horizon_steps: int = EXPECTED_HORIZON_STEPS,
) -> Dict[str, Dict[str, Any]]:
    """
    Compute simple leakage-free forecasting baselines over the exact same test anchors:
    - ``persistence``: last observed value ``load[anchor - 1]`` repeated across 96 steps
    - ``seasonal_naive_24h``: same time 24h earlier ``load[anchor - 96 + h]``
    - ``seasonal_naive_168h``: same time 7 days earlier ``load[anchor - 672 + h]``
    """
    load = np.asarray(raw_load, dtype=np.float64)
    anchors = np.asarray(anchor_indices, dtype=np.int64)
    n = len(anchors)

    persistence = np.empty((n, horizon_steps), dtype=np.float64)
    naive_24h = np.empty((n, horizon_steps), dtype=np.float64)
    naive_168h = np.empty((n, horizon_steps), dtype=np.float64)

    for row_idx, a in enumerate(anchors):
        persistence[row_idx, :] = load[a - 1]
        naive_24h[row_idx, :] = load[a - 96 : a - 96 + horizon_steps]
        naive_168h[row_idx, :] = load[a - 672 : a - 672 + horizon_steps]

    return {
        "persistence": {
            k: v
            for k, v in compute_regression_metrics(y_true, persistence).items()
            if not k.startswith("horizon_")
        },
        "seasonal_naive_24h": {
            k: v
            for k, v in compute_regression_metrics(y_true, naive_24h).items()
            if not k.startswith("horizon_")
        },
        "seasonal_naive_168h": {
            k: v
            for k, v in compute_regression_metrics(y_true, naive_168h).items()
            if not k.startswith("horizon_")
        },
    }


def compute_interval_metrics(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    conformal_margins: Dict[str, np.ndarray],
) -> Dict[str, Dict[str, Any]]:
    """
    Evaluate empirical prediction interval coverage and width for Q80/Q90/Q95 margins.
    """
    yt = np.asarray(y_true, dtype=np.float64)
    yp = np.asarray(y_pred, dtype=np.float64)
    mean_load = float(np.mean(np.abs(yt))) or 1.0

    results: Dict[str, Dict[str, Any]] = {}
    nominal_map = {"q80": 80.0, "q90": 90.0, "q95": 95.0}

    for qkey, nominal_pct in nominal_map.items():
        if qkey not in conformal_margins:
            continue
        margin = np.asarray(conformal_margins[qkey], dtype=np.float64).reshape(1, -1)
        lower = yp - margin
        upper = yp + margin
        covered = (yt >= lower) & (yt <= upper)
        widths = upper - lower

        empirical_pct = float(np.mean(covered) * 100.0)
        mean_width = float(np.mean(widths))
        results[qkey] = {
            "nominal_coverage_pct": nominal_pct,
            "empirical_coverage_pct": empirical_pct,
            "coverage_error_pct_pts": empirical_pct - nominal_pct,
            "mean_width_mw": mean_width,
            "median_width_mw": float(np.median(widths)),
            "mean_width_pct_of_mean_load": float(mean_width / mean_load * 100.0),
            "min_margin_mw": float(np.min(margin)),
            "max_margin_mw": float(np.max(margin)),
        }

    return results


def evaluate_artifact(
    artifact_path: Path | str,
    csv_path: Path | str,
    region_code: str,
    test_fraction: float = 0.2,
    use_weather_columns: bool = False,
) -> Dict[str, Any]:
    """
    Evaluate a saved XGBoost artifact read-only on the chronological tail of a CSV.
    """
    art_path = Path(artifact_path)
    data_path = Path(csv_path)

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        artifact = joblib.load(art_path)

    df, resolved_region, data_report = load_and_prepare_dataframe(
        data_path, region_code=region_code
    )
    ds = build_supervised_dataset(
        df,
        region_code=resolved_region,
        lookback_steps=EXPECTED_LOOKBACK_STEPS,
        horizon_steps=EXPECTED_HORIZON_STEPS,
        use_weather_columns=use_weather_columns,
        require_consecutive=True,
    )

    split_idx = int(len(ds.X) * (1.0 - test_fraction))
    if split_idx <= 0 or split_idx >= len(ds.X):
        raise ValueError("Invalid test_fraction for dataset size")

    X_test = ds.X[split_idx:]
    y_test = ds.y[split_idx:]
    anchors_test = ds.anchor_indices[split_idx:]
    X_test_norm = apply_scaler(X_test, artifact["feature_means"], artifact["feature_stds"])

    preds = np.column_stack([m.predict(X_test_norm) for m in artifact["models"]])

    model_metrics = compute_regression_metrics(y_test, preds)
    baselines = compute_baselines(ds.raw_load, anchors_test, y_test)
    intervals = compute_interval_metrics(y_test, preds, artifact["conformal_margins"])

    return {
        "artifact_path": str(art_path),
        "artifact_sha256": compute_file_sha256(art_path),
        "dataset_path": str(data_path),
        "dataset_sha256": compute_file_sha256(data_path),
        "region_code": resolved_region,
        "weather_mode": ds.weather_mode,
        "data_report": data_report,
        "test_window": {
            "start": ds.anchor_timestamps[split_idx].isoformat(),
            "end": ds.anchor_timestamps[-1].isoformat(),
            "n_samples": int(len(X_test)),
        },
        "model_metrics": model_metrics,
        "baselines": baselines,
        "interval_metrics": intervals,
    }


def _cli() -> None:
    parser = argparse.ArgumentParser(description="Evaluate a Powercast AI XGBoost artifact.")
    parser.add_argument("--artifact", required=True, help="Path to .joblib(.bak) artifact")
    parser.add_argument("--csv", required=True, help="Path to 15-minute load CSV")
    parser.add_argument("--region", required=True, help="Region code (e.g. SOUTH_TN_TNEB)")
    parser.add_argument("--test-fraction", type=float, default=0.2)
    parser.add_argument("--use-weather", action="store_true")
    parser.add_argument("--out", help="Optional JSON output path")
    args = parser.parse_args()

    report = evaluate_artifact(
        artifact_path=args.artifact,
        csv_path=args.csv,
        region_code=args.region,
        test_fraction=args.test_fraction,
        use_weather_columns=args.use_weather,
    )
    rendered = json.dumps(report, indent=2)
    if args.out:
        Path(args.out).write_text(rendered, encoding="utf-8")
        print(f"Wrote evaluation report to {args.out}")
    else:
        print(rendered)


if __name__ == "__main__":
    _cli()
