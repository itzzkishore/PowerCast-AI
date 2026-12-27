"""
Powercast AI - Forecast API Routes
Multi-region XGBoost load forecasting with strict validation and NO silent mock fallbacks.
"""
from fastapi import APIRouter, Query, HTTPException, Depends
from pydantic import BaseModel, Field
from typing import Optional, List, Dict, Any
from datetime import datetime, timedelta
import math
import pandas as pd

from app.core.auth import get_current_user_id
from app.services.ml_inference import (
    get_ml_service,
    get_available_regions,
    get_region_status,
)
from app.services.data_sanitizer import DataSanitizer

router = APIRouter()

MIN_HISTORY_SAMPLES = 672  # 1 week at 15-minute intervals
MAX_HORIZON_HOURS = 24     # 96 steps at 15-minute intervals
SUPPORTED_TARGETS = ("load",)
UNSUPPORTED_TARGETS = ("solar", "wind", "net_load")


def _normalize_region(region_code: str) -> str:
    code = (region_code or "").strip().upper()
    if not code:
        raise HTTPException(
            status_code=400,
            detail={
                "error": "invalid_region",
                "message": "region_code must be specified.",
                "available_regions": get_available_regions(),
            },
        )
    return code


def _require_supported_target(target: str) -> str:
    t = (target or "").strip().lower()
    if t not in SUPPORTED_TARGETS:
        raise HTTPException(
            status_code=400,
            detail={
                "error": "unsupported_target",
                "target": target,
                "supported_targets": list(SUPPORTED_TARGETS),
                "message": (
                    f"Target '{target}' is not supported by the current XGBoost models. "
                    "Only 'load' forecasting models are available."
                ),
            },
        )
    return t


def _require_model(region_code: str):
    """Resolve and validate the exact requested regional model — never falls back to default."""
    ml_service = get_ml_service(region_code)
    if not ml_service.model_loaded:
        status = get_region_status(region_code)
        load_error = status.get("load_error")
        raise HTTPException(
            status_code=404 if not load_error else 500,
            detail={
                "error": "model_invalid" if load_error else "model_not_found",
                "region_code": region_code,
                "message": (
                    f"Model for region '{region_code}' failed validation: {load_error}"
                    if load_error
                    else f"No trained model found for region '{region_code}'."
                ),
                "available_regions": get_available_regions(),
                "training_required": not bool(load_error),
            },
        )
    return ml_service


def _raise_for_window_status(window: Dict[str, Any], region_code: str):
    status = window.get("status")
    if status == "ok":
        return
    if status == "forbidden":
        raise HTTPException(
            status_code=403,
            detail={
                "error": "forbidden",
                "region_code": region_code,
                "message": window.get("message", "Access denied to requested historical data."),
            },
        )
    if status == "database_unavailable":
        raise HTTPException(
            status_code=503,
            detail={
                "error": "database_unavailable",
                "region_code": region_code,
                "message": window.get("message", "Database is not configured."),
                "required_samples": MIN_HISTORY_SAMPLES,
            },
        )
    if status == "incomplete_window":
        raise HTTPException(
            status_code=422,
            detail={
                "error": "incomplete_window",
                "region_code": region_code,
                "message": window.get(
                    "message",
                    "Inference window does not contain 672 consecutive 15-minute observations.",
                ),
                "required_samples": MIN_HISTORY_SAMPLES,
                "row_count": window.get("row_count", 0),
                "missing_intervals": window.get("missing_intervals", 0),
                "irregular_intervals": window.get("irregular_intervals", 0),
                "max_gap_minutes": window.get("max_gap_minutes", 0),
                "earliest_timestamp": window.get("earliest_timestamp"),
                "latest_timestamp": window.get("latest_timestamp"),
            },
        )
    if status in ("no_data", "insufficient_data", "invalid_data"):
        raise HTTPException(
            status_code=400,
            detail={
                "error": status,
                "region_code": region_code,
                "message": window.get("message", f"Historical data unavailable ({status})."),
                "required_samples": MIN_HISTORY_SAMPLES,
                "row_count": window.get("row_count", 0),
                "earliest_timestamp": window.get("earliest_timestamp"),
                "latest_timestamp": window.get("latest_timestamp"),
            },
        )
    raise HTTPException(
        status_code=500,
        detail={
            "error": "data_retrieval_failed",
            "region_code": region_code,
            "message": window.get("message", "Failed to retrieve historical observations."),
        },
    )


def _compute_forecast_start(latest_timestamp_iso: Optional[str]) -> Optional[datetime]:
    if not latest_timestamp_iso:
        return None
    dt = datetime.fromisoformat(latest_timestamp_iso.replace("Z", "+00:00"))
    return dt + timedelta(minutes=15)


def _validate_inline_history(records: List[Dict[str, Any]]) -> Dict[str, Any]:
    """
    Validate historical observations sent directly to POST /api/v1/forecast/predict.
    Preserves original rows, sorts chronologically if timestamps are present,
    rejects duplicates, non-finite values, and insufficient history.
    """
    if len(records) < MIN_HISTORY_SAMPLES:
        raise HTTPException(
            status_code=400,
            detail={
                "error": "insufficient_data",
                "message": (
                    f"Need at least {MIN_HISTORY_SAMPLES} historical observations "
                    f"(1 week at 15-min intervals), got {len(records)}."
                ),
                "required_samples": MIN_HISTORY_SAMPLES,
                "row_count": len(records),
            },
        )

    has_all_timestamps = all(
        isinstance(r, dict) and r.get("timestamp") is not None and str(r.get("timestamp")).strip() != ""
        for r in records
    )
    if not has_all_timestamps:
        raise HTTPException(
            status_code=400,
            detail={
                "error": "missing_timestamps",
                "message": (
                    "Every historical observation must include a valid ISO8601 'timestamp' "
                    "so ordering, duplicates, and 15-minute continuity can be verified."
                ),
                "required_samples": MIN_HISTORY_SAMPLES,
            },
        )

    df = pd.DataFrame([
        {"timestamp": r["timestamp"], "output_mw": r.get("output_mw")}
        for r in records
    ])
    sanitizer = DataSanitizer()
    df_clean, quality = sanitizer.sanitize(df, interpolate_gaps=False)
    if not quality.is_valid:
        raise HTTPException(
            status_code=422,
            detail={
                "error": "invalid_historical_data",
                "message": quality.message,
                "errors": quality.errors,
                "data_quality": quality.to_dict(),
            },
        )

    # Keep the last 672 chronologically ordered observations and verify strict 15-min continuity
    tail = df_clean.tail(MIN_HISTORY_SAMPLES).reset_index(drop=True)
    diffs = tail["timestamp"].diff().iloc[1:]
    expected_step = timedelta(minutes=15)
    non_standard = diffs[diffs != expected_step]
    if len(non_standard) > 0:
        missing_intervals = 0
        irregular_intervals = 0
        max_gap_minutes = 0
        for d in non_standard:
            gap_min = d.total_seconds() / 60.0
            if gap_min > 15:
                max_gap_minutes = max(max_gap_minutes, int(round(gap_min)))
                if gap_min % 15 == 0:
                    missing_intervals += max(0, int(round(gap_min / 15)) - 1)
                else:
                    irregular_intervals += 1
                    missing_intervals += max(0, int(gap_min // 15) - 1)
            else:
                irregular_intervals += 1
        raise HTTPException(
            status_code=422,
            detail={
                "error": "incomplete_window",
                "message": (
                    f"Latest {MIN_HISTORY_SAMPLES} observations are not consecutive 15-minute steps "
                    f"({missing_intervals} missing interval(s), {irregular_intervals} irregular step(s), "
                    f"max gap {max_gap_minutes} min). No values were fabricated."
                ),
                "required_samples": MIN_HISTORY_SAMPLES,
                "row_count": len(tail),
                "missing_intervals": missing_intervals,
                "irregular_intervals": irregular_intervals,
                "max_gap_minutes": max_gap_minutes,
                "earliest_timestamp": tail["timestamp"].min().isoformat(),
                "latest_timestamp": tail["timestamp"].max().isoformat(),
            },
        )

    return {
        "load_values": [float(v) for v in tail["output_mw"].to_numpy()],
        "earliest_timestamp": tail["timestamp"].min().isoformat(),
        "latest_timestamp": tail["timestamp"].max().isoformat(),
        "missing_intervals": 0,
        "row_count": len(df_clean),
    }


def _enrich_forecast_metadata(
    forecast: Dict[str, Any],
    *,
    data_source: str,
    persisted: bool,
    history_samples: int,
    latest_data_timestamp: Optional[str],
    earliest_data_timestamp: Optional[str],
    missing_intervals: int,
    target: str = "load",
    plant_type: Optional[str] = None,
) -> Dict[str, Any]:
    meta = forecast.setdefault("metadata", {})
    meta["target"] = target
    meta["data_source"] = data_source
    meta["source"] = "xgboost"
    meta["persisted"] = persisted
    meta["history_samples"] = history_samples
    meta["latest_data_timestamp"] = latest_data_timestamp
    meta["earliest_data_timestamp"] = earliest_data_timestamp
    meta["missing_intervals_in_history"] = missing_intervals
    if plant_type is not None:
        meta["plant_type"] = plant_type
    return forecast


@router.get("")
async def get_forecast(
    target: str = Query("load", description="Forecast target (currently only 'load' is supported)"),
    horizon_hours: int = Query(24, ge=1, le=MAX_HORIZON_HOURS, description="Forecast horizon in hours (1-24)"),
    region_code: str = Query("SOUTH_TN_TNEB", description="Region code for model selection"),
    plant_id: Optional[str] = Query(None, description="Optional plant ID filter"),
    user_id: str = Depends(get_current_user_id),
):
    """
    Generate a genuine XGBoost load forecast from persisted historical observations.

    Returns structured errors (404/400/503) instead of mock predictions when the
    model, database, or sufficient historical observations are unavailable.
    """
    from app.services.real_data_store import get_real_data_store

    validated_target = _require_supported_target(target)
    region = _normalize_region(region_code)
    ml_service = _require_model(region)

    data_store = get_real_data_store()
    window = data_store.get_latest_window(
        region_code=region,
        n_samples=MIN_HISTORY_SAMPLES,
        plant_id=plant_id,
        user_id=user_id,
    )
    _raise_for_window_status(window, region)

    forecast_start = _compute_forecast_start(window.get("latest_timestamp"))
    try:
        forecast = ml_service.predict_from_history(
            window["load_values"], forecast_start=forecast_start
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail={"error": "invalid_input", "region_code": region, "message": str(exc)},
        )
    except RuntimeError as exc:
        raise HTTPException(
            status_code=500,
            detail={"error": "inference_failed", "region_code": region, "message": str(exc)},
        )

    n_intervals = horizon_hours * 4
    if forecast.get("predictions"):
        forecast["predictions"] = forecast["predictions"][:n_intervals]
        forecast["metadata"]["horizon_hours"] = horizon_hours

    return _enrich_forecast_metadata(
        forecast,
        data_source="supabase",
        persisted=True,
        history_samples=len(window["load_values"]),
        latest_data_timestamp=window.get("latest_timestamp"),
        earliest_data_timestamp=window.get("earliest_timestamp"),
        missing_intervals=window.get("missing_intervals", 0),
        target=validated_target,
    )


class PredictRequest(BaseModel):
    plant_type: str = "load"
    capacity: float = 0.0
    horizon_hours: int = Field(24, ge=1, le=MAX_HORIZON_HOURS)
    historical_data: Optional[List[Dict[str, Any]]] = None
    region_code: str = "SOUTH_TN_TNEB"
    plant_id: Optional[str] = None


@router.post("/predict")
async def predict_forecast(
    request: PredictRequest,
    user_id: str = Depends(get_current_user_id),
):
    """
    Generate a genuine XGBoost load forecast from either:
    1. Validated ``historical_data`` sent in the request body (direct, not persisted), or
    2. Persisted observations retrieved from Supabase for ``region_code``.

    NO silent mock fallback — returns structured HTTP errors when prerequisites are missing.
    """
    region = _normalize_region(request.region_code)
    ml_service = _require_model(region)

    if request.historical_data is not None:
        validated = _validate_inline_history(request.historical_data)
        load_values = validated["load_values"]
        earliest_ts = validated["earliest_timestamp"]
        latest_ts = validated["latest_timestamp"]
        missing_intervals = validated["missing_intervals"]
        data_source = "direct_csv"
        persisted = False
    else:
        from app.services.real_data_store import get_real_data_store

        data_store = get_real_data_store()
        window = data_store.get_latest_window(
            region_code=region,
            n_samples=MIN_HISTORY_SAMPLES,
            plant_id=request.plant_id,
            user_id=user_id,
        )
        _raise_for_window_status(window, region)
        load_values = window["load_values"]
        earliest_ts = window.get("earliest_timestamp")
        latest_ts = window.get("latest_timestamp")
        missing_intervals = window.get("missing_intervals", 0)
        data_source = "supabase"
        persisted = True

    forecast_start = _compute_forecast_start(latest_ts)
    try:
        forecast = ml_service.predict_from_history(
            load_values, forecast_start=forecast_start
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail={"error": "invalid_input", "region_code": region, "message": str(exc)},
        )
    except RuntimeError as exc:
        raise HTTPException(
            status_code=500,
            detail={"error": "inference_failed", "region_code": region, "message": str(exc)},
        )

    n_intervals = request.horizon_hours * 4
    if forecast.get("predictions"):
        forecast["predictions"] = forecast["predictions"][:n_intervals]
        forecast["metadata"]["horizon_hours"] = request.horizon_hours

    return _enrich_forecast_metadata(
        forecast,
        data_source=data_source,
        persisted=persisted,
        history_samples=len(load_values),
        latest_data_timestamp=latest_ts,
        earliest_data_timestamp=earliest_ts,
        missing_intervals=missing_intervals,
        target="load",
        plant_type=request.plant_type,
    )


@router.get("/all")
async def get_all_forecasts(
    horizon_hours: int = Query(24, ge=1, le=MAX_HORIZON_HOURS),
    region_code: str = Query("SOUTH_TN_TNEB", description="Region code for model selection"),
    plant_id: Optional[str] = Query(None, description="Optional plant ID filter"),
    user_id: str = Depends(get_current_user_id),
):
    """
    Return the real load forecast for ``region_code`` and explicitly report
    unsupported forecast targets (solar, wind, net_load) instead of duplicating
    the load forecast under other target names.
    """
    load_forecast = await get_forecast(
        target="load",
        horizon_hours=horizon_hours,
        region_code=region_code,
        plant_id=plant_id,
        user_id=user_id,
    )
    return {
        "load": load_forecast,
        "solar": None,
        "wind": None,
        "net_load": None,
        "supported_targets": list(SUPPORTED_TARGETS),
        "unsupported_targets": {
            t: "No dedicated XGBoost model exists for this target."
            for t in UNSUPPORTED_TARGETS
        },
    }


@router.get("/regions")
async def list_regions():
    """List all available regions with discovered models."""
    from app.services.model_registry import get_model_registry

    registry = get_model_registry()
    regions = get_available_regions()

    return {
        "regions": [get_region_status(r) for r in regions],
        "total": len(regions),
        "discovery_errors": registry.get_discovery_errors(),
        "load_errors": registry.get_load_errors(),
    }


@router.get("/regions/{region_code}")
async def get_region_info(region_code: str):
    """Get detailed information about a specific region's model."""
    status = get_region_status(region_code)

    if status.get("status") == "not_found":
        raise HTTPException(
            status_code=404,
            detail={
                "error": "region_not_found",
                "message": f"No model found for region '{region_code}'",
                "training_required": True,
            },
        )

    return status


@router.get("/accuracy")
async def get_forecast_accuracy(
    region_code: str = Query("SOUTH_TN_TNEB", description="Region code"),
):
    """Get stored training-config accuracy metadata for a region's model."""
    status = get_region_status(region_code)

    if status.get("status") == "not_found":
        return {
            "region_code": region_code,
            "error": "No model found for this region",
            "training_required": True,
        }

    metrics = status.get("metrics", {})

    return {
        "region_code": region_code,
        "timezone": status.get("timezone"),
        "trained_at": status.get("trained_at"),
        "period": "24h",
        "mape": metrics.get("test_mape"),
        "mae": metrics.get("test_mae"),
        "coverage_80": metrics.get("coverage_80"),
        "coverage_90": metrics.get("coverage_90"),
        "bias": metrics.get("bias"),
        "source": "training_config_metadata",
        "last_updated": datetime.now().isoformat(),
    }


@router.get("/health")
async def forecast_health(
    region_code: Optional[str] = Query(None, description="Specific region to check"),
):
    """Health check for forecasting service."""
    from app.services.model_registry import get_model_registry
    from app.core.config import settings

    if region_code:
        ml_service = get_ml_service(region_code)
        return ml_service.health_check()

    registry = get_model_registry()
    regions = get_available_regions()
    discovery_errors = registry.get_discovery_errors()
    load_errors = registry.get_load_errors()
    loaded_regions = [
        r for r in regions if registry.get_status(r).get("is_cached")
    ]
    database_configured = settings.use_supabase

    if not regions:
        status = "degraded"
        message = "No valid models discovered"
    elif discovery_errors or load_errors or not database_configured:
        status = "degraded"
        message = "Models discovered, but one or more dependencies or artifacts have issues"
    else:
        status = "healthy"
        message = "Forecasting service operational"

    return {
        "status": status,
        "available_regions": len(regions),
        "regions": regions,
        "loaded_regions": loaded_regions,
        "inference_available": bool(regions) and len(load_errors) < len(regions),
        "database_configured": database_configured,
        "discovery_errors": discovery_errors,
        "load_errors": load_errors,
        "message": message,
    }


@router.get("/data-summary")
async def get_data_summary(
    region_code: str = Query("SOUTH_TN_TNEB", description="Region code"),
    plant_id: Optional[str] = Query(None, description="Optional plant ID filter"),
    user_id: str = Depends(get_current_user_id),
):
    """Get summary of stored historical observations and readiness for inference."""
    from app.services.real_data_store import get_real_data_store

    region = _normalize_region(region_code)
    data_store = get_real_data_store()
    summary = data_store.get_data_summary(region, plant_id=plant_id, user_id=user_id)
    if summary.get("status") == "forbidden":
        raise HTTPException(
            status_code=403,
            detail={
                "error": "forbidden",
                "region_code": region,
                "message": summary.get("message", "Access denied to requested data summary."),
            },
        )

    ml_service = get_ml_service(region)
    return {
        **summary,
        "model_loaded": ml_service.model_loaded,
        "ready_for_forecast": summary.get("status") == "ok" and ml_service.model_loaded,
    }
