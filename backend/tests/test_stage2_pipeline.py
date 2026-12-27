"""Focused Stage 2 pipeline tests.

Distinction:
- Supabase persistence tests use an isolated in-memory FakeSupabaseClient (MOCKED).
- XGBoost inference tests load and execute the REAL local `.joblib.bak` artifacts
  (NOT mocked) for both SOUTH_TN_TNEB and SWISS_GRID.
"""

import asyncio
from datetime import datetime, timedelta, timezone
import io
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch
import warnings

import numpy as np
import pandas as pd

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from fastapi import HTTPException

from app.services.data_sanitizer import DataSanitizer
from app.services.real_data_store import RealDataStore
from app.services import model_registry as mr
from app.services.ml_inference import MLInferenceService


# ---------------------------------------------------------------------------
# Isolated In-Memory Mock Supabase Client (no external DB contacted)
# ---------------------------------------------------------------------------

class _FakeResult:
    def __init__(self, data, count=None):
        self.data = data
        self.count = count if count is not None else len(data)


class _FakeQuery:
    def __init__(self, tables, table_name):
        self._tables = tables
        self._table_name = table_name
        self._op = None
        self._payload = None
        self._filters = []
        self._order_col = None
        self._order_desc = False
        self._limit = None

    def insert(self, payload):
        self._op = "insert"
        self._payload = payload if isinstance(payload, list) else [payload]
        return self

    def select(self, *_args, **_kwargs):
        self._op = "select"
        return self

    def delete(self):
        self._op = "delete"
        return self

    def eq(self, col, val):
        self._filters.append(("eq", col, val))
        return self

    def gte(self, col, val):
        self._filters.append(("gte", col, val))
        return self

    def lte(self, col, val):
        self._filters.append(("lte", col, val))
        return self

    def order(self, col, desc=False):
        self._order_col = col
        self._order_desc = desc
        return self

    def limit(self, n):
        self._limit = n
        return self

    def _matches(self, row):
        for op, col, val in self._filters:
            rv = row.get(col)
            if op == "eq" and rv != val:
                return False
            if op == "gte" and (rv is None or rv < val):
                return False
            if op == "lte" and (rv is None or rv > val):
                return False
        return True

    def execute(self):
        rows = self._tables.setdefault(self._table_name, [])
        if self._op == "insert":
            inserted = [dict(r) for r in self._payload]
            rows.extend(inserted)
            return _FakeResult(inserted)
        if self._op == "delete":
            kept = [r for r in rows if not self._matches(r)]
            removed = [r for r in rows if self._matches(r)]
            self._tables[self._table_name] = kept
            return _FakeResult(removed)
        matched = [dict(r) for r in rows if self._matches(r)]
        if self._order_col:
            matched.sort(key=lambda r: r.get(self._order_col, ""), reverse=self._order_desc)
        if self._limit is not None:
            matched = matched[: self._limit]
        return _FakeResult(matched)


class FakeSupabaseClient:
    def __init__(self):
        self.tables = {}

    def table(self, name):
        return _FakeQuery(self.tables, name)


def _build_series_df(
    n_rows: int = 672,
    start_iso: str = "2024-06-01T00:00:00Z",
    base_load: float = 11000.0,
    region_code: str = None,
) -> pd.DataFrame:
    start = datetime.fromisoformat(start_iso.replace("Z", "+00:00"))
    rows = []
    for i in range(n_rows):
        ts = start + timedelta(minutes=15 * i)
        val = base_load + 1500.0 * np.sin(2 * np.pi * i / 96.0)
        row = {"timestamp": ts.isoformat(), "output_mw": round(float(val), 3)}
        if region_code:
            row["region_code"] = region_code
        rows.append(row)
    return pd.DataFrame(rows)


def _load_data_api_module():
    """Import app.api.data safely even if pydantic_settings is missing in local env."""
    if "pydantic_settings" not in sys.modules:
        fake_ps = types.ModuleType("pydantic_settings")
        class _BaseSettings:
            def __init__(self, **kwargs):
                for k, v in kwargs.items():
                    setattr(self, k, v)
        fake_ps.BaseSettings = _BaseSettings
        sys.modules["pydantic_settings"] = fake_ps
    import app.core as core_pkg
    if "app.core.config" not in sys.modules:
        fake_cfg = types.ModuleType("app.core.config")
        fake_cfg.settings = types.SimpleNamespace(use_supabase=False)
        sys.modules["app.core.config"] = fake_cfg
        setattr(core_pkg, "config", fake_cfg)
    if "app.core.supabase" not in sys.modules:
        fake_sb = types.ModuleType("app.core.supabase")
        fake_sb.get_supabase = lambda: None
        fake_sb.MockDatabase = types.SimpleNamespace(_uploads={})
        sys.modules["app.core.supabase"] = fake_sb
        setattr(core_pkg, "supabase", fake_sb)
    import app.api.data as data_api
    return data_api


class TestCSVValidationAndSanitizer(unittest.TestCase):
    def test_valid_672_row_csv_clean(self):
        df = _build_series_df(672)
        clean, result = DataSanitizer().sanitize(df)
        self.assertTrue(result.is_valid)
        self.assertEqual(result.status, "clean")
        self.assertEqual(result.total_records, 672)
        self.assertEqual(result.missing_intervals, 0)
        self.assertEqual(result.interpolated_rows, 0)
        self.assertEqual(len(clean), 672)
        self.assertFalse(bool(clean["interpolated"].any()))

    def test_rejects_missing_required_columns(self):
        df = pd.DataFrame({"time": ["2024-01-01T00:00:00Z"], "load": [100.0]})
        result = DataSanitizer().validate(df)
        self.assertFalse(result.is_valid)
        self.assertEqual(result.status, "invalid")

    def test_rejects_non_finite_and_non_numeric_values(self):
        df = _build_series_df(20)
        df.loc[3, "output_mw"] = np.nan
        df.loc[7, "output_mw"] = np.inf
        result = DataSanitizer().validate(df)
        self.assertFalse(result.is_valid)
        self.assertGreaterEqual(result.invalid_numeric_rows, 2)

        df_str = _build_series_df(10)
        df_str["output_mw"] = df_str["output_mw"].astype(object)
        df_str.loc[2, "output_mw"] = "bad_num"
        result_str = DataSanitizer().validate(df_str)
        self.assertFalse(result_str.is_valid)

    def test_rejects_duplicate_timestamps(self):
        df = _build_series_df(20)
        df.loc[5, "timestamp"] = df.loc[4, "timestamp"]
        result = DataSanitizer().validate(df)
        self.assertFalse(result.is_valid)
        self.assertEqual(result.duplicate_timestamps, 1)
        self.assertTrue(any("duplicate" in e.lower() for e in result.errors))

    def test_sorts_out_of_order_timestamps(self):
        df = _build_series_df(20).iloc[::-1].reset_index(drop=True)
        clean, result = DataSanitizer().sanitize(df)
        self.assertTrue(result.is_valid)
        self.assertTrue(result.out_of_order)
        self.assertTrue(clean["timestamp"].is_monotonic_increasing)
        self.assertTrue(any("ascending" in w.lower() for w in result.warnings))

    def test_minor_gap_detected_without_silent_fabrication(self):
        df = _build_series_df(30).drop(index=[10, 11]).reset_index(drop=True)
        clean, result = DataSanitizer().sanitize(df)  # interpolate_gaps=False default
        self.assertTrue(result.is_valid)
        self.assertEqual(result.status, "minor_gaps_detected")
        self.assertEqual(result.missing_intervals, 2)
        self.assertEqual(result.interpolated_rows, 0)
        self.assertEqual(len(clean), 28)  # original rows preserved, none fabricated

    def test_major_gap_rejected(self):
        df = _build_series_df(30).drop(index=[10, 11, 12, 13, 14]).reset_index(drop=True)
        result = DataSanitizer().validate(df)
        self.assertFalse(result.is_valid)
        self.assertEqual(result.status, "major_gaps_detected")
        self.assertGreater(result.max_gap_minutes, 60)

    def test_region_and_plant_id_validation(self):
        data_api = _load_data_api_module()
        self.assertEqual(data_api.normalize_region_code(" south_tn_tneb "), "SOUTH_TN_TNEB")
        with self.assertRaises(ValueError):
            data_api.normalize_region_code("bad region!")
        with self.assertRaises(ValueError):
            data_api.validate_optional_plant_id("not-a-uuid")
        self.assertIsNotNone(
            data_api.validate_optional_plant_id("123e4567-e89b-12d3-a456-426614174000")
        )

        # Mixed region codes in CSV rejected
        df = _build_series_df(10, region_code="SOUTH_TN_TNEB")
        df.loc[5, "region_code"] = "SWISS_GRID"
        csv_text = df.to_csv(index=False)
        res = data_api.validate_csv_content(csv_text)
        self.assertFalse(res.valid)
        self.assertTrue(any("multiple region" in e.lower() for e in res.errors))

    def test_validate_csv_content_reports_min_history(self):
        data_api = _load_data_api_module()
        short_csv = _build_series_df(48).to_csv(index=False)
        short_res = data_api.validate_csv_content(short_csv)
        self.assertTrue(short_res.valid)
        self.assertFalse(short_res.meets_min_history)
        self.assertEqual(short_res.required_samples, 672)

        full_csv = _build_series_df(672, region_code="SOUTH_TN_TNEB").to_csv(index=False)
        full_res = data_api.validate_csv_content(full_csv)
        self.assertTrue(full_res.valid)
        self.assertTrue(full_res.meets_min_history)
        self.assertEqual(full_res.detected_region_code, "SOUTH_TN_TNEB")


class TestPersistenceMockedSupabase(unittest.TestCase):
    """Uses isolated FakeSupabaseClient — does NOT contact any external database."""

    def test_store_and_retrieve_historical_2024_window_by_region_and_plant(self):
        fake = FakeSupabaseClient()
        store = RealDataStore(supabase_client=fake)

        tn_df = _build_series_df(680, start_iso="2024-06-01T00:00:00Z", base_load=11500.0)
        ch_df = _build_series_df(680, start_iso="2024-06-01T00:00:00Z", base_load=6800.0)

        store.store_csv_data(tn_df, region_code="SOUTH_TN_TNEB", plant_id="plant-a")
        store.store_csv_data(ch_df, region_code="SWISS_GRID", plant_id="plant-b")

        tn_window = store.get_latest_window("SOUTH_TN_TNEB", n_samples=672, plant_id="plant-a")
        self.assertEqual(tn_window["status"], "ok")
        self.assertEqual(tn_window["row_count"], 672)
        self.assertTrue(tn_window["earliest_timestamp"] < tn_window["latest_timestamp"])
        # Last value must match the final 2024 row, NOT filtered out by wall-clock now()
        self.assertAlmostEqual(
            tn_window["load_values"][-1], float(tn_df["output_mw"].iloc[-1]), places=2
        )
        # Region scoping isolation check
        self.assertGreater(np.mean(tn_window["load_values"]), 9000.0)

    def test_insufficient_history_rejected(self):
        fake = FakeSupabaseClient()
        store = RealDataStore(supabase_client=fake)
        store.store_csv_data(_build_series_df(100), region_code="SOUTH_TN_TNEB")

        window = store.get_latest_window("SOUTH_TN_TNEB", n_samples=672)
        self.assertEqual(window["status"], "insufficient_data")
        self.assertEqual(window["row_count"], 100)
        self.assertIsNone(window["load_values"])

    def test_database_unavailable_state(self):
        _load_data_api_module()
        with patch("app.core.supabase.get_supabase", return_value=None):
            store = RealDataStore()
            store._client_override = None
            window = store.get_latest_window("SOUTH_TN_TNEB")
            self.assertEqual(window["status"], "database_unavailable")
            summary = store.get_data_summary("SOUTH_TN_TNEB")
            self.assertEqual(summary["status"], "database_unavailable")
            self.assertFalse(summary["ready_for_inference"])

    def test_duplicate_rows_in_db_flagged_invalid(self):
        fake = FakeSupabaseClient()
        fake.tables["forecast_data"] = [
            {"region_code": "SOUTH_TN_TNEB", "timestamp": "2024-06-01T00:00:00+00:00", "output_mw": 10000.0},
            {"region_code": "SOUTH_TN_TNEB", "timestamp": "2024-06-01T00:00:00+00:00", "output_mw": 10005.0},
        ]
        store = RealDataStore(supabase_client=fake)
        window = store.get_latest_window("SOUTH_TN_TNEB", n_samples=672)
        self.assertEqual(window["status"], "invalid_data")
        self.assertEqual(window["duplicate_timestamps"], 1)

    def test_incomplete_window_with_gap_rejected_in_store(self):
        fake = FakeSupabaseClient()
        store = RealDataStore(supabase_client=fake)
        # 673 generated rows with 1 dropped row in the middle => 672 rows, 1 missing 15-min interval
        df = _build_series_df(673).drop(index=[300]).reset_index(drop=True)
        store.store_csv_data(df, region_code="SOUTH_TN_TNEB")

        window = store.get_latest_window("SOUTH_TN_TNEB", n_samples=672)
        self.assertEqual(window["status"], "incomplete_window")
        self.assertEqual(window["missing_intervals"], 1)
        self.assertIsNone(window["load_values"])

    def test_irregular_sub_15min_step_rejected_in_store(self):
        fake = FakeSupabaseClient()
        store = RealDataStore(supabase_client=fake)
        df = _build_series_df(672)
        # Shift last timestamp by -5 min => 10-min step instead of 15-min
        last_ts = datetime.fromisoformat(df.loc[671, "timestamp"].replace("Z", "+00:00"))
        df.loc[671, "timestamp"] = (last_ts - timedelta(minutes=5)).isoformat()
        store.store_csv_data(df, region_code="SOUTH_TN_TNEB")

        window = store.get_latest_window("SOUTH_TN_TNEB", n_samples=672)
        self.assertEqual(window["status"], "incomplete_window")
        self.assertEqual(window["irregular_intervals"], 1)
        self.assertIsNone(window["load_values"])

    def test_inline_history_rejects_gap_duplicates_and_missing_timestamps(self):
        _load_data_api_module()
        import app.api.forecast as forecast_api

        # Missing 15-min interval inside 672-row window
        gapped_df = _build_series_df(673).drop(index=[300]).reset_index(drop=True)
        gapped_records = [
            {"timestamp": r["timestamp"], "output_mw": float(r["output_mw"])}
            for _, r in gapped_df.iterrows()
        ]
        with self.assertRaises(HTTPException) as ctx:
            forecast_api._validate_inline_history(gapped_records)
        self.assertEqual(ctx.exception.status_code, 422)
        self.assertEqual(ctx.exception.detail["error"], "incomplete_window")

        # Duplicate timestamp inside 672-row window
        dup_df = _build_series_df(672)
        dup_df.loc[10, "timestamp"] = dup_df.loc[9, "timestamp"]
        dup_records = [
            {"timestamp": r["timestamp"], "output_mw": float(r["output_mw"])}
            for _, r in dup_df.iterrows()
        ]
        with self.assertRaises(HTTPException) as ctx:
            forecast_api._validate_inline_history(dup_records)
        self.assertEqual(ctx.exception.status_code, 422)
        self.assertEqual(ctx.exception.detail["error"], "invalid_historical_data")

        # Missing timestamp field
        no_ts_records = [{"output_mw": 1000.0} for _ in range(672)]
        with self.assertRaises(HTTPException) as ctx:
            forecast_api._validate_inline_history(no_ts_records)
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertEqual(ctx.exception.detail["error"], "missing_timestamps")


class TestEndToEndPipelineRealXGBoost(unittest.TestCase):
    """Uses REAL local `.joblib.bak` XGBoost models with mocked Supabase storage."""

    def tearDown(self):
        mr.reset_model_registry()

    def test_full_csv_to_mock_db_to_real_regional_xgboost(self):
        mr.reset_model_registry()
        fake = FakeSupabaseClient()
        store = RealDataStore(supabase_client=fake)

        tn_df = _build_series_df(672, start_iso="2024-06-01T00:00:00Z", base_load=11500.0)
        ch_df = _build_series_df(672, start_iso="2024-06-01T00:00:00Z", base_load=6800.0)

        tn_clean, tn_q = DataSanitizer().sanitize(tn_df)
        ch_clean, ch_q = DataSanitizer().sanitize(ch_df)
        self.assertTrue(tn_q.is_valid)
        self.assertTrue(ch_q.is_valid)

        store.store_csv_data(tn_clean, region_code="SOUTH_TN_TNEB")
        store.store_csv_data(ch_clean, region_code="SWISS_GRID")

        tn_window = store.get_latest_window("SOUTH_TN_TNEB", n_samples=672)
        ch_window = store.get_latest_window("SWISS_GRID", n_samples=672)

        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            tn_start = datetime.fromisoformat(tn_window["latest_timestamp"]) + timedelta(minutes=15)
            ch_start = datetime.fromisoformat(ch_window["latest_timestamp"]) + timedelta(minutes=15)

            tn_fc = MLInferenceService("SOUTH_TN_TNEB").predict_from_history(
                tn_window["load_values"], forecast_start=tn_start
            )
            ch_fc = MLInferenceService("SWISS_GRID").predict_from_history(
                ch_window["load_values"], forecast_start=ch_start
            )

        self.assertEqual(len(tn_fc["predictions"]), 96)
        self.assertEqual(len(ch_fc["predictions"]), 96)
        self.assertEqual(tn_fc["metadata"]["region_code"], "SOUTH_TN_TNEB")
        self.assertEqual(ch_fc["metadata"]["region_code"], "SWISS_GRID")
        self.assertEqual(tn_fc["metadata"]["timezone"], "Asia/Kolkata")
        self.assertEqual(ch_fc["metadata"]["timezone"], "Europe/Zurich")
        # Predictions must come from distinct regional models and start in June 2024
        self.assertTrue(tn_fc["predictions"][0]["timestamp"].startswith("2024-06-08"))
        tn_pts = np.array([p["point"] for p in tn_fc["predictions"]])
        ch_pts = np.array([p["point"] for p in ch_fc["predictions"]])
        self.assertGreater(float(np.mean(tn_pts)), float(np.mean(ch_pts)) + 1000.0)
        for fc in (tn_fc, ch_fc):
            pts = np.array([p["point"] for p in fc["predictions"]])
            q10 = np.array([p["q10"] for p in fc["predictions"]])
            q90 = np.array([p["q90"] for p in fc["predictions"]])
            self.assertTrue(np.all(np.isfinite(pts)))
            self.assertTrue(np.all(q10 <= pts))
            self.assertTrue(np.all(pts <= q90))

    def test_forecast_api_no_mock_fallback_and_unsupported_targets(self):
        mr.reset_model_registry()
        _load_data_api_module()  # ensures stubs if optional pkgs absent
        import app.api.forecast as forecast_api

        # 1. Unsupported target rejected
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(forecast_api.get_forecast(target="solar", region_code="SOUTH_TN_TNEB"))
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertEqual(ctx.exception.detail["error"], "unsupported_target")

        # 2. Unknown region returns 404 (never falls back to SWISS_GRID)
        with self.assertRaises(HTTPException) as ctx:
            asyncio.run(forecast_api.get_forecast(target="load", region_code="UNKNOWN_REGION"))
        self.assertEqual(ctx.exception.status_code, 404)
        self.assertEqual(ctx.exception.detail["error"], "model_not_found")

        # 3. Database unavailable returns 503 (no silent mock fallback!)
        with patch("app.services.real_data_store.get_real_data_store") as mock_store_fn:
            fake_store = RealDataStore(supabase_client=None)
            fake_store._client_override = None
            mock_store_fn.return_value = fake_store
            with patch("app.core.supabase.get_supabase", return_value=None):
                req = forecast_api.PredictRequest(
                    region_code="SOUTH_TN_TNEB", historical_data=None
                )
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")
                    with self.assertRaises(HTTPException) as ctx:
                        asyncio.run(forecast_api.predict_forecast(req))
                self.assertEqual(ctx.exception.status_code, 503)
                self.assertEqual(ctx.exception.detail["error"], "database_unavailable")

        # 4. Short inline history returns 400 (no silent mock fallback!)
        short_records = [
            {"timestamp": r["timestamp"], "output_mw": float(r["output_mw"])}
            for _, r in _build_series_df(50).iterrows()
        ]
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            with self.assertRaises(HTTPException) as ctx:
                asyncio.run(
                    forecast_api.predict_forecast(
                        forecast_api.PredictRequest(
                            region_code="SOUTH_TN_TNEB",
                            historical_data=short_records,
                        )
                    )
                )
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertEqual(ctx.exception.detail["error"], "insufficient_data")

        # 5. Valid 672-row inline CSV triggers REAL SOUTH_TN_TNEB XGBoost inference
        full_records = [
            {"timestamp": r["timestamp"], "output_mw": float(r["output_mw"])}
            for _, r in _build_series_df(672, base_load=11500.0).iterrows()
        ]
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            resp = asyncio.run(
                forecast_api.predict_forecast(
                    forecast_api.PredictRequest(
                        region_code="SOUTH_TN_TNEB",
                        horizon_hours=24,
                        historical_data=full_records,
                    )
                )
            )
        self.assertEqual(len(resp["predictions"]), 96)
        self.assertEqual(resp["metadata"]["source"], "xgboost")
        self.assertEqual(resp["metadata"]["data_source"], "direct_csv")
        self.assertFalse(resp["metadata"]["persisted"])
        self.assertEqual(resp["metadata"]["region_code"], "SOUTH_TN_TNEB")

        # 6. /all reports unsupported solar/wind/net_load honestly (not duplicated load)
        fake = FakeSupabaseClient()
        fake.tables["uploads"] = [{"id": "upload-1", "user_id": "test-user"}]
        store = RealDataStore(supabase_client=fake)
        store.store_csv_data(
            _build_series_df(672, base_load=11500.0),
            region_code="SOUTH_TN_TNEB",
            upload_id="upload-1",
        )
        with patch("app.services.real_data_store.get_real_data_store", return_value=store):
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                all_resp = asyncio.run(
                    forecast_api.get_all_forecasts(
                        horizon_hours=24,
                        region_code="SOUTH_TN_TNEB",
                        plant_id=None,
                        user_id="test-user",
                    )
                )
        self.assertIsNotNone(all_resp["load"])
        self.assertIsNone(all_resp["solar"])
        self.assertIsNone(all_resp["wind"])
        self.assertIsNone(all_resp["net_load"])
        self.assertEqual(all_resp["supported_targets"], ["load"])
        self.assertIn("solar", all_resp["unsupported_targets"])


if __name__ == "__main__":
    unittest.main()
