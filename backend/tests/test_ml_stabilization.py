"""Focused Stage 1 tests for model registry, validation, normalization, inference, and health."""

from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import warnings

import joblib
import numpy as np

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.services import model_registry as mr
from app.services.ml_inference import MLInferenceService, normalize_features


class _DummyEstimator:
    """Minimal picklable regressor stub matching the 21-feature artifact contract."""

    def __init__(self, value: float = 100.0, n_features_in: int = 21):
        self.value = value
        self.n_features_in_ = n_features_in

    def predict(self, X):
        arr = np.asarray(X, dtype=np.float64)
        return np.full((arr.shape[0],), self.value, dtype=np.float64)


def _make_valid_artifact(
    n_models: int = 96,
    n_features: int = 21,
    zero_std_indices=(),
    pred_value: float = 1000.0,
    margin_val: float = 50.0,
):
    stds = np.ones(n_features, dtype=np.float64)
    for idx in zero_std_indices:
        stds[idx] = 0.0
    return {
        "models": [_DummyEstimator(pred_value + i, n_features) for i in range(n_models)],
        "feature_means": np.zeros(n_features, dtype=np.float64),
        "feature_stds": stds,
        "conformal_margins": {
            "q80": np.full(n_models, margin_val * 0.8, dtype=np.float64),
            "q90": np.full(n_models, margin_val, dtype=np.float64),
            "q95": np.full(n_models, margin_val * 1.2, dtype=np.float64),
        },
        "output_horizon": n_models,
    }


class TestModelRegistryDiscovery(unittest.TestCase):
    def tearDown(self):
        mr.reset_model_registry()

    def test_extract_region_code_supports_joblib_and_bak(self):
        self.assertEqual(mr.extract_region_code("xgboost_model.joblib"), "SWISS_GRID")
        self.assertEqual(mr.extract_region_code("xgboost_model.joblib.bak"), "SWISS_GRID")
        self.assertEqual(
            mr.extract_region_code("xgboost_model_SOUTH_TN_TNEB.joblib"),
            "SOUTH_TN_TNEB",
        )
        self.assertEqual(
            mr.extract_region_code("xgboost_model_SOUTH_TN_TNEB.joblib.bak"),
            "SOUTH_TN_TNEB",
        )
        self.assertIsNone(mr.extract_region_code("random_file.joblib"))
        self.assertIsNone(mr.extract_region_code("xgboost_model_.joblib.bak"))

    def test_discovers_real_bak_artifacts(self):
        mr.reset_model_registry()
        registry = mr.get_model_registry()
        regions = set(registry.list_available_regions())
        self.assertIn("SWISS_GRID", regions)
        self.assertIn("SOUTH_TN_TNEB", regions)
        self.assertTrue(registry.get_status("SWISS_GRID")["is_default"])
        self.assertTrue(registry.get_status("SWISS_GRID")["is_backup_filename"])
        self.assertFalse(registry.get_status("SOUTH_TN_TNEB")["is_default"])
        self.assertTrue(registry.get_status("SOUTH_TN_TNEB")["is_backup_filename"])
        self.assertEqual(registry.get_discovery_errors(), {})

    def test_prefers_canonical_joblib_over_bak_and_reports_errors(self):
        with tempfile.TemporaryDirectory() as tmp:
            models_dir = Path(tmp)
            canonical = models_dir / "xgboost_model_TEST_REG.joblib"
            backup = models_dir / "xgboost_model_TEST_REG.joblib.bak"
            empty_file = models_dir / "xgboost_model_EMPTY.joblib"
            bad_cfg = models_dir / "training_config_TEST_REG.json"

            artifact = _make_valid_artifact()
            joblib.dump(artifact, canonical)
            joblib.dump(artifact, backup)
            empty_file.write_bytes(b"")
            bad_cfg.write_text("{not valid json", encoding="utf-8")

            mr.reset_model_registry()
            with patch.object(mr, "_MODELS_DIR", models_dir), patch.object(
                mr, "_ML_OUTPUTS_DIR", models_dir / "nonexistent"
            ):
                registry = mr.ModelRegistry()
                self.assertEqual(
                    Path(registry.get_metadata("TEST_REG").artifact_path), canonical
                )
                self.assertFalse(registry.is_model_available("EMPTY"))
                errors = registry.get_discovery_errors()
                self.assertIn("EMPTY", errors)
                self.assertIn("TEST_REG:config", errors)

    def test_invalid_artifact_rejected_on_load_and_register(self):
        with tempfile.TemporaryDirectory() as tmp:
            models_dir = Path(tmp)
            bad_path = models_dir / "xgboost_model_BAD_REG.joblib.bak"
            joblib.dump(_make_valid_artifact(n_models=10), bad_path)

            mr.reset_model_registry()
            with patch.object(mr, "_MODELS_DIR", models_dir), patch.object(
                mr, "_ML_OUTPUTS_DIR", models_dir / "nonexistent"
            ):
                registry = mr.ModelRegistry()
                self.assertIsNone(registry.get_model("BAD_REG"))
                status = registry.get_status("BAD_REG")
                self.assertEqual(status["status"], "invalid")
                self.assertIn("96", status["load_error"])
                with self.assertRaises(ValueError):
                    registry.register_model("BAD_REG", str(bad_path), {})


class TestArtifactValidation(unittest.TestCase):
    def test_valid_artifact_passes(self):
        errors = mr.validate_model_artifact(_make_valid_artifact(zero_std_indices=[16, 17, 18, 19, 20]))
        self.assertEqual(errors, [])

    def test_rejects_wrong_model_count(self):
        errors = mr.validate_model_artifact(_make_valid_artifact(n_models=95))
        self.assertTrue(any("Expected 96 horizon models" in e for e in errors))

    def test_rejects_wrong_feature_count(self):
        art = _make_valid_artifact()
        art["models"][0] = _DummyEstimator(100.0, n_features_in=20)
        errors = mr.validate_model_artifact(art)
        self.assertTrue(any("expects 20 features" in e for e in errors))

    def test_rejects_bad_means_and_stds(self):
        art = _make_valid_artifact()
        art["feature_means"][0] = np.nan
        art["feature_stds"][1] = -0.5
        errors = mr.validate_model_artifact(art)
        self.assertTrue(any("feature_means" in e for e in errors))
        self.assertTrue(any("negative" in e for e in errors))

    def test_rejects_missing_or_bad_conformal_margins(self):
        art = _make_valid_artifact()
        del art["conformal_margins"]["q80"]
        art["conformal_margins"]["q90"] = np.ones(50)
        art["conformal_margins"]["q95"][0] = np.inf
        errors = mr.validate_model_artifact(art)
        self.assertTrue(any("q80" in e for e in errors))
        self.assertTrue(any("q90" in e for e in errors))
        self.assertTrue(any("q95" in e for e in errors))

    def test_rejects_non_finite_predictions(self):
        art = _make_valid_artifact()
        art["models"][5] = _DummyEstimator(float("nan"), 21)
        errors = mr.validate_model_artifact(art)
        self.assertTrue(any("non-finite" in e for e in errors))

    def test_rejects_wrong_output_horizon(self):
        art = _make_valid_artifact()
        art["output_horizon"] = 48
        errors = mr.validate_model_artifact(art)
        self.assertTrue(any("output_horizon" in e for e in errors))


class TestNormalizationAndInference(unittest.TestCase):
    def tearDown(self):
        mr.reset_model_registry()

    def test_zero_std_features_are_zero_centered(self):
        features = np.full((1, 21), 10.0, dtype=np.float64)
        means = np.full(21, 2.0, dtype=np.float64)
        stds = np.full(21, 4.0, dtype=np.float64)
        stds[16:21] = 0.0

        X_norm, zero_idx = normalize_features(features, means, stds)
        self.assertEqual(zero_idx, [16, 17, 18, 19, 20])
        self.assertTrue(np.all(np.isfinite(X_norm)))
        np.testing.assert_allclose(X_norm[0, :16], 2.0)
        np.testing.assert_allclose(X_norm[0, 16:21], 0.0)

    def test_rejects_invalid_and_non_finite_features(self):
        means = np.zeros(21)
        stds = np.ones(21)

        with self.assertRaises(ValueError):
            normalize_features(np.zeros(20), means, stds)
        with self.assertRaises(ValueError):
            normalize_features(np.empty((0, 21)), means, stds)

        bad_nan = np.zeros(21)
        bad_nan[3] = np.nan
        with self.assertRaises(ValueError):
            normalize_features(bad_nan, means, stds)

        bad_inf = np.zeros(21)
        bad_inf[7] = np.inf
        with self.assertRaises(ValueError):
            normalize_features(bad_inf, means, stds)

    def test_predict_from_history_rejects_short_and_non_finite(self):
        service = MLInferenceService(region_code="MISSING_REGION")
        with self.assertRaises(ValueError):
            service.predict_from_history([100.0] * 100)

        bad_history = [100.0] * 672
        bad_history[10] = float("nan")
        with self.assertRaises(ValueError):
            service.predict_from_history(bad_history)

    def test_degraded_ml_health_for_missing_region(self):
        service = MLInferenceService(region_code="DOES_NOT_EXIST")
        health = service.health_check()
        self.assertEqual(health["status"], "degraded")
        self.assertFalse(health["model_available"])
        self.assertFalse(health["model_loaded"])
        self.assertFalse(health["inference_available"])
        self.assertTrue(health["training_required"])

    def test_real_artifacts_inference_shapes_and_intervals(self):
        mr.reset_model_registry()
        history = [10000.0 + 1000.0 * np.sin(2 * np.pi * i / 96.0) for i in range(672)]
        start_dt = datetime(2026, 6, 15, 12, 0, tzinfo=timezone.utc)

        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            for region_code, expected_zero_idx in [
                ("SWISS_GRID", []),
                ("SOUTH_TN_TNEB", [16, 17, 18, 19, 20]),
            ]:
                service = MLInferenceService(region_code=region_code)
                result = service.predict_from_history(history, forecast_start=start_dt)
                preds = result["predictions"]
                meta = result["metadata"]

                self.assertEqual(len(preds), 96)
                self.assertEqual(meta["horizon_hours"], 24)
                self.assertEqual(meta["interval_minutes"], 15)
                self.assertEqual(meta["region_code"], region_code)
                self.assertEqual(meta["zero_std_feature_indices"], expected_zero_idx)

                points = np.array([p["point"] for p in preds], dtype=np.float64)
                q10 = np.array([p["q10"] for p in preds], dtype=np.float64)
                q90 = np.array([p["q90"] for p in preds], dtype=np.float64)
                self.assertTrue(np.all(np.isfinite(points)))
                self.assertTrue(np.all(np.isfinite(q10)))
                self.assertTrue(np.all(np.isfinite(q90)))
                self.assertTrue(np.all(q10 <= points))
                self.assertTrue(np.all(points <= q90))


class TestDegradedHealthReport(unittest.TestCase):
    def test_build_health_report_logic(self):
        """Test build_health_report without requiring optional slowapi/pydantic_settings."""
        import ast

        main_path = BACKEND_ROOT / "app" / "main.py"
        tree = ast.parse(main_path.read_text(encoding="utf-8"), filename=str(main_path))
        fn_node = next(
            node
            for node in tree.body
            if isinstance(node, ast.FunctionDef) and node.name == "build_health_report"
        )
        mod = ast.Module(body=[fn_node], type_ignores=[])
        ns = {}
        exec(compile(mod, str(main_path), "exec"), ns)
        build_health_report = ns["build_health_report"]

        degraded_db = build_health_report(
            ml_health={"model_loaded": True},
            supabase_configured=False,
            supabase_client_ready=False,
            weather_configured=True,
            grid_configured=True,
            groq_configured=True,
            environment="development",
            available_regions=["SWISS_GRID", "SOUTH_TN_TNEB"],
            discovery_errors={},
            load_errors={},
        )
        self.assertEqual(degraded_db["status"], "degraded")
        self.assertTrue(degraded_db["api_operational"])
        self.assertTrue(degraded_db["model_loaded"])
        self.assertFalse(degraded_db["database_connected"])
        self.assertTrue(degraded_db["forecast_inference_available"])
        self.assertIn("supabase_database_not_configured", degraded_db["degraded_reasons"])
        self.assertEqual(
            degraded_db["external_services"]["grid_api"]["status"],
            "placeholder_simulated",
        )

        degraded_ml = build_health_report(
            ml_health={"model_loaded": False, "load_error": "bad artifact"},
            supabase_configured=True,
            supabase_client_ready=True,
            weather_configured=False,
            grid_configured=False,
            groq_configured=False,
            environment="development",
            available_regions=[],
            discovery_errors={},
            load_errors={"SWISS_GRID": "bad artifact"},
        )
        self.assertEqual(degraded_ml["status"], "degraded")
        self.assertFalse(degraded_ml["model_loaded"])
        self.assertFalse(degraded_ml["forecast_inference_available"])
        self.assertIn("bad artifact", degraded_ml["degraded_reasons"])

        healthy = build_health_report(
            ml_health={"model_loaded": True},
            supabase_configured=True,
            supabase_client_ready=True,
            weather_configured=False,
            grid_configured=False,
            groq_configured=False,
            environment="production",
            available_regions=["SWISS_GRID"],
            discovery_errors={},
            load_errors={},
        )
        self.assertEqual(healthy["status"], "healthy")
        self.assertEqual(healthy["degraded_reasons"], [])
        self.assertIsNone(healthy["database_connected"])


if __name__ == "__main__":
    unittest.main()
