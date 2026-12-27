"""
Powercast AI - Configuration Settings
Environment-based configuration with fallbacks for development
"""

from pydantic_settings import BaseSettings
from pydantic import field_validator
from typing import List, Optional
from functools import lru_cache
import logging


class Settings(BaseSettings):
    """Application settings with environment variable fallbacks"""

    # =========================================
    # API Configuration
    # =========================================
    api_title: str = "Powercast AI"
    api_version: str = "1.0.0"
    debug: bool = True
    environment: str = "development"  # development, staging, production

    # =========================================
    # CORS Configuration
    # =========================================
    cors_origins: List[str] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "https://*.vercel.app",
    ]

    # =========================================
    # Supabase Configuration
    # =========================================
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""  # For server-side operations (bypasses RLS)

    # JWT Verification (supports asymmetric JWKS ES256/RS256 and legacy HS256)
    supabase_jwt_secret: str = ""  # Legacy HS256 secret (if project uses symmetric signing)
    supabase_jwks_url: str = ""  # Optional explicit JWKS URL override
    supabase_jwt_issuer: str = ""  # Optional explicit issuer (defaults to <SUPABASE_URL>/auth/v1)
    supabase_jwt_audience: str = "authenticated"  # Expected JWT audience claim

    # Explicit development-only demo auth toggle (NEVER active in production)
    allow_demo_auth: bool = False

    @property
    def use_supabase(self) -> bool:
        """Check if Supabase is configured"""
        return bool(self.supabase_url and self.supabase_anon_key)

    @property
    def use_supabase_admin(self) -> bool:
        """Check if Supabase admin/service role is configured"""
        return bool(self.supabase_url and self.supabase_service_role_key)

    @property
    def effective_jwks_url(self) -> str:
        """Resolve JWKS endpoint for asymmetric Supabase JWT signing keys (ES256/RS256)."""
        if self.supabase_jwks_url:
            return self.supabase_jwks_url.strip()
        if self.supabase_url:
            return f"{self.supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json"
        return ""

    @property
    def effective_jwt_issuer(self) -> str:
        """Resolve expected JWT issuer claim."""
        if self.supabase_jwt_issuer:
            return self.supabase_jwt_issuer.strip().rstrip("/")
        if self.supabase_url:
            return f"{self.supabase_url.rstrip('/')}/auth/v1"
        return ""

    @property
    def jwt_verification_configured(self) -> bool:
        """True when at least one valid JWT verification method is configured."""
        return bool(self.supabase_jwt_secret or self.effective_jwks_url)

    @property
    def demo_auth_active(self) -> bool:
        """Demo identity is ONLY allowed outside production when explicitly opted in."""
        return bool(self.allow_demo_auth and self.environment != "production")

    # =========================================
    # External APIs (with fallback support)
    # =========================================

    # OpenWeather API
    openweather_api_key: str = ""
    openweather_base_url: str = "https://api.openweathermap.org/data/3.0"

    @property
    def use_real_weather_api(self) -> bool:
        """Check if real weather API is available"""
        return bool(self.openweather_api_key)

    # India Grid Data (POSOCO / SRLDC / IEX)
    # Set INDIA_GRID_API_KEY when IEX or POSOCO API is available
    india_grid_api_key: str = ""
    india_grid_base_url: str = "https://www.nldc.in"

    # Keep ENTSO-E keys as optional (for international comparison, unused by default)
    entsoe_api_key: str = ""
    entsoe_base_url: str = "https://web-api.tp.entsoe.eu/api"

    @property
    def use_real_grid_api(self) -> bool:
        """Check if real Indian grid API is available"""
        return bool(self.india_grid_api_key)

    # Groq LLM (for AI optimization suggestions and chat assistant)
    groq_api_key: str = ""
    groq_model: str = "llama3-8b-8192"

    @property
    def use_groq(self) -> bool:
        """Check if Groq LLM is configured"""
        return bool(self.groq_api_key)

    # =========================================
    # ML Model Configuration
    # =========================================
    model_path: str = "./app/models/xgboost_model.joblib"
    training_config_path: str = "./app/models/training_config.json"
    conformal_path: str = "./app/models/conformal_predictor.pkl"

    # Forecast settings
    forecast_horizon: int = 96  # 24 hours at 15-min intervals
    confidence_levels: List[float] = [0.1, 0.5, 0.9]  # Q10, Q50, Q90

    # =========================================
    # Rate Limiting
    # =========================================
    rate_limit_requests: int = 100
    rate_limit_period: int = 60  # seconds

    # =========================================
    # Logging
    # =========================================
    log_level: str = "INFO"
    log_format: str = "json"  # json or text

    # =========================================
    # Legacy/Future Configuration
    # =========================================
    database_url: str = ""  # Fallback if not using Supabase
    redis_url: str = ""  # For caching (optional)

    @field_validator('environment')
    @classmethod
    def validate_environment(cls, v: str) -> str:
        """Validate environment setting"""
        valid_environments = ['development', 'staging', 'production']
        if v.lower() not in valid_environments:
            raise ValueError(f"environment must be one of: {valid_environments}")
        return v.lower()

    def validate_required_for_production(self) -> List[str]:
        """Validate required environment variables for production"""
        errors = []
        if self.environment == 'production':
            if not self.supabase_url:
                errors.append("SUPABASE_URL is required in production")
            if not self.supabase_anon_key:
                errors.append("SUPABASE_ANON_KEY is required in production")
            if not self.supabase_service_role_key:
                errors.append("SUPABASE_SERVICE_ROLE_KEY is required in production")
            if not self.jwt_verification_configured:
                errors.append(
                    "JWT verification must be configured in production "
                    "(SUPABASE_JWKS_URL / SUPABASE_URL or SUPABASE_JWT_SECRET)"
                )
            if self.allow_demo_auth:
                errors.append(
                    "ALLOW_DEMO_AUTH must be false in production (ignored defensively at runtime)"
                )
            if self.debug:
                errors.append("DEBUG should be false in production")
            if not self.groq_api_key:
                errors.append("GROQ_API_KEY is recommended for AI features in production")
        return errors

    class Config:
        env_file = ".env"
        env_file_encoding = "utf-8"
        case_sensitive = False
        extra = "ignore"


@lru_cache()
def get_settings() -> Settings:
    """Get cached settings instance"""
    return Settings()


# Global settings instance
settings = get_settings()
