"""
Powercast AI - Data Sanitizer Service
Handles data quality validation, gap detection, duplicate checks, and strict
numeric/timestamp checks without silently fabricating observations.
"""

import pandas as pd
import numpy as np
from typing import Dict, List, Tuple, Optional, Any
from datetime import timedelta
from dataclasses import dataclass, field
import logging

logger = logging.getLogger(__name__)


# =============================================================================
# CONFIGURATION
# =============================================================================

# Maximum gap that can be safely interpolated when explicitly enabled (in minutes)
MAX_INTERPOLATION_GAP_MINUTES = 60

# Expected interval between data points (in minutes)
EXPECTED_INTERVAL_MINUTES = 15

# Required columns for forecasting
REQUIRED_COLUMNS = ["timestamp", "output_mw"]
OPTIONAL_COLUMNS = ["temperature", "humidity", "cloud_cover", "wind_speed", "irradiance", "region_code"]
NUMERIC_OPTIONAL_COLUMNS = ["temperature", "humidity", "cloud_cover", "wind_speed", "irradiance"]


# =============================================================================
# DATA QUALITY RESULT
# =============================================================================

@dataclass
class DataQualityResult:
    """Result of data quality validation"""
    is_valid: bool
    status: str  # 'clean', 'minor_gaps_detected', 'minor_gaps_fixed', 'major_gaps_detected', 'invalid'
    message: str
    completeness: float  # 0-100 percentage
    total_records: int
    missing_intervals: int
    max_gap_minutes: int
    gaps: List[Dict[str, Any]]
    warnings: List[str]
    duplicate_timestamps: int = 0
    out_of_order: bool = False
    invalid_numeric_rows: int = 0
    earliest_timestamp: Optional[str] = None
    latest_timestamp: Optional[str] = None
    interpolated_rows: int = 0
    gaps_detail_truncated: bool = False
    errors: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "is_valid": self.is_valid,
            "status": self.status,
            "message": self.message,
            "completeness": round(self.completeness, 2),
            "total_records": self.total_records,
            "missing_intervals": self.missing_intervals,
            "max_gap_minutes": self.max_gap_minutes,
            "gaps": self.gaps,
            "warnings": self.warnings,
            "errors": self.errors,
            "duplicate_timestamps": self.duplicate_timestamps,
            "out_of_order": self.out_of_order,
            "invalid_numeric_rows": self.invalid_numeric_rows,
            "earliest_timestamp": self.earliest_timestamp,
            "latest_timestamp": self.latest_timestamp,
            "interpolated_rows": self.interpolated_rows,
            "gaps_detail_truncated": self.gaps_detail_truncated,
        }


# =============================================================================
# DATA SANITIZER
# =============================================================================

class DataSanitizer:
    """
    Data quality validation and sanitization service.

    Validates CSV data for:
    - Required columns (timestamp, output_mw)
    - Finite numeric load values (and optional numeric weather columns)
    - Timestamp parsing (UTC-normalized), chronological order, and duplicates
    - 15-minute interval continuity and missing observations

    By default, ``sanitize()`` does NOT fabricate missing observations so that
    original uploaded data is preserved intact.
    """

    def __init__(
        self,
        max_gap_minutes: int = MAX_INTERPOLATION_GAP_MINUTES,
        expected_interval_minutes: int = EXPECTED_INTERVAL_MINUTES,
    ):
        self.max_gap_minutes = max_gap_minutes
        self.expected_interval_minutes = expected_interval_minutes
        self.expected_interval = timedelta(minutes=expected_interval_minutes)

    def _prepare_dataframe(
        self, df: pd.DataFrame
    ) -> Tuple[Optional[pd.DataFrame], List[str], List[str], bool, int]:
        """Parse and check timestamps and numeric columns."""
        errors: List[str] = []
        warnings: List[str] = []
        work = df.copy()
        work.columns = [str(c).strip().lower() for c in work.columns]

        missing_cols = [c for c in REQUIRED_COLUMNS if c not in work.columns]
        if missing_cols:
            return None, [f"Missing required columns: {missing_cols}"], warnings, False, 0

        if len(work) == 0:
            return None, ["No data rows found in CSV file"], warnings, False, 0

        # Parse timestamps as UTC so mixed offsets (e.g. +05:30 and Z) compare cleanly
        parsed_ts = pd.to_datetime(work["timestamp"], utc=True, errors="coerce")
        bad_ts_count = int(parsed_ts.isna().sum())
        if bad_ts_count > 0:
            errors.append(f"Found {bad_ts_count} row(s) with unparseable timestamps")
            return None, errors, warnings, False, 0
        work["timestamp"] = parsed_ts

        # Check ordering before sorting
        out_of_order = not bool(work["timestamp"].is_monotonic_increasing)
        if out_of_order:
            warnings.append(
                "Input timestamps were not in ascending chronological order and were sorted"
            )
            work = work.sort_values("timestamp").reset_index(drop=True)

        # Validate required output_mw is numeric and finite
        invalid_numeric = 0
        output_num = pd.to_numeric(work["output_mw"], errors="coerce")
        bad_output_mask = output_num.isna() | ~np.isfinite(output_num.to_numpy(dtype=np.float64, na_value=np.nan))
        bad_output_count = int(bad_output_mask.sum())
        if bad_output_count > 0:
            invalid_numeric += bad_output_count
            errors.append(
                f"Column 'output_mw' contains {bad_output_count} missing, non-numeric, or non-finite value(s)"
            )
        else:
            work["output_mw"] = output_num.astype(np.float64)
            neg_count = int((work["output_mw"] < 0).sum())
            if neg_count > 0:
                warnings.append(f"Column 'output_mw' contains {neg_count} negative value(s)")

        # Validate optional numeric columns (present non-empty values must be finite numbers)
        for col in NUMERIC_OPTIONAL_COLUMNS:
            if col not in work.columns:
                continue
            raw_series = work[col]
            non_empty_mask = raw_series.notna() & (raw_series.astype(str).str.strip() != "")
            if not bool(non_empty_mask.any()):
                continue
            coerced = pd.to_numeric(raw_series.where(non_empty_mask), errors="coerce")
            bad_opt_mask = non_empty_mask & (
                coerced.isna() | ~np.isfinite(coerced.to_numpy(dtype=np.float64, na_value=np.nan))
            )
            bad_opt_count = int(bad_opt_mask.sum())
            if bad_opt_count > 0:
                invalid_numeric += bad_opt_count
                errors.append(
                    f"Column '{col}' contains {bad_opt_count} non-numeric or non-finite value(s)"
                )
            else:
                work[col] = coerced

        if errors:
            return work, errors, warnings, out_of_order, invalid_numeric

        return work, errors, warnings, out_of_order, invalid_numeric

    def validate(self, df: pd.DataFrame) -> DataQualityResult:
        """Validate data quality, duplicates, ordering, numeric finiteness, and 15-min gaps."""
        work, errors, warnings, out_of_order, invalid_numeric = self._prepare_dataframe(df)

        if work is None or errors:
            return DataQualityResult(
                is_valid=False,
                status="invalid",
                message="; ".join(errors) if errors else "Invalid CSV data",
                completeness=0.0,
                total_records=len(df),
                missing_intervals=0,
                max_gap_minutes=0,
                gaps=[],
                warnings=warnings,
                out_of_order=out_of_order,
                invalid_numeric_rows=invalid_numeric,
                errors=errors,
            )

        # Check optional columns
        for col in OPTIONAL_COLUMNS:
            if col not in work.columns:
                warnings.append(f"Optional column '{col}' not found")

        earliest_ts = work["timestamp"].min().isoformat()
        latest_ts = work["timestamp"].max().isoformat()

        # Detect duplicate timestamps explicitly
        dup_mask = work["timestamp"].duplicated(keep=False)
        dup_count = int(work["timestamp"].duplicated(keep="first").sum())
        if dup_count > 0:
            sample_dups = (
                work.loc[dup_mask, "timestamp"].head(3).dt.strftime("%Y-%m-%dT%H:%M:%SZ").tolist()
            )
            msg = (
                f"Found {dup_count} duplicate timestamp(s) (examples: {', '.join(sample_dups)}). "
                "Remove duplicates before uploading."
            )
            return DataQualityResult(
                is_valid=False,
                status="invalid",
                message=msg,
                completeness=0.0,
                total_records=len(work),
                missing_intervals=0,
                max_gap_minutes=0,
                gaps=[],
                warnings=warnings,
                duplicate_timestamps=dup_count,
                out_of_order=out_of_order,
                invalid_numeric_rows=invalid_numeric,
                earliest_timestamp=earliest_ts,
                latest_timestamp=latest_ts,
                errors=[msg],
            )

        # Scan consecutive timestamp intervals
        time_diffs = work["timestamp"].diff()
        non_standard_indices = time_diffs.iloc[1:]
        non_standard_indices = non_standard_indices[non_standard_indices != self.expected_interval]

        gaps: List[Dict[str, Any]] = []
        missing_intervals = 0
        max_gap_minutes = 0
        irregular_sub_interval_count = 0

        for idx, diff in non_standard_indices.items():
            gap_minutes = diff.total_seconds() / 60.0
            ts_end = work.loc[idx, "timestamp"]
            ts_start = ts_end - diff

            if gap_minutes < self.expected_interval_minutes:
                irregular_sub_interval_count += 1
                warnings.append(
                    f"Interval shorter than {self.expected_interval_minutes} min "
                    f"({gap_minutes:.1f} min) between {ts_start.isoformat()} and {ts_end.isoformat()}"
                )
                continue

            intervals_missing = max(0, int(round(gap_minutes / self.expected_interval_minutes)) - 1)
            if gap_minutes % self.expected_interval_minutes != 0:
                irregular_sub_interval_count += 1
                intervals_missing = max(0, int(gap_minutes // self.expected_interval_minutes) - 1)

            missing_intervals += intervals_missing
            max_gap_minutes = max(max_gap_minutes, int(round(gap_minutes)))

            if len(gaps) < 50:
                gaps.append({
                    "start": ts_start.isoformat(),
                    "end": ts_end.isoformat(),
                    "gap_minutes": round(gap_minutes, 2),
                    "intervals_missing": intervals_missing,
                })

        gaps_truncated = (len(non_standard_indices) - irregular_sub_interval_count) > 50

        if irregular_sub_interval_count > 0:
            warnings.append(
                f"Detected {irregular_sub_interval_count} interval(s) not aligned to exact "
                f"{self.expected_interval_minutes}-minute steps"
            )

        expected_records = len(work) + missing_intervals
        completeness = (len(work) / expected_records * 100.0) if expected_records > 0 else 100.0

        if max_gap_minutes > self.max_gap_minutes:
            msg = (
                f"Data gaps exceed limit ({self.max_gap_minutes} min). "
                f"Maximum gap: {max_gap_minutes} min across {missing_intervals} missing interval(s)."
            )
            return DataQualityResult(
                is_valid=False,
                status="major_gaps_detected",
                message=msg,
                completeness=completeness,
                total_records=len(work),
                missing_intervals=missing_intervals,
                max_gap_minutes=max_gap_minutes,
                gaps=gaps,
                warnings=warnings,
                duplicate_timestamps=0,
                out_of_order=out_of_order,
                invalid_numeric_rows=invalid_numeric,
                earliest_timestamp=earliest_ts,
                latest_timestamp=latest_ts,
                gaps_detail_truncated=gaps_truncated,
                errors=[msg],
            )

        if missing_intervals > 0:
            msg = (
                f"Minor data gaps detected ({missing_intervals} missing interval(s), "
                f"max gap {max_gap_minutes} min). Original observations preserved without fabrication."
            )
            return DataQualityResult(
                is_valid=True,
                status="minor_gaps_detected",
                message=msg,
                completeness=completeness,
                total_records=len(work),
                missing_intervals=missing_intervals,
                max_gap_minutes=max_gap_minutes,
                gaps=gaps,
                warnings=warnings + [msg],
                duplicate_timestamps=0,
                out_of_order=out_of_order,
                invalid_numeric_rows=invalid_numeric,
                earliest_timestamp=earliest_ts,
                latest_timestamp=latest_ts,
                gaps_detail_truncated=gaps_truncated,
            )

        return DataQualityResult(
            is_valid=True,
            status="clean",
            message="Data quality verified. Chronological 15-minute intervals with no duplicates or gaps.",
            completeness=100.0 if irregular_sub_interval_count == 0 else completeness,
            total_records=len(work),
            missing_intervals=0,
            max_gap_minutes=0,
            gaps=[],
            warnings=warnings,
            duplicate_timestamps=0,
            out_of_order=out_of_order,
            invalid_numeric_rows=invalid_numeric,
            earliest_timestamp=earliest_ts,
            latest_timestamp=latest_ts,
        )

    def sanitize(
        self,
        df: pd.DataFrame,
        interpolate_gaps: bool = False,
    ) -> Tuple[pd.DataFrame, DataQualityResult]:
        """
        Validate and normalize uploaded CSV data.

        Args:
            df: DataFrame with timestamp and output_mw columns.
            interpolate_gaps: Defaults to False so missing observations are NOT
                silently fabricated. When explicitly set to True, small gaps
                within ``max_gap_minutes`` are linearly interpolated and flagged
                with ``interpolated = True``.
        """
        result = self.validate(df)
        if not result.is_valid:
            return df, result

        work, _, _, _, _ = self._prepare_dataframe(df)
        assert work is not None
        work["interpolated"] = False

        if result.missing_intervals == 0 or not interpolate_gaps:
            return work, result

        # Explicit opt-in interpolation only (never silent by default)
        try:
            start = work["timestamp"].min()
            end = work["timestamp"].max()
            full_index = pd.date_range(
                start=start, end=end, freq=f"{self.expected_interval_minutes}min", tz="UTC"
            )
            original_timestamps = set(work["timestamp"])
            reindexed = work.set_index("timestamp").reindex(full_index)
            numeric_cols = [c for c in reindexed.select_dtypes(include=[np.number]).columns]
            limit = max(1, self.max_gap_minutes // self.expected_interval_minutes)
            reindexed[numeric_cols] = reindexed[numeric_cols].interpolate(
                method="linear", limit=limit
            )
            reindexed = reindexed.ffill().bfill()
            reindexed = reindexed.reset_index().rename(columns={"index": "timestamp"})
            reindexed["interpolated"] = ~reindexed["timestamp"].isin(original_timestamps)
            interpolated_count = int(reindexed["interpolated"].sum())

            result.status = "minor_gaps_fixed"
            result.interpolated_rows = interpolated_count
            result.message = (
                f"Minor data gaps explicitly interpolated ({interpolated_count} interval(s) flagged interpolated=True)."
            )
            return reindexed, result

        except Exception as e:
            logger.error(f"Sanitization failed: {e}")
            return work, DataQualityResult(
                is_valid=False,
                status="invalid",
                message=f"Sanitization failed: {e}",
                completeness=result.completeness,
                total_records=result.total_records,
                missing_intervals=result.missing_intervals,
                max_gap_minutes=result.max_gap_minutes,
                gaps=result.gaps,
                warnings=result.warnings + [str(e)],
                errors=[f"Sanitization failed: {e}"],
            )


# =============================================================================
# HELPER FUNCTIONS
# =============================================================================

def validate_csv_data(df: pd.DataFrame) -> DataQualityResult:
    """Quick validation without sanitization or interpolation."""
    return DataSanitizer().validate(df)


def sanitize_csv_data(
    df: pd.DataFrame, interpolate_gaps: bool = False
) -> Tuple[pd.DataFrame, DataQualityResult]:
    """Validate and sort CSV data; does not fabricate missing observations by default."""
    return DataSanitizer().sanitize(df, interpolate_gaps=interpolate_gaps)
