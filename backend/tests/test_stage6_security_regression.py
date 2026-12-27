"""
Powercast AI — Stage 6 Security Regression Tests

Tests service-role ownership checks on forecast_data, cross-user HTTP isolation,
protected route dependency coverage, and production demo-mode restrictions.

Note: All database clients and JWT keys in this file are isolated local mocks/fixtures.
No live Supabase project is contacted.
"""

from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch

import jwt
import numpy as np
import pandas as pd
from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.auth import get_current_user_id
from app.core.config import Settings
from app.main import app
from app.services.real_data_store import RealDataStore


TEST_HS_SECRET = "stage6-ephemeral-test-hs256-secret-not-real-9876543210"
TEST_ISSUER = "https://stage6-example.supabase.co/auth/v1"
TEST_AUDIENCE = "authenticated"


def _make_token(sub: str, exp_delta: timedelta = timedelta(minutes=15)) -> str:
    now = datetime.now(timezone.utc)
    return jwt.encode(
        {
            "sub": sub,
            "email": f"{sub}@example.test",
            "role": "authenticated",
            "iss": TEST_ISSUER,
            "aud": TEST_AUDIENCE,
            "iat": int(now.timestamp()),
            "exp": int((now + exp_delta).timestamp()),
        },
        TEST_HS_SECRET,
        algorithm="HS256",
    )


class _FakeResult:
    def __init__(self, data):
        self.data = data
        self.count = len(data)


class _FakeQuery:
    def __init__(self, tables, table_name):
        self._tables = tables
        self._table_name = table_name
        self._op = "select"
        self._payload = None
        self._filters = []
        self._order_col = None
        self._order_desc = False
        self._limit = None
        self._range = None

    def select(self, *_args, **_kwargs):
        self._op = "select"
        return self

    def insert(self, payload):
        self._op = "insert"
        self._payload = payload if isinstance(payload, list) else [payload]
        return self

    def eq(self, col, val):
        self._filters.append((col, val))
        return self

    def order(self, col, desc=False):
        self._order_col = col
        self._order_desc = desc
        return self

    def limit(self, n):
        self._limit = n
        return self

    def range(self, start, end):
        self._range = (start, end)
        return self

    def execute(self):
        rows = self._tables.setdefault(self._table_name, [])
        if self._op == "insert":
            inserted = [dict(r) for r in self._payload]
            rows.extend(inserted)
            return _FakeResult(inserted)

        matched = [
            dict(r)
            for r in rows
            if all(str(r.get(c)) == str(v) for c, v in self._filters)
        ]
        if self._order_col:
            matched.sort(key=lambda r: r.get(self._order_col, ""), reverse=self._order_desc)
        if self._range is not None:
            matched = matched[self._range[0] : self._range[1] + 1]
        elif self._limit is not None:
            matched = matched[: self._limit]
        return _FakeResult(matched)


class _FakeServiceRoleSupabase:
    """Simulates a service-role Supabase client that bypasses RLS."""

    def __init__(self):
        self.tables = {"plants": [], "uploads": [], "forecast_data": []}

    def table(self, name):
        return _FakeQuery(self.tables, name)


def _series_df(n_rows: int = 672, base_load: float = 11000.0) -> pd.DataFrame:
    start = datetime(2024, 6, 1, 0, 0, tzinfo=timezone.utc)
    return pd.DataFrame([
        {
            "timestamp": (start + timedelta(minutes=15 * i)).isoformat(),
            "output_mw": round(float(base_load + 500.0 * np.sin(2 * np.pi * i / 96.0)), 3),
        }
        for i in range(n_rows)
    ])


def _has_dependency(dep: Dependant, target_fn) -> bool:
    if dep.call is target_fn:
        return True
    return any(_has_dependency(child, target_fn) for child in dep.dependencies)


class TestForecastServiceRoleOwnership(unittest.TestCase):
    def setUp(self):
        self.fake_db = _FakeServiceRoleSupabase()
        self.store = RealDataStore(supabase_client=self.fake_db)
        self.plant_a = "11111111-1111-4111-8111-111111111111"
        self.plant_b = "22222222-2222-4222-8222-222222222222"
        self.upload_a = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"

        self.fake_db.tables["plants"].extend([
            {"id": self.plant_a, "user_id": "user-a", "name": "Plant A"},
            {"id": self.plant_b, "user_id": "user-b", "name": "Plant B"},
        ])
        self.fake_db.tables["uploads"].append(
            {"id": self.upload_a, "user_id": "user-a", "plant_id": self.plant_a}
        )
        self.store.store_csv_data(
            _series_df(672, base_load=12000.0),
            region_code="SOUTH_TN_TNEB",
            upload_id=self.upload_a,
            plant_id=self.plant_a,
        )

    def test_user_a_can_access_own_window_and_summary(self):
        win = self.store.get_latest_window(
            "SOUTH_TN_TNEB", n_samples=672, plant_id=self.plant_a, user_id="user-a"
        )
        self.assertEqual(win["status"], "ok")
        self.assertEqual(win["row_count"], 672)

        win_region = self.store.get_latest_window(
            "SOUTH_TN_TNEB", n_samples=672, user_id="user-a"
        )
        self.assertEqual(win_region["status"], "ok")

        summary = self.store.get_data_summary(
            "SOUTH_TN_TNEB", plant_id=self.plant_a, user_id="user-a"
        )
        self.assertEqual(summary["status"], "ok")
        self.assertEqual(summary["row_count"], 672)

    def test_user_b_blocked_from_user_a_forecast_data_even_on_service_role(self):
        # Direct plant_id probe -> forbidden
        win_plant = self.store.get_latest_window(
            "SOUTH_TN_TNEB", n_samples=672, plant_id=self.plant_a, user_id="user-b"
        )
        self.assertEqual(win_plant["status"], "forbidden")
        self.assertIsNone(win_plant["load_values"])

        # Unscoped region probe -> User B sees zero of User A's rows
        win_region = self.store.get_latest_window(
            "SOUTH_TN_TNEB", n_samples=672, user_id="user-b"
        )
        self.assertEqual(win_region["status"], "no_data")
        self.assertIsNone(win_region["load_values"])

        # Summary probes
        sum_plant = self.store.get_data_summary(
            "SOUTH_TN_TNEB", plant_id=self.plant_a, user_id="user-b"
        )
        self.assertEqual(sum_plant["status"], "forbidden")

        sum_region = self.store.get_data_summary("SOUTH_TN_TNEB", user_id="user-b")
        self.assertEqual(sum_region["status"], "no_data")
        self.assertEqual(sum_region["row_count"], 0)

    def test_http_endpoints_enforce_cross_user_forecast_and_upload_isolation(self):
        cfg = Settings(
            environment="production",
            debug=False,
            supabase_url="https://stage6-example.supabase.co",
            supabase_anon_key="fake-anon",
            supabase_service_role_key="fake-service",
            supabase_jwt_secret=TEST_HS_SECRET,
            supabase_jwt_audience=TEST_AUDIENCE,
            allow_demo_auth=True,  # Must stay disabled in production
        )
        client = TestClient(app)
        headers_b = {"Authorization": f"Bearer {_make_token('user-b')}"}

        with patch("app.core.auth.default_settings", cfg), \
             patch("app.services.real_data_store.get_real_data_store", return_value=self.store), \
             patch("app.api.data.get_supabase", return_value=self.fake_db):
            # Forecast window for User A's plant -> 403
            r1 = client.get(
                f"/api/v1/forecast?region_code=SOUTH_TN_TNEB&plant_id={self.plant_a}",
                headers=headers_b,
            )
            self.assertEqual(r1.status_code, 403)

            # Data summary for User A's plant -> 403
            r2 = client.get(
                f"/api/v1/forecast/data-summary?region_code=SOUTH_TN_TNEB&plant_id={self.plant_a}",
                headers=headers_b,
            )
            self.assertEqual(r2.status_code, 403)

            # Listing uploads for User A's plant -> 403
            r3 = client.get(
                f"/api/v1/data?plant_id={self.plant_a}",
                headers=headers_b,
            )
            self.assertEqual(r3.status_code, 403)

            # Uploading CSV targeting User A's plant -> 403
            csv_bytes = _series_df(10).to_csv(index=False).encode("utf-8")
            r4 = client.post(
                "/api/v1/data",
                headers=headers_b,
                data={"region_code": "SOUTH_TN_TNEB", "plant_id": self.plant_a},
                files={"file": ("attack.csv", csv_bytes, "text/csv")},
            )
            self.assertEqual(r4.status_code, 403)

            # Expired token rejected even when demo flag is true in production
            expired_headers = {
                "Authorization": f"Bearer {_make_token('user-a', exp_delta=timedelta(minutes=-1))}"
            }
            r5 = client.get("/api/v1/plants", headers=expired_headers)
            self.assertEqual(r5.status_code, 401)


class TestProtectedRouteCoverage(unittest.TestCase):
    """Ensure no user-data or mutation endpoint was accidentally left unprotected."""

    def test_all_sensitive_routes_require_get_current_user_id(self):
        from app.api import plants, data, optimization, forecast

        # Routers where every single route requires authentication
        fully_protected = [
            ("/api/v1/plants", plants.router),
            ("/api/v1/data", data.router),
            ("/api/v1/optimization", optimization.router),
        ]

        checked = 0
        for prefix, router in fully_protected:
            for route in router.routes:
                if not isinstance(route, APIRoute):
                    continue
                checked += 1
                self.assertTrue(
                    _has_dependency(route.dependant, get_current_user_id),
                    f"Route {sorted(route.methods or set())} {prefix}{route.path} is missing get_current_user_id!",
                )

        # Specific forecast routes that access persisted user data or trigger ML compute
        protected_forecast = {
            ("GET", ""),
            ("POST", "/predict"),
            ("GET", "/all"),
            ("GET", "/data-summary"),
        }
        forecast_checked = 0
        for route in forecast.router.routes:
            if not isinstance(route, APIRoute):
                continue
            methods = route.methods or set()
            if any((m, route.path) in protected_forecast for m in methods):
                forecast_checked += 1
                checked += 1
                self.assertTrue(
                    _has_dependency(route.dependant, get_current_user_id),
                    f"Forecast route {sorted(methods)} /api/v1/forecast{route.path} is missing get_current_user_id!",
                )

        self.assertEqual(forecast_checked, 4)
        self.assertGreaterEqual(checked, 20)


class TestStabilizationContracts(unittest.TestCase):
    """Regression tests for live defects discovered during stabilization audit."""

    def test_mock_seeded_suggestions_validate_against_schema(self):
        from app.api.optimization import SuggestionResponse
        from app.core.supabase import MockDatabase

        MockDatabase._suggestions.clear()
        MockDatabase.seed_demo_data(user_id="demo-user")
        self.assertGreaterEqual(len(MockDatabase._suggestions), 1)
        for s in MockDatabase._suggestions.values():
            validated = SuggestionResponse(**s)
            self.assertEqual(validated.status.value, "pending")
            self.assertGreaterEqual(validated.confidence, 0)

    def test_assets_patterns_and_grid_contracts_are_honest(self):
        client = TestClient(app)

        assets = client.get("/api/v1/assets").json()
        self.assertGreater(assets["count"], 0)
        self.assertTrue(all(a["region"] == "SOUTH_TN_TNEB" for a in assets["assets"]))
        self.assertTrue(all(a["simulated"] is True for a in assets["assets"]))
        self.assertEqual(client.get("/api/v1/assets/does-not-exist").status_code, 404)

        self.assertEqual(client.get("/api/v1/patterns/does-not-exist").status_code, 404)

        grid_opt = client.get("/api/v1/grid/optimization").json()
        self.assertEqual(grid_opt["status"], "SIMULATED")
        self.assertTrue(grid_opt["simulated"])
        self.assertIsNone(grid_opt["objective_value"])


if __name__ == "__main__":
    unittest.main()
