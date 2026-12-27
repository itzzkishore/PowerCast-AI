"""
Powercast AI - Supabase JWT Authentication & Authorization

Supports both modern asymmetric Supabase signing keys (ES256 / RS256 via JWKS)
and legacy symmetric HS256 JWT secrets (via SUPABASE_JWT_SECRET).

Security invariants:
- Never trust client-supplied user_id headers, query params, or request bodies.
- Reject missing, malformed, expired, wrong-issuer, wrong-audience, and
  unsupported-algorithm (e.g. ``none``) tokens.
- Never allow ``demo-user`` in production even if ``ALLOW_DEMO_AUTH=true``.
- Never log raw JWTs, signing secrets, or Authorization headers.
"""

from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any, Dict, Optional
import logging

import jwt
from jwt import InvalidTokenError, PyJWKClient
from fastapi import Depends, HTTPException, Header

from app.core.config import Settings, settings as default_settings

logger = logging.getLogger(__name__)

SUPPORTED_ASYMMETRIC_ALGS = ("ES256", "RS256")
SUPPORTED_SYMMETRIC_ALGS = ("HS256",)
ALL_SUPPORTED_ALGS = SUPPORTED_ASYMMETRIC_ALGS + SUPPORTED_SYMMETRIC_ALGS

DEMO_USER_ID = "demo-user"


@dataclass(frozen=True)
class AuthenticatedUser:
    """Verified identity extracted from a Supabase JWT (or explicit dev-only demo mode)."""

    user_id: str
    email: Optional[str] = None
    role: str = "authenticated"
    is_demo: bool = False
    claims: Dict[str, Any] = field(default_factory=dict)


def redact_auth_header(header: Optional[str]) -> str:
    """Return a safe log representation of an Authorization header without exposing the token."""
    if not header:
        return "<missing>"
    parts = header.strip().split(" ", 1)
    if len(parts) != 2:
        return "<malformed>"
    return f"{parts[0]} <redacted>"


def extract_bearer_token(authorization: Optional[str]) -> Optional[str]:
    """Extract the bearer token string from an Authorization header, rejecting malformed schemes."""
    if authorization is None:
        return None
    stripped = authorization.strip()
    if not stripped:
        return None
    parts = stripped.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise HTTPException(
            status_code=401,
            detail={
                "error": "invalid_authorization_header",
                "message": "Authorization header must use the Bearer scheme.",
            },
            headers={"WWW-Authenticate": "Bearer"},
        )
    token = parts[1].strip()
    if not token:
        raise HTTPException(
            status_code=401,
            detail={
                "error": "invalid_authorization_header",
                "message": "Bearer token is empty.",
            },
            headers={"WWW-Authenticate": "Bearer"},
        )
    return token


@lru_cache(maxsize=4)
def _get_jwks_client(jwks_url: str) -> PyJWKClient:
    """Return a cached PyJWKClient for asymmetric key lookup."""
    return PyJWKClient(jwks_url, cache_keys=True, lifespan=300)


def verify_supabase_jwt(
    token: str,
    cfg: Optional[Settings] = None,
    jwks_client: Optional[PyJWKClient] = None,
) -> AuthenticatedUser:
    """
    Verify a Supabase JWT and return an ``AuthenticatedUser``.

    Raises ``HTTPException(401)`` on any invalid/expired/mismatched token and
    ``HTTPException(503)`` when verification keys are not configured for the
    token's signing algorithm.
    """
    active_cfg = cfg or default_settings

    try:
        header = jwt.get_unverified_header(token)
    except InvalidTokenError:
        raise HTTPException(
            status_code=401,
            detail={
                "error": "invalid_token",
                "message": "Malformed JWT header.",
            },
            headers={"WWW-Authenticate": "Bearer"},
        )

    alg = str(header.get("alg", "")).upper()
    if alg not in ALL_SUPPORTED_ALGS:
        logger.warning("Rejected JWT with unsupported signing algorithm: %s", alg or "<none>")
        raise HTTPException(
            status_code=401,
            detail={
                "error": "unsupported_algorithm",
                "message": "JWT signing algorithm is not permitted.",
            },
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Resolve verification key based strictly on configured server-side method
    signing_key: Any
    if alg in SUPPORTED_SYMMETRIC_ALGS:
        if not active_cfg.supabase_jwt_secret:
            raise HTTPException(
                status_code=503,
                detail={
                    "error": "auth_not_configured",
                    "message": "Symmetric JWT verification (SUPABASE_JWT_SECRET) is not configured.",
                },
            )
        signing_key = active_cfg.supabase_jwt_secret
    else:
        jwks_url = active_cfg.effective_jwks_url
        if not jwks_url and jwks_client is None:
            raise HTTPException(
                status_code=503,
                detail={
                    "error": "auth_not_configured",
                    "message": "Asymmetric JWT verification (SUPABASE_JWKS_URL / SUPABASE_URL) is not configured.",
                },
            )
        try:
            client = jwks_client or _get_jwks_client(jwks_url)
            signing_key = client.get_signing_key_from_jwt(token).key
        except Exception:
            logger.warning("Failed to resolve JWKS signing key for incoming JWT.")
            raise HTTPException(
                status_code=401,
                detail={
                    "error": "invalid_token",
                    "message": "Unable to verify token signing key.",
                },
                headers={"WWW-Authenticate": "Bearer"},
            )

    expected_issuer = active_cfg.effective_jwt_issuer or None
    expected_audience = active_cfg.supabase_jwt_audience or None

    decode_options: Dict[str, Any] = {
        "require": ["sub", "exp"],
        "verify_signature": True,
        "verify_exp": True,
        "verify_aud": bool(expected_audience),
        "verify_iss": bool(expected_issuer),
    }

    try:
        claims = jwt.decode(
            token,
            signing_key,
            algorithms=[alg],
            audience=expected_audience,
            issuer=expected_issuer,
            options=decode_options,
        )
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=401,
            detail={
                "error": "token_expired",
                "message": "Authentication token has expired.",
            },
            headers={"WWW-Authenticate": 'Bearer error="invalid_token", error_description="token expired"'},
        )
    except InvalidTokenError:
        raise HTTPException(
            status_code=401,
            detail={
                "error": "invalid_token",
                "message": "Invalid authentication token.",
            },
            headers={"WWW-Authenticate": "Bearer"},
        )

    sub = claims.get("sub")
    if not isinstance(sub, str) or not sub.strip():
        raise HTTPException(
            status_code=401,
            detail={
                "error": "invalid_token",
                "message": "Token is missing a valid subject (sub) claim.",
            },
            headers={"WWW-Authenticate": "Bearer"},
        )

    return AuthenticatedUser(
        user_id=sub.strip(),
        email=claims.get("email") if isinstance(claims.get("email"), str) else None,
        role=str(claims.get("role") or "authenticated"),
        is_demo=False,
        claims=claims,
    )


def get_current_user(
    authorization: Optional[str] = Header(None),
) -> AuthenticatedUser:
    """
    FastAPI dependency returning the verified authenticated user.

    - If an Authorization header is provided, it MUST be a valid Bearer Supabase JWT.
    - If no Authorization header is provided:
      - In non-production with ``ALLOW_DEMO_AUTH=true``, returns the explicit demo user.
      - Otherwise fails closed with HTTP 401 (or 503 if auth is unconfigured in dev).
    """
    token = extract_bearer_token(authorization)
    if token is not None:
        return verify_supabase_jwt(token, cfg=default_settings)

    # No credentials supplied: only allow explicit development-only demo mode
    if default_settings.demo_auth_active:
        return AuthenticatedUser(
            user_id=DEMO_USER_ID,
            email="demo@powercast.ai",
            role="demo",
            is_demo=True,
        )

    if not default_settings.jwt_verification_configured:
        raise HTTPException(
            status_code=503,
            detail={
                "error": "auth_not_configured",
                "message": (
                    "Authentication is not configured. Configure Supabase JWT settings "
                    "(SUPABASE_URL / SUPABASE_JWKS_URL or SUPABASE_JWT_SECRET), "
                    "or set ALLOW_DEMO_AUTH=true in non-production development only."
                ),
            },
        )

    raise HTTPException(
        status_code=401,
        detail={
            "error": "authentication_required",
            "message": "Missing Bearer authentication token.",
        },
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_current_user_id(
    user: AuthenticatedUser = Depends(get_current_user),
) -> str:
    """FastAPI dependency returning only the verified user_id string."""
    return user.user_id
