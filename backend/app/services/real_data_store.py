"""
Powercast AI - Real Data Store
Stores and retrieves chronologically ordered timeseries data for XGBoost inference.
Uses Supabase for persistence — NO MOCK DATA.
"""

import math
import pandas as pd
import numpy as np
from datetime import datetime, timedelta
from typing import List, Dict, Optional, Any
import logging
from zoneinfo import ZoneInfo

logger = logging.getLogger(__name__)

MIN_HISTORY_SAMPLES = 672  # 1 week at 15-minute intervals
EXPECTED_INTERVAL_MINUTES = 15


class RealDataStore:
    """
    Real data store for timeseries forecasting data.
    Uses Supabase for persistence — NO MOCK DATA.
    """

    _instance = None

    def __new__(cls, supabase_client: Any = None):
        if supabase_client is not None:
            # Explicit client injection creates an isolated instance (used by tests)
            instance = super().__new__(cls)
            instance._client_override = supabase_client
            instance._initialized = True
            return instance

        if cls._instance is None:
            cls._instance = super().__new__(cls)
            cls._instance._client_override = None
            cls._instance._initialized = True
        return cls._instance

    def __init__(self, supabase_client: Any = None):
        if supabase_client is not None:
            self._client_override = supabase_client

    @property
    def supabase(self):
        """Resolve Supabase client dynamically so tests/config updates are respected."""
        if getattr(self, "_client_override", None) is not None:
            return self._client_override
        from app.core.supabase import get_supabase

        return get_supabase()

    def store_csv_data(
        self,
        df: pd.DataFrame,
        region_code: str,
        upload_id: Optional[str] = None,
        plant_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Store validated CSV observations in Supabase ``forecast_data``.

        Validates timestamps, ordering, duplicates, and finite numeric values
        before writing. Never fabricates missing rows.
        """
        client = self.supabase
        if not client:
            raise RuntimeError("Supabase not configured. Cannot store data.")

        if not region_code or not str(region_code).strip():
            raise ValueError("region_code is required")

        work = df.copy()
        work.columns = [str(c).strip().lower() for c in work.columns]

        if "timestamp" not in work.columns or "output_mw" not in work.columns:
            raise ValueError("DataFrame must have 'timestamp' and 'output_mw' columns")

        if len(work) == 0:
            raise ValueError("Cannot store empty DataFrame")

        work["timestamp"] = pd.to_datetime(work["timestamp"], utc=True, errors="coerce")
        if work["timestamp"].isna().any():
            raise ValueError("DataFrame contains unparseable timestamps")

        work = work.sort_values("timestamp").reset_index(drop=True)
        if work["timestamp"].duplicated().any():
            dup_count = int(work["timestamp"].duplicated().sum())
            raise ValueError(f"Cannot store {dup_count} duplicate timestamp(s)")

        output_num = pd.to_numeric(work["output_mw"], errors="coerce")
        if output_num.isna().any() or not np.all(np.isfinite(output_num.to_numpy(dtype=np.float64))):
            raise ValueError("Column 'output_mw' contains missing or non-finite values")
        work["output_mw"] = output_num.astype(np.float64)

        records: List[Dict[str, Any]] = []
        optional_numeric = ("temperature", "humidity", "wind_speed", "cloud_cover", "irradiance")

        for _, row in work.iterrows():
            record: Dict[str, Any] = {
                "region_code": region_code.strip().upper(),
                "timestamp": row["timestamp"].isoformat(),
                "output_mw": float(row["output_mw"]),
                "interpolated": bool(row["interpolated"]) if "interpolated" in work.columns and pd.notna(row.get("interpolated")) else False,
            }

            if plant_id:
                record["plant_id"] = str(plant_id)
            if upload_id:
                record["upload_id"] = str(upload_id)

            for col in optional_numeric:
                if col in work.columns and pd.notna(row.get(col)):
                    val = float(row[col])
                    if not math.isfinite(val):
                        raise ValueError(f"Column '{col}' contains non-finite value")
                    record[col] = val

            records.append(record)

        # Insert in batches of 1000
        batch_size = 1000
        total_inserted = 0

        for i in range(0, len(records), batch_size):
            batch = records[i : i + batch_size]
            client.table("forecast_data").insert(batch).execute()
            total_inserted += len(batch)
            logger.info(f"Inserted batch {i // batch_size + 1}: {len(batch)} records")

        earliest_ts = work["timestamp"].min().isoformat()
        latest_ts = work["timestamp"].max().isoformat()
        logger.info(
            f"Stored {total_inserted} records for region {region_code} ({earliest_ts} -> {latest_ts})"
        )

        return {
            "rows_inserted": total_inserted,
            "region_code": region_code.strip().upper(),
            "earliest_timestamp": earliest_ts,
            "latest_timestamp": latest_ts,
            "status": "success",
        }

    def get_historical_data(
        self,
        region_code: str,
        hours: int = 168,
        end_time: Optional[datetime] = None,
        plant_id: Optional[str] = None,
    ) -> Optional[pd.DataFrame]:
        """
        Fetch historical data for a region within a time window.

        If ``end_time`` is omitted, queries relative to the latest stored
        observation for that region (not wall-clock now), so historical CSV
        uploads remain retrievable.
        """
        client = self.supabase
        if not client:
            logger.error("Supabase not configured. Cannot fetch data.")
            return None

        if end_time is None:
            end_time = self.get_latest_timestamp(region_code, plant_id=plant_id)
            if end_time is None:
                return None
        elif end_time.tzinfo is None:
            end_time = end_time.replace(tzinfo=ZoneInfo("UTC"))

        start_time = end_time - timedelta(hours=hours)

        try:
            query = (
                client.table("forecast_data")
                .select("timestamp, output_mw, temperature, humidity, wind_speed, cloud_cover, irradiance, interpolated")
                .eq("region_code", region_code)
                .gte("timestamp", start_time.isoformat())
                .lte("timestamp", end_time.isoformat())
            )
            if plant_id:
                query = query.eq("plant_id", str(plant_id))

            result = query.order("timestamp", desc=False).execute()
            if not result.data:
                return None

            df = pd.DataFrame(result.data)
            df["timestamp"] = pd.to_datetime(df["timestamp"], utc=True)
            df = df.sort_values("timestamp").reset_index(drop=True)
            return df

        except Exception as e:
            logger.error(f"Error fetching data for {region_code}: {e}")
            return None

    def _resolve_user_scope(
        self,
        client: Any,
        user_id: str,
        plant_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Enforce explicit user ownership checks even when the backend Supabase
        client runs with ``service_role`` privileges (which bypass RLS).

        Returns dict with keys:
        - ``allowed``: bool
        - ``reason``: optional str ("forbidden" | "no_data")
        - ``upload_ids``: set[str]
        - ``plant_ids``: set[str]
        """
        if plant_id:
            check = (
                client.table("plants")
                .select("id, user_id")
                .eq("id", str(plant_id))
                .eq("user_id", user_id)
                .execute()
            )
            if not (check.data or []):
                return {
                    "allowed": False,
                    "reason": "forbidden",
                    "upload_ids": set(),
                    "plant_ids": set(),
                }
            return {
                "allowed": True,
                "reason": None,
                "upload_ids": set(),
                "plant_ids": {str(plant_id)},
            }

        uploads_res = (
            client.table("uploads")
            .select("id")
            .eq("user_id", user_id)
            .execute()
        )
        plants_res = (
            client.table("plants")
            .select("id")
            .eq("user_id", user_id)
            .execute()
        )
        upload_ids = {str(r["id"]) for r in (uploads_res.data or []) if r.get("id") is not None}
        plant_ids = {str(r["id"]) for r in (plants_res.data or []) if r.get("id") is not None}

        if not upload_ids and not plant_ids:
            return {
                "allowed": False,
                "reason": "no_data",
                "upload_ids": set(),
                "plant_ids": set(),
            }

        return {
            "allowed": True,
            "reason": None,
            "upload_ids": upload_ids,
            "plant_ids": plant_ids,
        }

    def get_latest_window(
        self,
        region_code: str,
        n_samples: int = MIN_HISTORY_SAMPLES,
        plant_id: Optional[str] = None,
        user_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Retrieve the latest ``n_samples`` chronologically ordered observations
        for ``region_code`` (and optional ``plant_id``).

        When ``user_id`` is provided, enforces explicit ownership checks against
        ``plants`` and ``uploads`` so service-role clients never leak another
        user's ``forecast_data`` rows.

        Does NOT filter by wall-clock ``now()``, so historical datasets work
        end-to-end. Never fabricates missing observations.
        """
        client = self.supabase
        if not client:
            return {
                "status": "database_unavailable",
                "region_code": region_code,
                "plant_id": plant_id,
                "message": "Supabase database is not configured. Cannot retrieve historical observations.",
                "required_samples": n_samples,
                "row_count": 0,
                "load_values": None,
            }

        try:
            scope: Optional[Dict[str, Any]] = None
            if user_id is not None:
                scope = self._resolve_user_scope(client, user_id, plant_id=plant_id)
                if not scope["allowed"]:
                    if scope["reason"] == "forbidden":
                        return {
                            "status": "forbidden",
                            "region_code": region_code,
                            "plant_id": plant_id,
                            "message": "You do not have access to historical data for this plant.",
                            "required_samples": n_samples,
                            "row_count": 0,
                            "load_values": None,
                        }
                    return {
                        "status": "no_data",
                        "region_code": region_code,
                        "plant_id": plant_id,
                        "message": f"No historical observations owned by the current user for region '{region_code}'.",
                        "required_samples": n_samples,
                        "row_count": 0,
                        "load_values": None,
                    }

            query = (
                client.table("forecast_data")
                .select("timestamp, output_mw, region_code, plant_id, upload_id")
                .eq("region_code", region_code)
            )
            if plant_id:
                query = query.eq("plant_id", str(plant_id))

            # Fetch most recent rows (expand slightly only when filtering by user scope in-memory)
            if scope is not None and not plant_id:
                result = query.order("timestamp", desc=True).limit(max(n_samples * 5, n_samples)).execute()
                owned_uploads = scope["upload_ids"]
                owned_plants = scope["plant_ids"]
                rows = [
                    r for r in (result.data or [])
                    if (r.get("upload_id") is not None and str(r["upload_id"]) in owned_uploads)
                    or (r.get("plant_id") is not None and str(r["plant_id"]) in owned_plants)
                ][:n_samples]
            else:
                result = query.order("timestamp", desc=True).limit(n_samples).execute()
                rows = result.data or []

            if not rows:
                return {
                    "status": "no_data",
                    "region_code": region_code,
                    "plant_id": plant_id,
                    "message": f"No historical observations found for region '{region_code}'.",
                    "required_samples": n_samples,
                    "row_count": 0,
                    "load_values": None,
                }

            df = pd.DataFrame(rows)
            df["timestamp"] = pd.to_datetime(df["timestamp"], utc=True, errors="coerce")
            if df["timestamp"].isna().any():
                return {
                    "status": "invalid_data",
                    "region_code": region_code,
                    "plant_id": plant_id,
                    "message": "Stored historical data contains unparseable timestamps.",
                    "required_samples": n_samples,
                    "row_count": len(df),
                    "load_values": None,
                }

            df = df.sort_values("timestamp").reset_index(drop=True)
            dup_count = int(df["timestamp"].duplicated().sum())
            if dup_count > 0:
                return {
                    "status": "invalid_data",
                    "region_code": region_code,
                    "plant_id": plant_id,
                    "message": (
                        f"Retrieved history contains {dup_count} duplicate timestamp(s) "
                        f"for region '{region_code}'. Deduplicate stored observations before forecasting."
                    ),
                    "required_samples": n_samples,
                    "row_count": len(df),
                    "duplicate_timestamps": dup_count,
                    "load_values": None,
                }

            output_num = pd.to_numeric(df["output_mw"], errors="coerce")
            if output_num.isna().any() or not np.all(np.isfinite(output_num.to_numpy(dtype=np.float64))):
                return {
                    "status": "invalid_data",
                    "region_code": region_code,
                    "plant_id": plant_id,
                    "message": "Retrieved historical observations contain missing or non-finite output_mw values.",
                    "required_samples": n_samples,
                    "row_count": len(df),
                    "load_values": None,
                }

            earliest_ts = df["timestamp"].min().isoformat()
            latest_ts = df["timestamp"].max().isoformat()

            if len(df) < n_samples:
                return {
                    "status": "insufficient_data",
                    "region_code": region_code,
                    "plant_id": plant_id,
                    "message": (
                        f"Insufficient historical observations for region '{region_code}': "
                        f"found {len(df)}, need at least {n_samples} (1 week at 15-min intervals)."
                    ),
                    "required_samples": n_samples,
                    "row_count": len(df),
                    "earliest_timestamp": earliest_ts,
                    "latest_timestamp": latest_ts,
                    "load_values": None,
                }

            # Verify all 672 observations are strictly consecutive 15-minute steps
            diffs = df["timestamp"].diff().iloc[1:]
            expected = timedelta(minutes=EXPECTED_INTERVAL_MINUTES)
            non_standard = diffs[diffs != expected]
            missing_intervals = 0
            irregular_intervals = 0
            max_gap_minutes = 0
            for d in non_standard:
                gap_min = d.total_seconds() / 60.0
                if gap_min > EXPECTED_INTERVAL_MINUTES:
                    max_gap_minutes = max(max_gap_minutes, int(round(gap_min)))
                    if gap_min % EXPECTED_INTERVAL_MINUTES == 0:
                        missing_intervals += max(0, int(round(gap_min / EXPECTED_INTERVAL_MINUTES)) - 1)
                    else:
                        irregular_intervals += 1
                        missing_intervals += max(0, int(gap_min // EXPECTED_INTERVAL_MINUTES) - 1)
                else:
                    irregular_intervals += 1

            if len(non_standard) > 0:
                return {
                    "status": "incomplete_window",
                    "region_code": region_code,
                    "plant_id": plant_id,
                    "message": (
                        f"Latest {n_samples} observations for region '{region_code}' are not consecutive "
                        f"{EXPECTED_INTERVAL_MINUTES}-minute steps "
                        f"({missing_intervals} missing interval(s), {irregular_intervals} irregular step(s), "
                        f"max gap {max_gap_minutes} min). No values were fabricated."
                    ),
                    "required_samples": n_samples,
                    "row_count": len(df),
                    "earliest_timestamp": earliest_ts,
                    "latest_timestamp": latest_ts,
                    "missing_intervals": missing_intervals,
                    "irregular_intervals": irregular_intervals,
                    "max_gap_minutes": max_gap_minutes,
                    "duplicate_timestamps": 0,
                    "load_values": None,
                }

            return {
                "status": "ok",
                "region_code": region_code,
                "plant_id": plant_id,
                "required_samples": n_samples,
                "row_count": len(df),
                "earliest_timestamp": earliest_ts,
                "latest_timestamp": latest_ts,
                "missing_intervals": 0,
                "irregular_intervals": 0,
                "duplicate_timestamps": 0,
                "timestamps": [ts.isoformat() for ts in df["timestamp"]],
                "load_values": [float(v) for v in output_num.to_numpy(dtype=np.float64)],
            }

        except Exception as e:
            logger.error(f"Error retrieving historical window for {region_code}: {e}")
            return {
                "status": "error",
                "region_code": region_code,
                "plant_id": plant_id,
                "message": "Failed to retrieve historical observations from database.",
                "required_samples": n_samples,
                "row_count": 0,
                "load_values": None,
            }

    def get_load_history(
        self,
        region_code: str,
        n_samples: int = MIN_HISTORY_SAMPLES,
        plant_id: Optional[str] = None,
    ) -> Optional[List[float]]:
        """
        Get the latest ``n_samples`` load values in ascending chronological order.
        Returns None when database is unconfigured, data is insufficient, or invalid.
        """
        window = self.get_latest_window(
            region_code=region_code, n_samples=n_samples, plant_id=plant_id
        )
        if window["status"] != "ok":
            return None
        return window["load_values"]

    def get_latest_timestamp(
        self, region_code: str, plant_id: Optional[str] = None
    ) -> Optional[datetime]:
        """Get the most recent stored timestamp for a region (and optional plant)."""
        client = self.supabase
        if not client:
            return None

        try:
            query = (
                client.table("forecast_data")
                .select("timestamp")
                .eq("region_code", region_code)
            )
            if plant_id:
                query = query.eq("plant_id", str(plant_id))

            result = query.order("timestamp", desc=True).limit(1).execute()
            if result.data:
                ts = pd.to_datetime(result.data[0]["timestamp"], utc=True)
                return ts.to_pydatetime()
            return None

        except Exception as e:
            logger.error(f"Error getting latest timestamp: {e}")
            return None

    def get_data_summary(
        self,
        region_code: str,
        plant_id: Optional[str] = None,
        user_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Get summary statistics for stored data scoped to ``user_id`` when provided."""
        client = self.supabase
        if not client:
            return {
                "region_code": region_code,
                "status": "database_unavailable",
                "error": "Supabase not configured",
                "required_samples": MIN_HISTORY_SAMPLES,
                "ready_for_inference": False,
            }

        try:
            scope: Optional[Dict[str, Any]] = None
            if user_id is not None:
                scope = self._resolve_user_scope(client, user_id, plant_id=plant_id)
                if not scope["allowed"]:
                    if scope["reason"] == "forbidden":
                        return {
                            "region_code": region_code,
                            "status": "forbidden",
                            "message": "You do not have access to historical data for this plant.",
                            "row_count": 0,
                            "required_samples": MIN_HISTORY_SAMPLES,
                            "ready_for_inference": False,
                        }
                    return {
                        "region_code": region_code,
                        "status": "no_data",
                        "message": "No data owned by the current user for this region",
                        "row_count": 0,
                        "required_samples": MIN_HISTORY_SAMPLES,
                        "ready_for_inference": False,
                    }

            query = (
                client.table("forecast_data")
                .select("timestamp, output_mw, plant_id, upload_id")
                .eq("region_code", region_code)
            )
            if plant_id:
                query = query.eq("plant_id", str(plant_id))

            result = query.order("timestamp", desc=False).execute()
            rows = result.data or []
            if scope is not None and not plant_id:
                owned_uploads = scope["upload_ids"]
                owned_plants = scope["plant_ids"]
                rows = [
                    r for r in rows
                    if (r.get("upload_id") is not None and str(r["upload_id"]) in owned_uploads)
                    or (r.get("plant_id") is not None and str(r["plant_id"]) in owned_plants)
                ]

            if not rows:
                return {
                    "region_code": region_code,
                    "status": "no_data",
                    "message": "No data found for this region",
                    "row_count": 0,
                    "required_samples": MIN_HISTORY_SAMPLES,
                    "ready_for_inference": False,
                }

            df = pd.DataFrame(rows)
            df["timestamp"] = pd.to_datetime(df["timestamp"], utc=True)
            row_count = len(df)

            return {
                "region_code": region_code,
                "status": "ok" if row_count >= MIN_HISTORY_SAMPLES else "insufficient_data",
                "row_count": row_count,
                "required_samples": MIN_HISTORY_SAMPLES,
                "ready_for_inference": row_count >= MIN_HISTORY_SAMPLES,
                "date_range": {
                    "start": df["timestamp"].min().isoformat(),
                    "end": df["timestamp"].max().isoformat(),
                },
                "load_stats": {
                    "mean_mw": float(df["output_mw"].mean()),
                    "min_mw": float(df["output_mw"].min()),
                    "max_mw": float(df["output_mw"].max()),
                    "std_mw": float(df["output_mw"].std()) if row_count > 1 else 0.0,
                },
            }

        except Exception as e:
            logger.error(f"Error getting data summary: {e}")
            return {
                "region_code": region_code,
                "status": "error",
                "error": "Failed to retrieve data summary from database",
                "required_samples": MIN_HISTORY_SAMPLES,
                "ready_for_inference": False,
            }

    def delete_region_data(self, region_code: str) -> int:
        """Delete all data for a region. Returns count of deleted rows."""
        client = self.supabase
        if not client:
            raise RuntimeError("Supabase not configured")

        try:
            result = (
                client.table("forecast_data")
                .delete()
                .eq("region_code", region_code)
                .execute()
            )
            count = len(result.data) if result.data else 0
            logger.info(f"Deleted {count} records for region {region_code}")
            return count

        except Exception as e:
            logger.error(f"Error deleting data: {e}")
            raise


# Singleton instance
_data_store: Optional[RealDataStore] = None


def get_real_data_store() -> RealDataStore:
    """Get or create the real data store singleton."""
    global _data_store
    if _data_store is None:
        _data_store = RealDataStore()
    return _data_store
