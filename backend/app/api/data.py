"""
Powercast AI - Data Upload API
Handle CSV validation, ingestion, and Supabase persistence with strict quality checks.
"""

from fastapi import APIRouter, HTTPException, Depends, UploadFile, File, Form, Query
from pydantic import BaseModel
from typing import Optional, List, Dict, Any
from enum import Enum
from datetime import datetime, timezone
import logging
import io
import math
import os
import re
import uuid

from app.core.auth import get_current_user_id
from app.core.config import settings
from app.core.supabase import get_supabase, MockDatabase
from app.services.data_sanitizer import DataSanitizer

logger = logging.getLogger(__name__)
router = APIRouter()

# Limits & constants
MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB safety guard
MIN_HISTORY_SAMPLES = 672  # 1 week at 15-minute intervals
REGION_CODE_PATTERN = re.compile(r"^[A-Z0-9_]{2,64}$")


# =========================================
# Enums & Models
# =========================================


class UploadStatus(str, Enum):
    processing = "processing"
    completed = "completed"
    failed = "failed"


class UploadResponse(BaseModel):
    """Response model for an upload"""

    id: str
    user_id: str
    plant_id: Optional[str] = None
    region_code: Optional[str] = None
    filename: str
    file_size: int
    rows_count: int
    status: UploadStatus
    error_message: Optional[str] = None
    metadata: Dict[str, Any] = {}
    uploaded_at: str
    processed_at: Optional[str] = None


class UploadListResponse(BaseModel):
    """Response model for upload list"""

    uploads: List[UploadResponse]
    total: int
    database_configured: bool = True


class DataValidationResult(BaseModel):
    """Result of CSV validation"""

    valid: bool
    rows_count: int
    columns: List[str]
    errors: List[str] = []
    warnings: List[str] = []
    sample_data: List[Dict[str, Any]] = []
    meets_min_history: bool = False
    required_samples: int = MIN_HISTORY_SAMPLES
    detected_region_code: Optional[str] = None
    data_quality: Dict[str, Any] = {}


# Required columns for different data types
REQUIRED_COLUMNS = {
    "forecast": ["timestamp", "output_mw"],
    "weather": ["timestamp", "temperature"],
    "plant": ["name", "type", "capacity_mw"],
}


# =========================================
# Helper Functions
# =========================================


def sanitize_filename(filename: Optional[str]) -> str:
    """Strip directory traversal/control characters from uploaded filenames."""
    base = os.path.basename((filename or "upload.csv").strip())
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", base)
    return cleaned[:200] or "upload.csv"


def normalize_region_code(raw: str) -> str:
    """Validate and normalize a grid region identifier."""
    code = (raw or "").strip().upper()
    if not REGION_CODE_PATTERN.match(code):
        raise ValueError(
            f"Invalid region_code '{raw}'. Use 2-64 characters matching A-Z, 0-9, or underscore."
        )
    return code


def validate_optional_plant_id(raw: Optional[str]) -> Optional[str]:
    """Validate optional plant_id is a valid UUID (matching uploads.plant_id schema)."""
    if raw is None or not str(raw).strip():
        return None
    val = str(raw).strip()
    try:
        return str(uuid.UUID(val))
    except ValueError as exc:
        raise ValueError(
            f"Invalid plant_id '{raw}'. Must be a valid UUID when provided."
        ) from exc


def detect_data_type(columns: List[str]) -> str:
    """Detect the type of data based on normalized column names."""
    cols_lower = [c.lower() for c in columns]
    if "output_mw" in cols_lower:
        return "forecast"
    elif "temperature" in cols_lower and "output_mw" not in cols_lower:
        return "weather"
    elif "capacity_mw" in cols_lower:
        return "plant"
    return "unknown"


def _is_csv_filename(filename: Optional[str]) -> bool:
    return bool(filename and filename.lower().endswith(".csv"))


def _resolve_csv_region(df, requested_region: Optional[str]) -> tuple[str, Optional[str]]:
    """
    Determine region_code consistently from CSV column and form parameter.
    Rejects mixed multi-region CSVs or explicit mismatches.
    """
    detected_region: Optional[str] = None
    if "region_code" in df.columns:
        non_empty = [
            str(v).strip().upper()
            for v in df["region_code"].dropna().tolist()
            if str(v).strip() != ""
        ]
        unique_regions = sorted(set(non_empty))
        if len(unique_regions) > 1:
            raise ValueError(
                f"CSV contains multiple region codes ({', '.join(unique_regions)}). Upload one region per file."
            )
        if len(unique_regions) == 1:
            detected_region = normalize_region_code(unique_regions[0])

    if requested_region and str(requested_region).strip():
        req_norm = normalize_region_code(requested_region)
        if detected_region and detected_region != req_norm:
            raise ValueError(
                f"Region mismatch: CSV contains '{detected_region}', but request specified '{req_norm}'."
            )
        return req_norm, detected_region

    if detected_region:
        return detected_region, detected_region

    raise ValueError("region_code is required (provide in form field or CSV 'region_code' column).")


def validate_csv_content(content: str) -> DataValidationResult:
    """Validate CSV content using pandas + DataSanitizer (single source of truth)."""
    import pandas as pd

    if not content or not content.strip():
        return DataValidationResult(
            valid=False,
            rows_count=0,
            columns=[],
            errors=["CSV file is empty"],
        )

    try:
        df = pd.read_csv(io.StringIO(content))
    except Exception as e:
        return DataValidationResult(
            valid=False,
            rows_count=0,
            columns=[],
            errors=[f"Failed to parse CSV: {str(e)}"],
        )

    columns = [str(c).strip().lower() for c in df.columns]
    df.columns = columns

    if not columns:
        return DataValidationResult(
            valid=False,
            rows_count=0,
            columns=[],
            errors=["No columns found in CSV file"],
        )

    data_type = detect_data_type(columns)
    errors: List[str] = []
    warnings: List[str] = []
    sample_data: List[Dict[str, Any]] = []

    if len(df) > 0:
        for row in df.head(5).to_dict(orient="records"):
            cleaned_row = {
                k: (None if (isinstance(v, float) and not math.isfinite(v)) else v)
                for k, v in row.items()
            }
            sample_data.append(cleaned_row)

    if data_type == "unknown":
        errors.append(
            "Could not determine data type from columns. Expected: timestamp, output_mw for forecast data"
        )
        return DataValidationResult(
            valid=False,
            rows_count=len(df),
            columns=columns,
            errors=errors,
            sample_data=sample_data,
        )

    for col in REQUIRED_COLUMNS.get(data_type, []):
        if col not in columns:
            errors.append(f"Missing required column: {col}")

    detected_region: Optional[str] = None
    if "region_code" in df.columns and len(df) > 0:
        try:
            unique_regions = sorted({
                str(v).strip().upper()
                for v in df["region_code"].dropna().tolist()
                if str(v).strip() != ""
            })
            if len(unique_regions) > 1:
                errors.append(
                    f"CSV contains multiple region codes: {', '.join(unique_regions)}"
                )
            elif len(unique_regions) == 1:
                detected_region = normalize_region_code(unique_regions[0])
        except ValueError as exc:
            errors.append(str(exc))

    data_quality: Dict[str, Any] = {}
    meets_min_history = False

    if data_type == "forecast" and not errors:
        quality = DataSanitizer().validate(df)
        data_quality = quality.to_dict()
        errors.extend(quality.errors)
        warnings.extend(quality.warnings)
        meets_min_history = quality.is_valid and quality.total_records >= MIN_HISTORY_SAMPLES
        if quality.is_valid and not meets_min_history:
            warnings.append(
                f"File contains {quality.total_records} row(s); XGBoost inference requires at least "
                f"{MIN_HISTORY_SAMPLES} chronologically ordered 15-minute observations (1 week)."
            )
    elif len(df) == 0:
        errors.append("No data rows found in CSV file")

    return DataValidationResult(
        valid=len(errors) == 0,
        rows_count=len(df),
        columns=columns,
        errors=errors,
        warnings=warnings,
        sample_data=sample_data,
        meets_min_history=meets_min_history,
        required_samples=MIN_HISTORY_SAMPLES,
        detected_region_code=detected_region,
        data_quality=data_quality,
    )


# =========================================
# Routes
# =========================================


class RealTimeDataPoint(BaseModel):
    device_id: str
    timestamp: str
    output_mw: float
    temperature: Optional[float] = None
    humidity: Optional[float] = None
    region_code: str = "SOUTH_TN_TNEB"


@router.post("/realtime")
async def ingest_realtime_data(
    data: RealTimeDataPoint,
    user_id: str = Depends(get_current_user_id),
):
    """Ingest a single real-time observation (requires Supabase)."""
    import pandas as pd
    from app.services.real_data_store import get_real_data_store

    if not math.isfinite(data.output_mw):
        raise HTTPException(status_code=400, detail="output_mw must be a finite number.")

    try:
        region_code = normalize_region_code(data.region_code)
        datetime.fromisoformat(data.timestamp.replace("Z", "+00:00"))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    supabase = get_supabase()
    if not supabase:
        raise HTTPException(
            status_code=503,
            detail={
                "error": "database_unavailable",
                "message": "Supabase database is not configured. Real-time data was not persisted.",
            },
        )

    try:
        # If device_id references an existing plant UUID, enforce ownership
        try:
            maybe_plant_uuid = str(uuid.UUID(str(data.device_id).strip()))
            plant_check = (
                supabase.table("plants")
                .select("id")
                .eq("id", maybe_plant_uuid)
                .eq("user_id", user_id)
                .execute()
            )
            if not plant_check.data:
                raise HTTPException(status_code=403, detail="Access denied for specified plant/device.")
        except ValueError:
            pass

        data_store = get_real_data_store()
        df = pd.DataFrame([{
            "timestamp": data.timestamp,
            "output_mw": data.output_mw,
            "temperature": data.temperature,
            "humidity": data.humidity,
        }])
        # upload_id is nullable UUID FK in schema; do not pass a non-UUID string
        store_result = data_store.store_csv_data(
            df=df,
            region_code=region_code,
            upload_id=None,
            plant_id=data.device_id,
        )
        return {
            "status": "success",
            "message": "Real-time data ingested successfully",
            "device_id": data.device_id,
            "region_code": region_code,
            "timestamp": data.timestamp,
            "stored_rows": store_result.get("rows_inserted", 1),
        }
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as e:
        logger.error(f"Realtime ingest error: {e}")
        raise HTTPException(status_code=500, detail="Failed to store real-time observation")


@router.get("", response_model=UploadListResponse)
async def list_uploads(
    user_id: str = Depends(get_current_user_id),
    status: Optional[UploadStatus] = None,
    plant_id: Optional[str] = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    """List uploads for the current user."""
    supabase = get_supabase()

    if supabase:
        # Verify plant ownership before listing uploads scoped to a plant
        if plant_id:
            plant_check = (
                supabase.table("plants")
                .select("id")
                .eq("id", plant_id)
                .eq("user_id", user_id)
                .execute()
            )
            if not plant_check.data:
                raise HTTPException(status_code=403, detail="Access denied for specified plant.")

        try:
            query = supabase.table("uploads").select("*").eq("user_id", user_id)

            if status:
                query = query.eq("status", status.value)
            if plant_id:
                query = query.eq("plant_id", plant_id)

            query = query.order("uploaded_at", desc=True).range(
                offset, offset + limit - 1
            )

            result = query.execute()
            uploads = [UploadResponse(**u) for u in result.data]

            count_result = (
                supabase.table("uploads")
                .select("*", count="exact")
                .eq("user_id", user_id)
                .execute()
            )
            total = count_result.count or len(uploads)

            return UploadListResponse(
                uploads=uploads, total=total, database_configured=True
            )

        except Exception as e:
            logger.error(f"Supabase error: {e}")
            raise HTTPException(status_code=500, detail="Database error")

    else:
        uploads = [
            u for u in MockDatabase._uploads.values() if u.get("user_id") == user_id
        ]
        if status:
            uploads = [u for u in uploads if u["status"] == status.value]
        if plant_id:
            uploads = [u for u in uploads if u.get("plant_id") == plant_id]
        total = len(uploads)
        uploads = uploads[offset : offset + limit]

        return UploadListResponse(
            uploads=[UploadResponse(**u) for u in uploads],
            total=total,
            database_configured=False,
        )


@router.post("/validate")
async def validate_upload(
    file: UploadFile = File(...),
    user_id: str = Depends(get_current_user_id),
):
    """Validate a CSV file before uploading (does not require database persistence)."""
    if not _is_csv_filename(file.filename):
        raise HTTPException(status_code=400, detail="Only CSV files are supported")

    try:
        content = await file.read()
        if len(content) > MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=413,
                detail=f"File exceeds maximum allowed size ({MAX_UPLOAD_BYTES // (1024 * 1024)} MB).",
            )
        content_str = content.decode("utf-8-sig")
        result = validate_csv_content(content_str)

        return {
            "filename": sanitize_filename(file.filename),
            "file_size": len(content),
            "validation": result.model_dump(),
        }

    except HTTPException:
        raise
    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="File must be UTF-8 encoded")
    except Exception as e:
        logger.error(f"CSV validation error: {e}")
        raise HTTPException(status_code=400, detail="Failed to process CSV file")


@router.post("", response_model=UploadResponse, status_code=201)
async def upload_data(
    file: UploadFile = File(...),
    plant_id: Optional[str] = Form(None),
    region_code: Optional[str] = Form(None),
    user_id: str = Depends(get_current_user_id),
):
    """
    Validate and persist a CSV file to Supabase ``uploads`` and ``forecast_data``.

    Preserves original observations without fabricating missing intervals.
    Returns HTTP 503 if Supabase is not configured.
    """
    import pandas as pd
    from app.services.real_data_store import get_real_data_store

    if not _is_csv_filename(file.filename):
        raise HTTPException(status_code=400, detail="Only CSV files are supported")

    try:
        validated_plant_id = validate_optional_plant_id(plant_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    try:
        content = await file.read()
        if len(content) > MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=413,
                detail=f"File exceeds maximum allowed size ({MAX_UPLOAD_BYTES // (1024 * 1024)} MB).",
            )
        content_str = content.decode("utf-8-sig")

        validation = validate_csv_content(content_str)
        if not validation.valid:
            status_code = 422 if validation.data_quality.get("status") in (
                "major_gaps_detected",
                "invalid",
            ) else 400
            raise HTTPException(
                status_code=status_code,
                detail={
                    "error": "validation_failed",
                    "message": "CSV validation failed",
                    "errors": validation.errors,
                    "warnings": validation.warnings,
                    "data_quality": validation.data_quality,
                },
            )

        df = pd.read_csv(io.StringIO(content_str))
        df.columns = [str(c).strip().lower() for c in df.columns]

        try:
            resolved_region, _ = _resolve_csv_region(df, region_code)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

        supabase = get_supabase()
        if not supabase:
            raise HTTPException(
                status_code=503,
                detail={
                    "error": "database_unavailable",
                    "message": "Supabase database is not configured. Data was validated but NOT persisted.",
                    "region_code": resolved_region,
                    "rows_validated": validation.rows_count,
                    "meets_min_history": validation.meets_min_history,
                    "required_samples": MIN_HISTORY_SAMPLES,
                    "data_quality": validation.data_quality,
                },
            )

        # Verify ownership of target plant before persisting upload or forecast_data rows
        if validated_plant_id:
            plant_check = (
                supabase.table("plants")
                .select("id")
                .eq("id", validated_plant_id)
                .eq("user_id", user_id)
                .execute()
            )
            if not plant_check.data:
                raise HTTPException(
                    status_code=403,
                    detail={
                        "error": "forbidden",
                        "message": "You do not have permission to upload data for this plant.",
                    },
                )

        # Normalize & order without fabricating missing rows
        sanitizer = DataSanitizer()
        df_clean, sanitized_result = sanitizer.sanitize(df, interpolate_gaps=False)
        if not sanitized_result.is_valid:
            raise HTTPException(
                status_code=422,
                detail={
                    "error": "data_quality_rejected",
                    "message": sanitized_result.message,
                    "status": sanitized_result.status,
                    "errors": sanitized_result.errors,
                    "gaps": sanitized_result.gaps,
                    "max_gap_minutes": sanitized_result.max_gap_minutes,
                    "duplicate_timestamps": sanitized_result.duplicate_timestamps,
                },
            )

        upload_data_record = {
            "user_id": user_id,
            "plant_id": validated_plant_id,
            "region_code": resolved_region,
            "filename": sanitize_filename(file.filename),
            "file_size": len(content),
            "rows_count": len(df_clean),
            "status": "processing",
            "metadata": {
                "columns": validation.columns,
                "data_type": detect_data_type(validation.columns),
                "region_code": resolved_region,
                "gaps_filled": False,
                "interpolated_rows": 0,
                "missing_intervals": sanitized_result.missing_intervals,
                "max_gap_minutes": sanitized_result.max_gap_minutes,
                "earliest_timestamp": sanitized_result.earliest_timestamp,
                "latest_timestamp": sanitized_result.latest_timestamp,
                "meets_min_history": len(df_clean) >= MIN_HISTORY_SAMPLES,
                "required_samples": MIN_HISTORY_SAMPLES,
                "data_quality_status": sanitized_result.status,
            },
        }

        upload_id: Optional[str] = None
        try:
            result = supabase.table("uploads").insert(upload_data_record).execute()
            if not result.data:
                raise HTTPException(
                    status_code=500, detail="Failed to create upload record"
                )

            upload_record = result.data[0]
            upload_id = upload_record["id"]

            data_store = get_real_data_store()
            store_result = data_store.store_csv_data(
                df=df_clean,
                region_code=resolved_region,
                upload_id=upload_id,
                plant_id=validated_plant_id,
            )

            processed_at = datetime.now(timezone.utc).isoformat()
            updated_metadata = {
                **upload_data_record["metadata"],
                "rows_stored": store_result["rows_inserted"],
                "earliest_timestamp": store_result["earliest_timestamp"],
                "latest_timestamp": store_result["latest_timestamp"],
            }
            supabase.table("uploads").update(
                {
                    "status": "completed",
                    "processed_at": processed_at,
                    "metadata": updated_metadata,
                }
            ).eq("id", upload_id).eq("user_id", user_id).execute()

            upload_record["status"] = "completed"
            upload_record["processed_at"] = processed_at
            upload_record["metadata"] = updated_metadata
            return UploadResponse(**upload_record)

        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Database error during upload: {e}")
            if upload_id:
                try:
                    supabase.table("uploads").update(
                        {"status": "failed", "error_message": "Failed to store forecast_data rows"}
                    ).eq("id", upload_id).eq("user_id", user_id).execute()
                except Exception:
                    pass
            raise HTTPException(
                status_code=500,
                detail={"error": "persistence_failed", "message": "Database error while storing uploaded data."},
            )

    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="File must be UTF-8 encoded")
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Upload error: {e}")
        raise HTTPException(status_code=500, detail="Failed to process upload")


@router.get("/{upload_id}", response_model=UploadResponse)
async def get_upload(upload_id: str, user_id: str = Depends(get_current_user_id)):
    """Get details of a specific upload"""
    supabase = get_supabase()

    if supabase:
        try:
            result = (
                supabase.table("uploads")
                .select("*")
                .eq("id", upload_id)
                .eq("user_id", user_id)
                .single()
                .execute()
            )
            if not result.data:
                raise HTTPException(status_code=404, detail="Upload not found")
            return UploadResponse(**result.data)

        except HTTPException:
            raise
        except Exception as e:
            if "404" in str(e):
                raise HTTPException(status_code=404, detail="Upload not found")
            logger.error(f"Supabase error: {e}")
            raise HTTPException(status_code=500, detail="Database error")

    else:
        upload = MockDatabase._uploads.get(upload_id)
        if not upload:
            raise HTTPException(status_code=404, detail="Upload not found")
        if upload.get("user_id") != user_id:
            raise HTTPException(status_code=403, detail="Access denied")
        return UploadResponse(**upload)


@router.delete("/{upload_id}", status_code=204)
async def delete_upload(upload_id: str, user_id: str = Depends(get_current_user_id)):
    """Delete an upload record (associated forecast_data rows cascade in Postgres)."""
    supabase = get_supabase()

    if supabase:
        try:
            check = (
                supabase.table("uploads")
                .select("id")
                .eq("id", upload_id)
                .eq("user_id", user_id)
                .execute()
            )
            if not check.data:
                raise HTTPException(status_code=404, detail="Upload not found")

            supabase.table("uploads").delete().eq("id", upload_id).eq("user_id", user_id).execute()
            return None

        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"Supabase error: {e}")
            raise HTTPException(status_code=500, detail="Database error")

    else:
        upload = MockDatabase._uploads.get(upload_id)
        if not upload:
            raise HTTPException(status_code=404, detail="Upload not found")
        if upload.get("user_id") != user_id:
            raise HTTPException(status_code=403, detail="Access denied")
        del MockDatabase._uploads[upload_id]
        return None
