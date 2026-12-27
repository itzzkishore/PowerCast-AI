"""Health endpoint tests for Powercast AI backend."""

from fastapi.testclient import TestClient
from app.main import app, build_health_report

client = TestClient(app)


def test_root():
    response = client.get("/")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "operational"
    assert "name" in data


def test_health_reports_distinct_dependency_states():
    response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] in ("healthy", "degraded")
    assert data["api_operational"] is True
    assert "model_loaded" in data
    assert "database_connected" in data
    assert "forecast_inference_available" in data
    assert "degraded_reasons" in data
    assert "ml_service" in data["services"]
    assert "external_services" in data


def test_build_health_report_degraded_when_model_missing():
    report = build_health_report(
        ml_health={"model_loaded": False, "load_error": "artifact missing"},
        supabase_configured=True,
        supabase_client_ready=True,
        weather_configured=False,
        grid_configured=False,
        groq_configured=False,
        environment="development",
        available_regions=[],
        discovery_errors={},
        load_errors={"SWISS_GRID": "artifact missing"},
    )
    assert report["status"] == "degraded"
    assert report["api_operational"] is True
    assert report["model_loaded"] is False
    assert report["forecast_inference_available"] is False
    assert "artifact missing" in report["degraded_reasons"]
    assert report["external_services"]["weather_api"]["status"] == "unavailable"


def test_build_health_report_degraded_when_supabase_unconfigured():
    report = build_health_report(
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
    assert report["status"] == "degraded"
    assert report["api_operational"] is True
    assert report["model_loaded"] is True
    assert report["database_connected"] is False
    assert report["forecast_inference_available"] is True
    assert "supabase_database_not_configured" in report["degraded_reasons"]
    assert report["external_services"]["grid_api"]["status"] == "placeholder_simulated"
    assert report["external_services"]["weather_api"]["status"] == "configured_unverified"


def test_build_health_report_healthy_when_core_dependencies_ready():
    report = build_health_report(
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
    assert report["status"] == "healthy"
    assert report["degraded_reasons"] == []
    # Client creation alone does not verify live database reachability
    assert report["database_connected"] is None
    assert report["services"]["database"] == "configured_unverified"
