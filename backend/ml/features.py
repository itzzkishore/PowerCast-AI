"""
Exact 21-feature schema and leakage-free scaling helpers for Powercast AI.

Feature ordering matches `backend/app/services/ml_inference.py` verbatim so
artifacts produced by `backend/ml/train.py` stay 100% compatible with the
Stage 1/2 inference service.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple
import hashlib
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

EXPECTED_LOOKBACK_STEPS = 672  # 168 hours at 15-minute intervals
EXPECTED_HORIZON_STEPS = 96    # 24 hours at 15-minute intervals
EXPECTED_INTERVAL_MINUTES = 15

# Exact 21-feature order consumed by MLInferenceService._create_features_from_history
FEATURE_NAMES: Tuple[str, ...] = (
    "lag_1h",
    "lag_6h",
    "lag_24h",
    "lag_168h",
    "rolling_24h_mean",
    "rolling_24h_std",
    "rolling_168h_mean",
    "rolling_168h_std",
    "hour_sin",
    "hour_cos",
    "weekday_sin",
    "weekday_cos",
    "month_sin",
    "month_cos",
    "is_weekend",
    "is_peak_hour",
    "temperature",
    "humidity",
    "cloud_cover",
    "wind_speed",
    "temp_x_humidity",
)
EXPECTED_N_FEATURES = len(FEATURE_NAMES)  # 21

# Historical placeholder values embedded in existing .joblib.bak artifacts
DEFAULT_WEATHER_PLACEHOLDERS: Dict[str, float] = {
    "temperature": 15.0,
    "humidity": 50.0,
    "cloud_cover": 30.0,
    "wind_speed": 5.0,
    "temp_x_humidity": 7.5,  # 15.0 * 50.0 / 100.0
}

REGION_TIMEZONES: Dict[str, str] = {
    "SWISS_GRID": "Europe/Zurich",
    "SOUTH_TN_TNEB": "Asia/Kolkata",
    "NORTH_UP_UPPCL": "Asia/Kolkata",
    "WEST_MH_MSEDCL": "Asia/Kolkata",
    "EAST_WB_WBSEDCL": "Asia/Kolkata",
    "SOUTH_KA_KPTCL": "Asia/Kolkata",
    "SOUTH_AP_APSPDCL": "Asia/Kolkata",
    "NORTH_RJ_RVUNL": "Asia/Kolkata",
    "WEST_GJ_GUVNL": "Asia/Kolkata",
    "SOUTH_KL_KSEB": "Asia/Kolkata",
    "NORTH_DL_DERC": "Asia/Kolkata",
    "DEFAULT": "UTC",
}

REGION_PEAK_HOURS: Dict[str, List[int]] = {
    "SWISS_GRID": [7, 8, 9, 10, 11, 12, 17, 18, 19, 20, 21],
    "DEFAULT": [6, 7, 8, 9, 18, 19, 20, 21, 22],
}

WEATHER_COLUMNS = ("temperature", "humidity", "cloud_cover", "wind_speed")


@dataclass
class SupervisedDataset:
    """Supervised time-series matrices with original anchor indices and timestamps."""
    X: np.ndarray
    y: np.ndarray
    anchor_timestamps: List[pd.Timestamp]
    anchor_indices: np.ndarray
    weather_mode: str  # "real_columns" or "constant_placeholders"
    timezone: str
    region_code: str
    raw_load: np.ndarray
    skipped_gap_windows: int = 0


def compute_file_sha256(path: Path) -> str:
    """Compute SHA-256 hex digest for dataset provenance tracking."""
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def get_peak_hours(region_code: str) -> List[int]:
    if region_code == "SWISS_GRID":
        return REGION_PEAK_HOURS["SWISS_GRID"]
    return REGION_PEAK_HOURS["DEFAULT"]


def get_timezone(region_code: str) -> str:
    return REGION_TIMEZONES.get(region_code, "UTC")


def load_and_prepare_dataframe(
    csv_path: Path | str,
    region_code: Optional[str] = None,
    max_interp_gap_steps: int = 0,
) -> Tuple[pd.DataFrame, str, Dict[str, object]]:
    """
    Load a 15-minute load CSV, validate timestamps/numeric load, and sort strictly ascending.

    By default ``max_interp_gap_steps=0`` so missing intervals are NOT fabricated.
    If ``max_interp_gap_steps > 0``, only gaps up to that count are linearly
    interpolated and flagged explicitly in metadata and an ``interpolated`` column.
    """
    df = pd.read_csv(csv_path)
    df.columns = [str(c).strip().lower() for c in df.columns]

    missing = [c for c in ("timestamp", "output_mw") if c not in df.columns]
    if missing:
        raise ValueError(f"Missing required columns: {missing}")

    if len(df) == 0:
        raise ValueError("Dataset CSV is empty")

    # Determine region code
    resolved_region = region_code
    if not resolved_region and "region_code" in df.columns:
        unique_regions = sorted({
            str(v).strip().upper()
            for v in df["region_code"].dropna().tolist()
            if str(v).strip()
        })
        if len(unique_regions) > 1:
            raise ValueError(f"Multiple region codes found in CSV: {unique_regions}")
        if unique_regions:
            resolved_region = unique_regions[0]
    if not resolved_region:
        raise ValueError("region_code must be provided or present in CSV 'region_code' column")
    resolved_region = resolved_region.strip().upper()

    # Parse timestamps as UTC and sort chronologically
    ts = pd.to_datetime(df["timestamp"], utc=True, errors="coerce")
    if ts.isna().any():
        raise ValueError(f"Found {int(ts.isna().sum())} unparseable timestamp(s)")
    df["timestamp"] = ts
    df = df.sort_values("timestamp").reset_index(drop=True)

    dup_count = int(df["timestamp"].duplicated().sum())
    if dup_count > 0:
        raise ValueError(f"Dataset contains {dup_count} duplicate timestamp(s)")

    load = pd.to_numeric(df["output_mw"], errors="coerce")
    if load.isna().any() or not np.all(np.isfinite(load.to_numpy(dtype=np.float64))):
        raise ValueError("Column 'output_mw' contains missing or non-finite values")
    df["output_mw"] = load.astype(np.float64)

    # Check 15-min continuity
    diffs = df["timestamp"].diff().iloc[1:]
    expected_step = pd.Timedelta(minutes=EXPECTED_INTERVAL_MINUTES)
    gap_count = int((diffs != expected_step).sum())
    interpolated_rows = 0
    df["interpolated"] = False

    if gap_count > 0 and max_interp_gap_steps > 0:
        orig_ts = set(df["timestamp"])
        full_idx = pd.date_range(
            start=df["timestamp"].min(),
            end=df["timestamp"].max(),
            freq=f"{EXPECTED_INTERVAL_MINUTES}min",
            tz="UTC",
        )
        reindexed = df.set_index("timestamp").reindex(full_idx)
        num_cols = list(reindexed.select_dtypes(include=[np.number]).columns)
        reindexed[num_cols] = reindexed[num_cols].interpolate(
            method="linear", limit=max_interp_gap_steps
        )
        reindexed = reindexed.reset_index().rename(columns={"index": "timestamp"})
        reindexed["interpolated"] = ~reindexed["timestamp"].isin(orig_ts)
        interpolated_rows = int(reindexed["interpolated"].sum())
        df = reindexed

    report: Dict[str, object] = {
        "rows_loaded": int(len(df)),
        "region_code": resolved_region,
        "date_start": df["timestamp"].min().isoformat(),
        "date_end": df["timestamp"].max().isoformat(),
        "non_15min_steps_raw": gap_count,
        "interpolated_rows": interpolated_rows,
        "max_interp_gap_steps": max_interp_gap_steps,
    }
    return df, resolved_region, report


def build_supervised_dataset(
    df: pd.DataFrame,
    region_code: str,
    lookback_steps: int = EXPECTED_LOOKBACK_STEPS,
    horizon_steps: int = EXPECTED_HORIZON_STEPS,
    use_weather_columns: bool = False,
    require_consecutive: bool = True,
) -> SupervisedDataset:
    """
    Build (X, y) matrices matching `MLInferenceService._create_features_from_history`.

    - Feature vector indices 0..15 derive solely from historical load prior to anchor `i`
      and local calendar encoding at anchor `i` (no future target leakage).
    - Weather features 16..20 default to the historical constant placeholders unless
      ``use_weather_columns=True`` and all 4 weather columns are present & finite.
    - When ``require_consecutive=True``, any window whose history + horizon spans a
      missing or non-15-minute gap (or NaN after partial interpolation) is skipped
      and counted in ``skipped_gap_windows``.
    """
    tz_name = get_timezone(region_code)
    tz = ZoneInfo(tz_name)
    peak_hours = set(get_peak_hours(region_code))

    work = df.copy()
    work.columns = [str(c).strip().lower() for c in work.columns]
    ts_utc = pd.to_datetime(work["timestamp"], utc=True)
    ts_local = ts_utc.dt.tz_convert(tz)
    load = pd.to_numeric(work["output_mw"], errors="coerce").to_numpy(dtype=np.float64)

    has_real_weather = use_weather_columns and all(c in work.columns for c in WEATHER_COLUMNS)
    weather_mode = "real_columns" if has_real_weather else "constant_placeholders"

    if has_real_weather:
        w_arrays = {
            c: pd.to_numeric(work[c], errors="coerce").to_numpy(dtype=np.float64)
            for c in WEATHER_COLUMNS
        }
    else:
        w_arrays = {}

    if len(work) <= lookback_steps + horizon_steps:
        raise ValueError(
            f"Need more than {lookback_steps + horizon_steps} rows to build supervised windows, "
            f"got {len(work)}"
        )

    step_ns = EXPECTED_INTERVAL_MINUTES * 60 * 10**9
    ts_ns = ts_utc.astype("int64").to_numpy()
    expected_span_ns = (lookback_steps + horizon_steps - 1) * step_ns

    X_list: List[np.ndarray] = []
    y_list: List[np.ndarray] = []
    anchors_ts: List[pd.Timestamp] = []
    anchors_idx: List[int] = []
    skipped = 0

    for i in range(lookback_steps, len(work) - horizon_steps):
        if require_consecutive:
            win_start = i - lookback_steps
            win_end = i + horizon_steps - 1
            if ts_ns[win_end] - ts_ns[win_start] != expected_span_ns:
                skipped += 1
                continue

        history = load[i - lookback_steps : i]
        target = load[i : i + horizon_steps]
        if not np.all(np.isfinite(history)) or not np.all(np.isfinite(target)):
            skipped += 1
            continue

        if has_real_weather:
            temp = float(w_arrays["temperature"][i])
            humidity = float(w_arrays["humidity"][i])
            cloud_cover = float(w_arrays["cloud_cover"][i])
            wind_speed = float(w_arrays["wind_speed"][i])
            if not all(np.isfinite([temp, humidity, cloud_cover, wind_speed])):
                skipped += 1
                continue
            temp_x_humidity = temp * humidity / 100.0
        else:
            temp = DEFAULT_WEATHER_PLACEHOLDERS["temperature"]
            humidity = DEFAULT_WEATHER_PLACEHOLDERS["humidity"]
            cloud_cover = DEFAULT_WEATHER_PLACEHOLDERS["cloud_cover"]
            wind_speed = DEFAULT_WEATHER_PLACEHOLDERS["wind_speed"]
            temp_x_humidity = DEFAULT_WEATHER_PLACEHOLDERS["temp_x_humidity"]

        w24 = history[-96:]
        w168 = history[-672:]

        local_dt = ts_local.iloc[i]
        hour = local_dt.hour + local_dt.minute / 60.0
        dow = local_dt.weekday()
        month = local_dt.month

        vec = np.array(
            [
                history[-4],
                history[-24],
                history[-96],
                history[-672],
                w24.mean(),
                w24.std(),
                w168.mean(),
                w168.std(),
                np.sin(2.0 * np.pi * hour / 24.0),
                np.cos(2.0 * np.pi * hour / 24.0),
                np.sin(2.0 * np.pi * dow / 7.0),
                np.cos(2.0 * np.pi * dow / 7.0),
                np.sin(2.0 * np.pi * month / 12.0),
                np.cos(2.0 * np.pi * month / 12.0),
                1.0 if dow >= 5 else 0.0,
                1.0 if local_dt.hour in peak_hours else 0.0,
                temp,
                humidity,
                cloud_cover,
                wind_speed,
                temp_x_humidity,
            ],
            dtype=np.float64,
        )

        X_list.append(vec)
        y_list.append(target.astype(np.float64))
        anchors_ts.append(ts_utc.iloc[i])
        anchors_idx.append(i)

    if not X_list:
        raise ValueError("No valid consecutive supervised windows could be constructed")

    return SupervisedDataset(
        X=np.vstack(X_list),
        y=np.vstack(y_list),
        anchor_timestamps=anchors_ts,
        anchor_indices=np.asarray(anchors_idx, dtype=np.int64),
        weather_mode=weather_mode,
        timezone=tz_name,
        region_code=region_code,
        raw_load=load,
        skipped_gap_windows=skipped,
    )


def fit_scaler(X_train: np.ndarray) -> Tuple[np.ndarray, np.ndarray, List[int]]:
    """
    Fit standardization parameters strictly on the TRAINING split (prevents leakage).
    Returns ``(feature_means, feature_stds, zero_std_indices)``.
    """
    if X_train.ndim != 2 or X_train.shape[1] != EXPECTED_N_FEATURES:
        raise ValueError(f"Expected X_train shape (n, {EXPECTED_N_FEATURES}), got {X_train.shape}")
    if not np.all(np.isfinite(X_train)):
        raise ValueError("X_train contains NaN or infinite values")
    means = X_train.mean(axis=0).astype(np.float64)
    stds = X_train.std(axis=0).astype(np.float64)
    zero_idx = [int(i) for i in np.where(stds == 0.0)[0]]
    return means, stds, zero_idx


def apply_scaler(
    X: np.ndarray,
    feature_means: np.ndarray,
    feature_stds: np.ndarray,
) -> np.ndarray:
    """
    Apply standardization consistently with `ml_inference.normalize_features`:
    columns with ``std == 0.0`` are zero-centered to ``0.0`` (never divide by zero
    or arbitrary tiny epsilon).
    """
    X_arr = np.asarray(X, dtype=np.float64)
    if X_arr.ndim != 2 or X_arr.shape[1] != EXPECTED_N_FEATURES:
        raise ValueError(f"Expected shape (n, {EXPECTED_N_FEATURES}), got {X_arr.shape}")
    if not np.all(np.isfinite(X_arr)):
        raise ValueError("Input features contain NaN or infinite values")

    means = np.asarray(feature_means, dtype=np.float64)
    stds = np.asarray(feature_stds, dtype=np.float64)
    if means.shape != (EXPECTED_N_FEATURES,) or stds.shape != (EXPECTED_N_FEATURES,):
        raise ValueError("Scaler parameter shapes do not match EXPECTED_N_FEATURES")
    if np.any(stds < 0.0):
        raise ValueError("feature_stds contains negative values")

    X_norm = np.zeros_like(X_arr, dtype=np.float64)
    nz = stds > 0.0
    if np.any(nz):
        X_norm[:, nz] = (X_arr[:, nz] - means[nz]) / stds[nz]
    if not np.all(np.isfinite(X_norm)):
        raise ValueError("Scaled features contain NaN or infinite values")
    return X_norm
