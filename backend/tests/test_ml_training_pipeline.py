"""Focused mechanical tests for Stage 3 offline ML training and evaluation pipeline.

All synthetic fixtures here test pipeline math, leakage prevention, feature
parity, conformal calibration, baseline metrics, and non-overwrite safety ONLY.
They are NOT evidence of real-world forecasting accuracy.
"""

from datetime import datetime, timedelta, timezone
import math
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np
import pandas as pd

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from ml.features import (
    DEFAULT_WEATHER_PLACEHOLDERS,
    EXPECTED_HORIZON_STEPS,
    EXPECTED_LOOKBACK_STEPS,
    EXPECTED_N_FEATURES,
    FEATURE_NAMES,
    apply_scaler,
    build_supervised_dataset,
    fit_scaler,
    load_and_prepare_dataframe,
)
from ml.evaluate import (
    compute_baselines,
    compute_interval_metrics,
    compute_regression_metrics,
)
from ml.train import (
    compute_split_conformal_margins,
    make_purged_chronological_splits,
    train_and_evaluate,
)
from app.services.ml_inference import MLInferenceService, normalize_features
from app.services.model_registry import validate_model_artifact


def _make_df(n_rows: int = 1500, with_weather: bool = False) -> pd.DataFrame:
    start = datetime(2024, 1, 1, 0, 0, tzinfo=timezone.utc)
    rows = []
    for i in range(n_rows):
        ts = start + timedelta(minutes=15 * i)
        load = 10000.0 + 1500.0 * math.sin(2.0 * math.pi * i / 96.0)
        row = {"timestamp": ts.isoformat(), "output_mw": load}
        if with_weather:
            row["temperature"] = 25.0 + 5.0 * math.sin(2.0 * math.pi * i / 96.0)
            row["humidity"] = 60.0
            row["cloud_cover"] = 20.0
            row["wind_speed"] = 4.0
        rows.append(row)
    return pd.DataFrame(rows)


class TestFeatureParityAndLeakageGuards(unittest.TestCase):
    def test_feature_count_and_parity_with_inference_service(self):
        self.assertEqual(len(FEATURE_NAMES), EXPECTED_N_FEATURES)
        self.assertEqual(EXPECTED_N_FEATURES, 21)

        df = _make_df(800)
        ds = build_supervised_dataset(df, region_code="SOUTH_TN_TNEB")
        self.assertEqual(ds.X.shape[1], 21)
        self.assertEqual(ds.y.shape[1], 96)
        self.assertEqual(ds.weather_mode, "constant_placeholders")

        # Compare indices 0..15 directly against MLInferenceService._create_features_from_history
        service = MLInferenceService("SOUTH_TN_TNEB")
        anchor_idx = int(ds.anchor_indices[0])
        anchor_ts = ds.anchor_timestamps[0].to_pydatetime()
        history = df["output_mw"].iloc[anchor_idx - EXPECTED_LOOKBACK_STEPS : anchor_idx].to_numpy()
        series = pd.Series(history)
        inf_vec = service._create_features_from_history(series, anchor_ts)

        np.testing.assert_allclose(ds.X[0, :16], inf_vec[:16], rtol=1e-10, atol=1e-10)
        # Placeholder weather values match DEFAULT_WEATHER_PLACEHOLDERS
        expected_weather = [
            DEFAULT_WEATHER_PLACEHOLDERS["temperature"],
            DEFAULT_WEATHER_PLACEHOLDERS["humidity"],
            DEFAULT_WEATHER_PLACEHOLDERS["cloud_cover"],
            DEFAULT_WEATHER_PLACEHOLDERS["wind_speed"],
            DEFAULT_WEATHER_PLACEHOLDERS["temp_x_humidity"],
        ]
        np.testing.assert_allclose(ds.X[0, 16:21], expected_weather)

    def test_real_weather_columns_extracted_when_enabled(self):
        df = _make_df(800, with_weather=True)
        ds = build_supervised_dataset(df, region_code="SOUTH_TN_TNEB", use_weather_columns=True)
        self.assertEqual(ds.weather_mode, "real_columns")
        # Weather columns must no longer be constant placeholders
        self.assertGreater(float(np.std(ds.X[:, 16])), 0.1)

    def test_gap_windows_skipped_when_require_consecutive(self):
        # 1600 rows with a dropped row at index 100 leaves valid windows after 773 while skipping earlier ones
        df = _make_df(1600).drop(index=[100]).reset_index(drop=True)
        ds = build_supervised_dataset(df, region_code="SOUTH_TN_TNEB", require_consecutive=True)
        self.assertGreater(ds.skipped_gap_windows, 0)
        self.assertGreater(len(ds.X), 0)

    def test_train_only_scaler_and_zero_std_parity_with_inference(self):
        X_train = np.ones((10, 21), dtype=np.float64)
        X_train[:, 0] = np.arange(10, dtype=np.float64)
        X_test = np.full((3, 21), 999999.0, dtype=np.float64)  # extreme test outlier

        means, stds, zero_idx = fit_scaler(X_train)
        # Constant cols 1..20 must have std == 0.0, unaffected by X_test
        self.assertEqual(zero_idx, list(range(1, 21)))
        self.assertAlmostEqual(float(means[0]), 4.5)

        scaled_train_ml = apply_scaler(X_test, means, stds)
        scaled_inf, inf_zero_idx = normalize_features(X_test, means, stds)
        self.assertEqual(inf_zero_idx, zero_idx)
        np.testing.assert_allclose(scaled_train_ml, scaled_inf)
        np.testing.assert_allclose(scaled_train_ml[:, 1:], 0.0)


class TestPurgedSplitsMetricsAndConformal(unittest.TestCase):
    def test_purged_chronological_splits_have_no_target_overlap(self):
        splits = make_purged_chronological_splits(n_samples=2000, purge_gap=96)
        self.assertLessEqual(splits.train.stop + 96, splits.val.start)
        self.assertLessEqual(splits.val.stop + 96, splits.calib.start)
        self.assertLessEqual(splits.calib.stop + 96, splits.test.start)
        self.assertLess(splits.test.start, splits.test.stop)
        self.assertLessEqual(splits.test.stop, 2000)

    def test_regression_metrics_handles_zero_targets(self):
        y_true = np.array([[0.0, 100.0], [100.0, 200.0]])
        y_pred = np.array([[10.0, 110.0], [90.0, 220.0]])
        m = compute_regression_metrics(y_true, y_pred)
        self.assertEqual(m["zero_targets_excluded_from_mape"], 1)
        self.assertTrue(math.isfinite(m["mape_pct"]))
        self.assertAlmostEqual(m["mae_mw"], 12.5)
        self.assertEqual(len(m["horizon_mape_pct"]), 2)

    def test_baselines_exact_on_periodic_signal(self):
        df = _make_df(1000)
        ds = build_supervised_dataset(df, region_code="SOUTH_TN_TNEB")
        baselines = compute_baselines(ds.raw_load, ds.anchor_indices, ds.y)
        self.assertAlmostEqual(baselines["seasonal_naive_24h"]["mae_mw"], 0.0, places=6)
        self.assertAlmostEqual(baselines["seasonal_naive_168h"]["mae_mw"], 0.0, places=6)
        self.assertGreater(baselines["persistence"]["mae_mw"], 100.0)

    def test_split_conformal_margins_and_interval_metrics(self):
        y_calib = np.zeros((100, 96), dtype=np.float64)
        y_calib_pred = np.tile(np.arange(100, dtype=np.float64).reshape(-1, 1), (1, 96))
        margins = compute_split_conformal_margins(y_calib, y_calib_pred)
        self.assertEqual(set(margins.keys()), {"q80", "q90", "q95"})
        for k in ("q80", "q90", "q95"):
            self.assertEqual(margins[k].shape, (96,))
        self.assertTrue(np.all(margins["q80"] <= margins["q90"]))
        self.assertTrue(np.all(margins["q90"] <= margins["q95"]))

        im = compute_interval_metrics(y_calib, y_calib_pred, margins)
        self.assertGreaterEqual(im["q90"]["empirical_coverage_pct"], 90.0)
        self.assertAlmostEqual(im["q90"]["mean_width_mw"], 2.0 * float(margins["q90"][0]))

    def test_load_and_prepare_dataframe_rejects_duplicates(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "dup.csv"
            df = _make_df(10)
            df.loc[4, "timestamp"] = df.loc[3, "timestamp"]
            df.to_csv(p, index=False)
            with self.assertRaises(ValueError):
                load_and_prepare_dataframe(p, region_code="SOUTH_TN_TNEB")


class TestTrainAndEvaluateDryRun(unittest.TestCase):
    def test_dry_run_produces_valid_artifact_and_refuses_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            csv_path = tmp_dir / "synthetic_fixture.csv"
            out_dir = tmp_dir / "out_v2"
            _make_df(1500).to_csv(csv_path, index=False)

            res = train_and_evaluate(
                csv_path=csv_path,
                region_code="SOUTH_TN_TNEB",
                output_dir=out_dir,
                hyperparameters={"n_estimators": 2, "max_depth": 2},
                early_stopping_rounds=None,
                seed=123,
                save_artifacts=True,
            )
            self.assertTrue(res["validation_passed"])
            meta = res["metadata"]
            self.assertEqual(meta["training_version"], "2.0.0")
            self.assertEqual(meta["random_seed"], 123)
            for idx in (16, 17, 18, 19, 20):
                self.assertIn(idx, meta["zero_std_feature_indices"])
            self.assertEqual(len(meta["dataset_sha256"]), 64)
            self.assertIn("seasonal_naive_24h", meta["baselines"])
            self.assertIn("q90", meta["interval_metrics"])

            import joblib
            art = joblib.load(res["saved_paths"]["model_path"])
            self.assertEqual(validate_model_artifact(art, check_prediction=True), [])

            # Non-overwrite protection
            with self.assertRaises(FileExistsError):
                train_and_evaluate(
                    csv_path=csv_path,
                    region_code="SOUTH_TN_TNEB",
                    output_dir=out_dir,
                    hyperparameters={"n_estimators": 2, "max_depth": 2},
                    early_stopping_rounds=None,
                    seed=123,
                    save_artifacts=True,
                )


if __name__ == "__main__":
    unittest.main()
