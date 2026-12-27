"""
Powercast AI - FastAPI Backend
Main application entry point
"""

from fastapi import FastAPI, Request
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.middleware import SlowAPIMiddleware
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from contextlib import asynccontextmanager
import sys
import os
import logging

# Add parent paths
sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.api import (
    forecast,
    grid,
    assets,
    scenarios,
    patterns,
    plants,
    data,
    optimization,
)

from app.core.config import settings

# Rate limiting configuration
limiter = Limiter(
    key_func=get_remote_address,
    default_limits=[f"{settings.rate_limit_requests} per {settings.rate_limit_period} second"],
)

from app.services.data_service import DataServiceSingleton
from app.services.ml_inference import get_ml_service
from app.services.external_apis import get_weather_service, get_grid_service

# Configure logging
if settings.log_format == "json":
    import json
    class JSONFormatter(logging.Formatter):
        def format(self, record):
            log_data = {
                "timestamp": self.formatTime(record),
                "level": record.levelname,
                "name": record.name,
                "message": record.getMessage(),
            }
            if record.exc_info:
                log_data["exception"] = self.formatException(record.exc_info)
            return json.dumps(log_data)
    
    handler = logging.StreamHandler()
    handler.setFormatter(JSONFormatter())
    root_logger = logging.getLogger()
    root_logger.setLevel(getattr(logging, settings.log_level.upper()))
    root_logger.addHandler(handler)
    logger = logging.getLogger(__name__)
else:
    logging.basicConfig(
        level=getattr(logging, settings.log_level.upper()),
        format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
    )
    logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan handler"""
    # Startup
    logger.info("=" * 50)
    logger.info("Starting Powercast AI Backend...")
    logger.info(f"Environment: {settings.environment}")
    logger.info(f"Debug mode: {settings.debug}")

    # Validate required environment variables for production
    validation_errors = settings.validate_required_for_production()
    if validation_errors:
        for error in validation_errors:
            logger.warning(f"Configuration: {error}")
        if settings.environment == 'production':
            logger.error("Production mode requires proper configuration. Please fix the issues above.")

    # Initialize services
    DataServiceSingleton.initialize()
    ml_service = get_ml_service()
    health = ml_service.health_check()

    logger.info(f"Data service initialized")
    logger.info(
        f"ML Service: {health['status']} (Model loaded: {health['model_loaded']})"
    )

    # Check external API availability
    weather_service = get_weather_service()
    grid_service = get_grid_service()

    logger.info(
        f"Weather API: {'REAL (OpenWeather)' if weather_service.use_real_api else 'SIMULATED'}"
    )
    logger.info(
        f"Grid API: {'REAL (POSOCO/IEX)' if grid_service.use_real_api else 'SIMULATED (Southern Grid/TNEB)'}"
    )

    # Check Supabase configuration (do not claim live connectivity without querying)
    from app.core.supabase import get_supabase

    supabase = get_supabase()
    logger.info(
        f"Database: {'SUPABASE (configured, unverified)' if supabase else 'IN-MEMORY MOCK (unconfigured)'}"
    )
    logger.info(
        f"Auth: JWT={'configured' if settings.jwt_verification_configured else 'unconfigured'}, "
        f"demo_auth_active={settings.demo_auth_active}"
    )

    logger.info("=" * 50)
    logger.info("Powercast AI Backend ready!")

    yield

    # Shutdown
    logger.info("Shutting down Powercast AI Backend...")



app = FastAPI(
    title=settings.api_title,
    description="Intelligent Grid Forecasting & Optimization Platform",
    version=settings.api_version,
    lifespan=lifespan,
    docs_url="/docs" if settings.debug else None,
    redoc_url="/redoc" if settings.debug else None,
)

# Attach rate limiter to app
app.state.limiter = limiter
app.add_exception_handler(429, _rate_limit_exceeded_handler)
app.add_middleware(SlowAPIMiddleware)


# Error handling middleware
@app.middleware("http")
async def error_handling_middleware(request: Request, call_next):
    """Global error handling without leaking internal tracebacks to clients."""
    try:
        response = await call_next(request)
        return response
    except Exception:
        logger.exception("Unhandled error on %s %s", request.method, request.url.path)
        return JSONResponse(
            status_code=500,
            content={
                "error": "Internal server error",
                "detail": "An unexpected error occurred",
            },
        )


# Security response headers middleware
@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    """Attach standard baseline security headers to API responses."""
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    return response


# CORS middleware — never combine wildcard "*" origins with allow_credentials=True
_cors_origins = [
    origin for origin in settings.cors_origins if origin and origin != "*"
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept"],
)


# =========================================
# API Routers
# =========================================

# Existing routers
app.include_router(forecast.router, prefix="/api/v1/forecast", tags=["Forecast"])
app.include_router(grid.router, prefix="/api/v1/grid", tags=["Grid Status"])
app.include_router(assets.router, prefix="/api/v1/assets", tags=["Assets"])
app.include_router(scenarios.router, prefix="/api/v1/scenarios", tags=["Scenarios"])
app.include_router(patterns.router, prefix="/api/v1/patterns", tags=["Patterns"])

# New routers for frontend
app.include_router(plants.router, prefix="/api/v1/plants", tags=["Plants"])
app.include_router(data.router, prefix="/api/v1/data", tags=["Data Upload"])
app.include_router(
    optimization.router, prefix="/api/v1/optimization", tags=["Optimization"]
)


# =========================================
# Root & Health Endpoints
# =========================================


@app.get("/")
async def root():
    """Root endpoint"""
    return {
        "name": settings.api_title,
        "version": settings.api_version,
        "status": "operational",
        "docs": "/docs" if settings.debug else None,
    }


def build_health_report(
    ml_health: dict,
    supabase_configured: bool,
    supabase_client_ready: bool,
    weather_configured: bool,
    grid_configured: bool,
    groq_configured: bool,
    environment: str,
    available_regions: list,
    discovery_errors: dict,
    load_errors: dict,
    jwt_auth_configured: bool = False,
    demo_auth_active: bool = False,
) -> dict:
    """
    Build an accurate system health report without contacting external services.

    Reports overall status as ``degraded`` whenever essential dependencies
    (ML model loaded/valid or database configured) are unavailable.
    """
    api_operational = True
    model_loaded = bool(ml_health.get("model_loaded"))
    # Instantiating the Supabase client does not prove live connectivity
    database_connected = None if (supabase_configured and supabase_client_ready) else False
    forecast_inference_available = model_loaded

    degraded_reasons = []
    if not model_loaded:
        degraded_reasons.append(
            ml_health.get("load_error") or "default_ml_model_not_loaded"
        )
    if not (supabase_configured and supabase_client_ready):
        degraded_reasons.append("supabase_database_not_configured")
    if discovery_errors:
        degraded_reasons.append("model_discovery_errors_present")

    overall_status = "healthy" if not degraded_reasons else "degraded"

    db_status = (
        "configured_unverified"
        if (supabase_configured and supabase_client_ready)
        else "mock"
    )

    return {
        "status": overall_status,
        "environment": environment,
        "mode": "production" if supabase_configured else "demo",
        "api_operational": api_operational,
        "model_loaded": model_loaded,
        "database_connected": database_connected,
        "forecast_inference_available": forecast_inference_available,
        "degraded_reasons": degraded_reasons,
        "capabilities": {
            "api_operational": api_operational,
            "model_loaded": model_loaded,
            "database_configured": supabase_configured,
            "database_connected": database_connected,
            "forecast_inference_available": forecast_inference_available,
            "historical_data_store_available": bool(
                supabase_configured and supabase_client_ready
            ),
            "jwt_auth_configured": jwt_auth_configured,
            "demo_auth_active": demo_auth_active,
        },
        "services": {
            "ml_service": {
                **ml_health,
                "available_regions": available_regions,
                "discovery_errors": discovery_errors,
                "load_errors": load_errors,
            },
            "database": db_status,
            "weather_api": "configured" if weather_configured else "unavailable",
            "grid_api": (
                "configured_placeholder" if grid_configured else "unavailable"
            ),
            "ai_suggestions": "configured" if groq_configured else "unavailable",
        },
        "external_services": {
            "weather_api": {
                "configured": weather_configured,
                "status": "configured_unverified" if weather_configured else "unavailable",
            },
            "grid_api": {
                "configured": grid_configured,
                "status": "placeholder_simulated" if grid_configured else "unavailable",
            },
            "groq_llm": {
                "configured": groq_configured,
                "status": "configured_unverified" if groq_configured else "unavailable",
            },
        },
        "region": "Southern Regional Grid / TNEB",
    }


@app.get("/health")
async def health():
    """Health check endpoint distinguishing API, ML, DB, and external service states."""
    from app.services.model_registry import get_model_registry
    from app.core.supabase import get_supabase

    ml_service = get_ml_service()
    health_check = ml_service.health_check()
    registry = get_model_registry()
    supabase = get_supabase()

    return build_health_report(
        ml_health=health_check,
        supabase_configured=settings.use_supabase,
        supabase_client_ready=supabase is not None,
        weather_configured=settings.use_real_weather_api,
        grid_configured=settings.use_real_grid_api,
        groq_configured=settings.use_groq,
        environment=settings.environment,
        available_regions=registry.list_available_regions(),
        discovery_errors=registry.get_discovery_errors(),
        load_errors=registry.get_load_errors(),
        jwt_auth_configured=settings.jwt_verification_configured,
        demo_auth_active=settings.demo_auth_active,
    )


@app.get("/api/v1/config")
async def get_public_config():
    """Get public configuration (safe for frontend)"""
    return {
        "api_version": settings.api_version,
        "features": {
            "weather_api": settings.use_real_weather_api,
            "grid_api": settings.use_real_grid_api,
            "supabase": settings.use_supabase,
        },
        "forecast": {
            "horizon": settings.forecast_horizon,
            "confidence_levels": settings.confidence_levels,
        },
    }


# =========================================
# Weather & Grid Endpoints
# =========================================


@app.get("/api/v1/weather/current")
async def get_current_weather(
    lat: float = 13.0827,   # Default: Chennai (Tamil Nadu)
    lon: float = 80.2707,
):
    """Get current weather for a location (default: Chennai, Tamil Nadu)"""
    service = get_weather_service()
    return await service.get_current_weather(lat, lon)


@app.get("/api/v1/weather/forecast")
async def get_weather_forecast(
    lat: float = 13.0827,   # Default: Chennai
    lon: float = 80.2707,
    hours: int = 48,
):
    """Get weather forecast for a location"""
    service = get_weather_service()
    return await service.get_weather_forecast(lat, lon, hours)


@app.get("/api/v1/grid/prices")
async def get_grid_prices(
    area: str = "TN",   # Tamil Nadu
    hours: int = 24,
):
    """Get day-ahead IEX electricity prices (INR/MWh)"""
    service = get_grid_service()
    return await service.get_day_ahead_prices(area, hours)


@app.get("/api/v1/grid/load")
async def get_grid_load(area: str = "TN"):
    """Get current grid load for Tamil Nadu / Southern Region"""
    service = get_grid_service()
    return await service.get_grid_load(area)


# =========================================
# Run Server
# =========================================

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",
        port=8000,
        reload=settings.debug,
        log_level=settings.log_level.lower(),
    )
