"""Powercast AI offline reproducible ML training and evaluation package."""

from .features import (
    FEATURE_NAMES,
    EXPECTED_N_FEATURES,
    DEFAULT_WEATHER_PLACEHOLDERS,
    REGION_TIMEZONES,
    REGION_PEAK_HOURS,
    fit_scaler,
    apply_scaler,
    build_supervised_dataset,
)
from .evaluate import (
    compute_regression_metrics,
    compute_interval_metrics,
    compute_baselines,
    evaluate_artifact,
)

__all__ = [
    "FEATURE_NAMES",
    "EXPECTED_N_FEATURES",
    "DEFAULT_WEATHER_PLACEHOLDERS",
    "REGION_TIMEZONES",
    "REGION_PEAK_HOURS",
    "fit_scaler",
    "apply_scaler",
    "build_supervised_dataset",
    "compute_regression_metrics",
    "compute_interval_metrics",
    "compute_baselines",
    "evaluate_artifact",
]
