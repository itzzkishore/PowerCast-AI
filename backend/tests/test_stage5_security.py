"""
Powercast AI — Stage 5 Security & Authentication Tests

All cryptographic keys, secrets, and JWTs used in this file are ephemeral
in-memory test fixtures generated at runtime. Zero real credentials are used.
"""

from datetime import datetime, timedelta, timezone
import io
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch

import jwt
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from fastapi import HTTPException
from fastapi.testclient import TestClient

BACKEND_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_ROOT.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.auth import (
    AuthenticatedUser,
    extract_bearer_token,
    get_current_user,
    redact_auth_header,
    verify_supabase_jwt,
)
from app.core.config import Settings
from app.core.supabase import MockDatabase
from app.api.data import MAX_UPLOAD_BYTES, sanitize_filename
from app.main import app


TEST_HS_SECRET = "ephemeral-unit-test-hs256-secret-value-not-real-0123456789"
TEST_ISSUER = "https://example-project.supabase.co/auth/v1"
TEST_AUDIENCE = "authenticated"


def _make_hs_token(
    sub: str = "user-a-uuid",
    secret: str = TEST_HS_SECRET,
    exp_delta: timedelta = timedelta(minutes=15),
    iss: str = TEST_ISSUER,
    aud: str = TEST_AUDIENCE,
    extra: dict | None = None,
) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": sub,
        "email": f"{sub}@example.test",
        "role": "authenticated",
        "iss": iss,
        "aud": aud,
        "iat": int(now.timestamp()),
        "exp": int((now + exp_delta).timestamp()),
    }
    if extra:
        payload.update(extra)
    return jwt.encode(payload, secret, algorithm="HS256")


class _FakeJWKSClient:
    def __init__(self, public_key):
        self._public_key = public_key

    def get_signing_key_from_jwt(self, _token):
        return types.SimpleNamespace(key=self._public_key)


class TestJWTVerification(unittest.TestCase):
    def setUp(self):
        self.hs_cfg = Settings(
            environment="production",
            debug=False,
            supabase_url="https://example-project.supabase.co",
            supabase_anon_key="fake-anon",
            supabase_service_role_key="fake-service",
            supabase_jwt_secret=TEST_HS_SECRET,
            supabase_jwt_audience=TEST_AUDIENCE,
            allow_demo_auth=True,  # MUST be ignored in production
        )

    def test_valid_hs256_jwt(self):
        token = _make_hs_token(sub="user-alpha")
        user = verify_supabase_jwt(token, cfg=self.hs_cfg)
        self.assertEqual(user.user_id, "user-alpha")
        self.assertEqual(user.role, "authenticated")
        self.assertFalse(user.is_demo)

    def test_valid_rs256_jwt_via_jwks(self):
        private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        public_key = private_key.public_key()
        now = datetime.now(timezone.utc)
        token = jwt.encode(
            {
                "sub": "user-rs256",
                "iss": TEST_ISSUER,
                "aud": TEST_AUDIENCE,
                "iat": int(now.timestamp()),
                "exp": int((now + timedelta(minutes=10)).timestamp()),
            },
            private_key,
            algorithm="RS256",
            headers={"kid": "test-rsa-key-1"},
        )
        user = verify_supabase_jwt(
            token,
            cfg=self.hs_cfg,
            jwks_client=_FakeJWKSClient(public_key),
        )
        self.assertEqual(user.user_id, "user-rs256")
        self.assertFalse(user.is_demo)

    def test_valid_es256_jwt_via_jwks(self):
        private_key = ec.generate_private_key(ec.SECP256R1())
        public_key = private_key.public_key()
        now = datetime.now(timezone.utc)
        token = jwt.encode(
            {
                "sub": "user-es256",
                "iss": TEST_ISSUER,
                "aud": TEST_AUDIENCE,
                "iat": int(now.timestamp()),
                "exp": int((now + timedelta(minutes=10)).timestamp()),
            },
            private_key,
            algorithm="ES256",
            headers={"kid": "test-ec-key-1"},
        )
        user = verify_supabase_jwt(
            token,
            cfg=self.hs_cfg,
            jwks_client=_FakeJWKSClient(public_key),
        )
        self.assertEqual(user.user_id, "user-es256")

    def test_rejects_expired_jwt(self):
        token = _make_hs_token(exp_delta=timedelta(minutes=-5))
        with self.assertRaises(HTTPException) as ctx:
            verify_supabase_jwt(token, cfg=self.hs_cfg)
        self.assertEqual(ctx.exception.status_code, 401)
        self.assertEqual(ctx.exception.detail["error"], "token_expired")

    def test_rejects_wrong_signature(self):
        token = _make_hs_token(secret="different-wrong-secret-0123456789abcdef")
        with self.assertRaises(HTTPException) as ctx:
            verify_supabase_jwt(token, cfg=self.hs_cfg)
        self.assertEqual(ctx.exception.status_code, 401)

    def test_rejects_wrong_issuer_and_audience(self):
        bad_iss = _make_hs_token(iss="https://evil.example/auth/v1")
        with self.assertRaises(HTTPException) as ctx:
            verify_supabase_jwt(bad_iss, cfg=self.hs_cfg)
        self.assertEqual(ctx.exception.status_code, 401)

        bad_aud = _make_hs_token(aud="service_role")
        with self.assertRaises(HTTPException) as ctx:
            verify_supabase_jwt(bad_aud, cfg=self.hs_cfg)
        self.assertEqual(ctx.exception.status_code, 401)

    def test_rejects_alg_none_and_malformed_tokens(self):
        none_token = jwt.encode(
            {"sub": "attacker", "exp": 9999999999},
            key="",
            algorithm="none",
        )
        with self.assertRaises(HTTPException) as ctx:
            verify_supabase_jwt(none_token, cfg=self.hs_cfg)
        self.assertEqual(ctx.exception.status_code, 401)
        self.assertEqual(ctx.exception.detail["error"], "unsupported_algorithm")

        with self.assertRaises(HTTPException) as ctx:
            verify_supabase_jwt("not.a.valid.jwt", cfg=self.hs_cfg)
        self.assertEqual(ctx.exception.status_code, 401)

    def test_rejects_missing_sub_claim(self):
        now = datetime.now(timezone.utc)
        token = jwt.encode(
            {
                "iss": TEST_ISSUER,
                "aud": TEST_AUDIENCE,
                "exp": int((now + timedelta(minutes=10)).timestamp()),
            },
            TEST_HS_SECRET,
            algorithm="HS256",
        )
        with self.assertRaises(HTTPException) as ctx:
            verify_supabase_jwt(token, cfg=self.hs_cfg)
        self.assertEqual(ctx.exception.status_code, 401)

    def test_production_disables_demo_auth(self):
        self.assertFalse(self.hs_cfg.demo_auth_active)
        errors = self.hs_cfg.validate_required_for_production()
        self.assertTrue(any("ALLOW_DEMO_AUTH" in e for e in errors))

        with patch("app.core.auth.default_settings", self.hs_cfg):
            with self.assertRaises(HTTPException) as ctx:
                get_current_user(authorization=None)
            self.assertEqual(ctx.exception.status_code, 401)

    def test_dev_only_demo_auth_requires_explicit_flag(self):
        dev_off = Settings(environment="development", allow_demo_auth=False)
        self.assertFalse(dev_off.demo_auth_active)
        with patch("app.core.auth.default_settings", dev_off):
            with self.assertRaises(HTTPException) as ctx:
                get_current_user(authorization=None)
            self.assertEqual(ctx.exception.status_code, 503)

        dev_on = Settings(environment="development", allow_demo_auth=True)
        self.assertTrue(dev_on.demo_auth_active)
        with patch("app.core.auth.default_settings", dev_on):
            user = get_current_user(authorization=None)
            self.assertTrue(user.is_demo)
            self.assertEqual(user.user_id, "demo-user")

    def test_bearer_extraction_and_redaction(self):
        with self.assertRaises(HTTPException):
            extract_bearer_token("Basic dXNlcjpwYXNz")
        with self.assertRaises(HTTPException):
            extract_bearer_token("Bearer   ")
        self.assertEqual(extract_bearer_token("Bearer abc.def.ghi"), "abc.def.ghi")
        redacted = redact_auth_header("Bearer super-secret-jwt-value")
        self.assertNotIn("super-secret-jwt-value", redacted)
        self.assertEqual(redacted, "Bearer <redacted>")


class TestAuthorizationAndHardeningHTTP(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.prod_cfg = Settings(
            environment="production",
            debug=False,
            supabase_url="https://example-project.supabase.co",
            supabase_anon_key="fake-anon",
            supabase_service_role_key="fake-service",
            supabase_jwt_secret=TEST_HS_SECRET,
            supabase_jwt_audience=TEST_AUDIENCE,
            allow_demo_auth=False,
        )
        self.token_a = _make_hs_token(sub="user-a")
        self.token_b = _make_hs_token(sub="user-b")
        self.headers_a = {"Authorization": f"Bearer {self.token_a}"}
        self.headers_b = {"Authorization": f"Bearer {self.token_b}"}

        # Reset MockDatabase state cleanly for each test
        MockDatabase._plants.clear()
        MockDatabase._uploads.clear()
        MockDatabase._suggestions.clear()

    def test_unauthenticated_requests_rejected(self):
        with patch("app.core.auth.default_settings", self.prod_cfg):
            self.assertEqual(self.client.get("/api/v1/plants").status_code, 401)
            self.assertEqual(self.client.get("/api/v1/data").status_code, 401)
            self.assertEqual(self.client.get("/api/v1/optimization").status_code, 401)
            self.assertEqual(self.client.get("/api/v1/forecast").status_code, 401)
            self.assertEqual(
                self.client.post("/api/v1/forecast/predict", json={}).status_code, 401
            )

    def test_cross_user_plant_isolation(self):
        with patch("app.core.auth.default_settings", self.prod_cfg), \
             patch("app.api.plants.get_supabase", return_value=None):
            create_resp = self.client.post(
                "/api/v1/plants",
                headers={**self.headers_a, "X-User-Id": "spoofed-admin"},
                json={
                    "name": "User A Solar",
                    "type": "solar",
                    "capacity_mw": 250.0,
                },
            )
            self.assertEqual(create_resp.status_code, 201)
            plant = create_resp.json()
            self.assertEqual(plant["user_id"], "user-a")
            plant_id = plant["id"]

            # User B cannot read, update, or delete User A's plant
            self.assertEqual(
                self.client.get(f"/api/v1/plants/{plant_id}", headers=self.headers_b).status_code,
                403,
            )
            self.assertEqual(
                self.client.patch(
                    f"/api/v1/plants/{plant_id}",
                    headers=self.headers_b,
                    json={"name": "Hijacked"},
                ).status_code,
                403,
            )
            self.assertEqual(
                self.client.delete(
                    f"/api/v1/plants/{plant_id}", headers=self.headers_b
                ).status_code,
                403,
            )
            # User A's list contains it; User B's list does not
            self.assertEqual(
                len(self.client.get("/api/v1/plants", headers=self.headers_a).json()["plants"]),
                1,
            )
            self.assertEqual(
                len(self.client.get("/api/v1/plants", headers=self.headers_b).json()["plants"]),
                0,
            )

    def test_cross_user_upload_and_suggestion_isolation(self):
        with patch("app.core.auth.default_settings", self.prod_cfg), \
             patch("app.api.data.get_supabase", return_value=None), \
             patch("app.api.optimization.get_supabase", return_value=None):
            MockDatabase._uploads["up-a"] = {
                "id": "up-a",
                "user_id": "user-a",
                "filename": "a.csv",
                "file_size": 120,
                "rows_count": 10,
                "status": "completed",
                "uploaded_at": datetime.now(timezone.utc).isoformat(),
            }
            self.assertEqual(
                self.client.get("/api/v1/data/up-a", headers=self.headers_b).status_code, 403
            )
            self.assertEqual(
                self.client.delete("/api/v1/data/up-a", headers=self.headers_b).status_code, 403
            )

            MockDatabase._suggestions["sug-a"] = {
                "id": "sug-a",
                "user_id": "user-a",
                "type": "dispatch",
                "priority": "high",
                "title": "Test",
                "description": "Test desc",
                "confidence": 80.0,
                "affected_plant_ids": [],
                "status": "pending",
                "metadata": {},
                "created_at": datetime.now(timezone.utc).isoformat(),
            }
            self.assertEqual(
                self.client.get("/api/v1/optimization/sug-a", headers=self.headers_b).status_code,
                403,
            )
            self.assertEqual(
                self.client.patch(
                    "/api/v1/optimization/sug-a/apply", headers=self.headers_b
                ).status_code,
                403,
            )
            self.assertEqual(
                self.client.patch(
                    "/api/v1/optimization/sug-a/dismiss", headers=self.headers_b
                ).status_code,
                403,
            )
            self.assertEqual(
                self.client.delete(
                    "/api/v1/optimization/sug-a", headers=self.headers_b
                ).status_code,
                403,
            )

    def test_pagination_bounds_enforced(self):
        with patch("app.core.auth.default_settings", self.prod_cfg):
            self.assertEqual(
                self.client.get("/api/v1/plants?limit=9999", headers=self.headers_a).status_code,
                422,
            )
            self.assertEqual(
                self.client.get("/api/v1/plants?offset=-1", headers=self.headers_a).status_code,
                422,
            )
            self.assertEqual(
                self.client.get("/api/v1/data?limit=500", headers=self.headers_a).status_code,
                422,
            )
            self.assertEqual(
                self.client.get(
                    "/api/v1/optimization?limit=500", headers=self.headers_a
                ).status_code,
                422,
            )

    def test_upload_limits_and_filename_sanitization(self):
        self.assertEqual(sanitize_filename("../../etc/passwd.csv"), "passwd.csv")
        self.assertEqual(sanitize_filename("my data (1).csv"), "my_data__1_.csv")

        with patch("app.core.auth.default_settings", self.prod_cfg):
            # Reject non-CSV extension
            bad_ext = self.client.post(
                "/api/v1/data/validate",
                headers=self.headers_a,
                files={"file": ("payload.exe", b"mz", "application/octet-stream")},
            )
            self.assertEqual(bad_ext.status_code, 400)

            # Reject oversized CSV (> MAX_UPLOAD_BYTES)
            oversized = b"timestamp,output_mw\n" + (b"0" * (MAX_UPLOAD_BYTES + 10))
            too_big = self.client.post(
                "/api/v1/data/validate",
                headers=self.headers_a,
                files={"file": ("big.csv", oversized, "text/csv")},
            )
            self.assertEqual(too_big.status_code, 413)

    def test_security_headers_and_cors(self):
        resp = self.client.get("/")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(resp.headers.get("x-frame-options"), "DENY")
        self.assertIsNotNone(resp.headers.get("referrer-policy"))

        # Ensure wildcard origin is never echoed with credentials
        preflight = self.client.options(
            "/",
            headers={
                "Origin": "https://evil-attacker.example",
                "Access-Control-Request-Method": "GET",
            },
        )
        self.assertNotEqual(preflight.headers.get("access-control-allow-origin"), "*")


class TestRLSMigrationStaticChecks(unittest.TestCase):
    """Static verification of the additive Stage 5 SQL migration (no live DB applied)."""

    def test_rls_migration_policies_complete(self):
        sql_path = REPO_ROOT / "supabase" / "migrations" / "20261225_stage5_strict_rls.sql"
        self.assertTrue(sql_path.exists())
        sql = sql_path.read_text(encoding="utf-8")

        for table in (
            "plants",
            "uploads",
            "forecast_data",
            "optimization_suggestions",
            "plant_metrics",
            "model_registry",
        ):
            self.assertIn(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;", sql)

        for table in (
            "plants",
            "uploads",
            "forecast_data",
            "optimization_suggestions",
            "plant_metrics",
        ):
            self.assertIn(f'DROP POLICY IF EXISTS "allow_all_demo" ON {table};', sql)
            self.assertIn(f"REVOKE ALL ON TABLE {table} FROM anon;", sql)

        # Ensure no permissive allow_all_demo policy is re-created
        self.assertNotIn('CREATE POLICY "allow_all_demo"', sql)
        # Ensure parent ownership EXISTS checks exist for child tables
        self.assertIn("FROM uploads u", sql)
        self.assertIn("FROM plants p", sql)
        # Ensure demo-user defaults are dropped
        self.assertIn("ALTER TABLE plants ALTER COLUMN user_id DROP DEFAULT;", sql)
        self.assertIn("ALTER TABLE uploads ALTER COLUMN user_id DROP DEFAULT;", sql)
        self.assertIn(
            "ALTER TABLE optimization_suggestions ALTER COLUMN user_id DROP DEFAULT;", sql
        )
        # Ensure model_registry writes restricted to service_role
        self.assertIn(
            "REVOKE INSERT, UPDATE, DELETE ON TABLE model_registry FROM anon, authenticated;",
            sql,
        )


if __name__ == "__main__":
    unittest.main()
