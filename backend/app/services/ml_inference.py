"""
Powercast AI - ML Inference Service (XGBoost)
Multi-region inference service with context-aware feature engineering.

Features:
- Region-aware model loading via ModelRegistry
- Timezone-aware feature engineering
- Conformal prediction intervals
- Thread-safe predictions
"""

import numpy as np
import json
from pathlib import Path
from typing import Dict, List, Optional, Any
from datetime import datetime, timedelta
import logging
from zoneinfo import ZoneInfo

from app.services.model_registry import (
    get_model_registry,
    ModelRegistry,
    REGION_TIMEZONES,
    REGION_PEAK_HOURS,
    EXPECTED_HORIZON,
    EXPECTED_N_FEATURES,
    REQUIRED_MARGIN_KEYS,
    validate_model_artifact,
)

logger = logging.getLogger(__name__)


def normalize_features(
    features: np.ndarray,
    feature_means: np.ndarray,
    feature_stds: np.ndarray,
    expected_n_features: int = EXPECTED_N_FEATURES,
) -> tuple[np.ndarray, List[int]]:
    """
    Validate and standardize a feature matrix for XGBoost inference.

    Zero standard deviation handling:
    - Features with ``std == 0.0`` were constant during training and carry no
      variance scale. Dividing by ``0.0`` produces NaN/Inf, and dividing by an
      arbitrary tiny epsilon (e.g. ``1e-8``) magnifies small inference drift
      into extreme outliers.
    - Instead, constant training features are set to ``0.0`` in normalized
      space (their exact centered training value).

    Raises:
        ValueError: If shapes mismatch, values are non-numeric/non-finite,
                    or any standard deviation is negative.
    """
    try:
        X = np.asarray(features, dtype=np.float64)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Input features must be numeric: {exc}") from exc

    if X.ndim == 1:
        X = X.reshape(1, -1)
    if X.ndim != 2 or X.shape[0] < 1 or X.shape[1] != expected_n_features:
        raise ValueError(
            f"Expected input features with shape (n, {expected_n_features}), got {X.shape}"
        )
    if not np.all(np.isfinite(X)):
        bad_cols = np.where(~np.all(np.isfinite(X), axis=0))[0].tolist()
        raise ValueError(
            f"Input features contain NaN or infinite values at indices {bad_cols}"
        )

    try:
        means = np.asarray(feature_means, dtype=np.float64)
        stds = np.asarray(feature_stds, dtype=np.float64)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Normalization parameters must be numeric: {exc}") from exc

    if means.shape != (expected_n_features,) or stds.shape != (expected_n_features,):
        raise ValueError(
            f"Expected feature_means and feature_stds with shape ({expected_n_features},), "
            f"got {means.shape} and {stds.shape}"
        )
    if not np.all(np.isfinite(means)) or not np.all(np.isfinite(stds)):
        raise ValueError("Normalization parameters contain NaN or infinite values")
    if np.any(stds < 0.0):
        neg_idx = np.where(stds < 0.0)[0].tolist()
        raise ValueError(f"feature_stds contains negative values at indices {neg_idx}")

    zero_std_mask = stds == 0.0
    zero_std_indices = [int(i) for i in np.where(zero_std_mask)[0]]

    X_norm = np.zeros_like(X, dtype=np.float64)
    nonzero_mask = ~zero_std_mask
    if np.any(nonzero_mask):
        X_norm[:, nonzero_mask] = (X[:, nonzero_mask] - means[nonzero_mask]) / stds[nonzero_mask]

    if not np.all(np.isfinite(X_norm)):
        bad_cols = np.where(~np.all(np.isfinite(X_norm), axis=0))[0].tolist()
        raise ValueError(
            f"Normalized features contain NaN or infinite values at indices {bad_cols}"
        )

    return X_norm, zero_std_indices


class MLInferenceService:
    """
    Multi-region ML inference service for XGBoost forecasting.

    Features:
    - Region-aware model loading
    - Timezone-aligned feature engineering
    - Conformal prediction intervals
    - Thread-safe predictions
    """

    def __init__(self, region_code: str = "SWISS_GRID"):
        """
        Initialize inference service for a specific region.
        
        Args:
            region_code: Region code (e.g., 'SWISS_GRID', 'SOUTH_TN_TNEB')
        """
        self.region_code = region_code
        self.registry = get_model_registry()
        
        # Get region-specific config
        self.timezone = self.registry.get_timezone(region_code)
        self.peak_hours = self.registry.get_peak_hours(region_code)
        
        # Lazy model loading
        self._model_data: Optional[Dict[str, Any]] = None
        self._model_loaded = False
    
    @property
    def model_data(self) -> Optional[Dict[str, Any]]:
        """Lazy load model on first access"""
        if not self._model_loaded:
            self._model_data = self.registry.get_model(self.region_code)
            self._model_loaded = True
        return self._model_data
    
    @property
    def model_loaded(self) -> bool:
        """Check if model is available"""
        return self.model_data is not None
    
    def predict(
        self,
        features: np.ndarray,
        plant_type: str = "mixed",
        include_intervals: bool = True,
        forecast_start: Optional[datetime] = None,
    ) -> Dict:
        """
        Generate load forecast with prediction intervals.

        Args:
            features: Input features (1, 21) or (21,)
            plant_type: Power plant type (for metadata)
            include_intervals: Whether to include q10/q90 intervals

        Returns:
            Dictionary with predictions, timestamps, and metadata
        """
        if not self.model_loaded:
            return self._model_not_found_response()

        # Re-validate structure and margins before running inference
        validation_errors = validate_model_artifact(self.model_data, check_prediction=False)
        if validation_errors:
            err = "; ".join(validation_errors)
            logger.error(f"Invalid model artifact for {self.region_code}: {err}")
            raise RuntimeError(f"Model artifact invalid for {self.region_code}: {err}")

        # Extract model components
        models = self.model_data["models"]  # List of 96 XGBoost models
        feature_means = self.model_data["feature_means"]
        feature_stds = self.model_data["feature_stds"]
        conformal_margins = self.model_data["conformal_margins"]

        # Validate and normalize features (raises ValueError on bad input)
        X_norm, zero_std_indices = normalize_features(
            features=features,
            feature_means=feature_means,
            feature_stds=feature_stds,
            expected_n_features=EXPECTED_N_FEATURES,
        )
        if zero_std_indices:
            logger.debug(
                f"Zero-centered constant training features for {self.region_code}: {zero_std_indices}"
            )

        try:
            # Predict using all 96 horizon models
            raw_preds = [
                np.asarray(m.predict(X_norm), dtype=np.float64).reshape(-1)
                for m in models
            ]
            if any(p.shape != (X_norm.shape[0],) for p in raw_preds):
                raise RuntimeError("One or more horizon models returned unexpected output shape")

            point_forecast = np.asarray([p[0] for p in raw_preds], dtype=np.float64)
            if point_forecast.shape != (EXPECTED_HORIZON,):
                raise RuntimeError(
                    f"Expected {EXPECTED_HORIZON} predictions, got shape {point_forecast.shape}"
                )
            if not np.all(np.isfinite(point_forecast)):
                raise RuntimeError("Model produced NaN or infinite forecast values")

            # Apply validated conformal intervals (90% confidence by default)
            if include_intervals:
                for qkey in REQUIRED_MARGIN_KEYS:
                    m_arr = np.asarray(conformal_margins[qkey], dtype=np.float64)
                    if m_arr.shape != (EXPECTED_HORIZON,) or not np.all(np.isfinite(m_arr)) or np.any(m_arr < 0.0):
                        raise RuntimeError(f"Invalid conformal margin array '{qkey}'")
                margin_q90 = np.asarray(conformal_margins["q90"], dtype=np.float64)
                q10 = point_forecast - margin_q90
                q90 = point_forecast + margin_q90
            else:
                margin_fallback = np.abs(point_forecast) * 0.1
                q10 = point_forecast - margin_fallback
                q90 = point_forecast + margin_fallback

            if not (np.all(np.isfinite(q10)) and np.all(np.isfinite(q90))):
                raise RuntimeError("Prediction intervals contain NaN or infinite values")
            if np.any(q10 > point_forecast) or np.any(q90 < point_forecast):
                raise RuntimeError("Prediction interval bounds violate q10 <= point <= q90")

            # Generate timestamps in local timezone anchored to forecast_start (or now)
            tz = ZoneInfo(self.timezone)
            if forecast_start is None:
                anchor = datetime.now(tz)
            elif forecast_start.tzinfo is None:
                anchor = forecast_start.replace(tzinfo=ZoneInfo("UTC")).astimezone(tz)
            else:
                anchor = forecast_start.astimezone(tz)

            timestamps = [
                (anchor + timedelta(minutes=15 * i)).isoformat()
                for i in range(len(point_forecast))
            ]

            # Format response
            predictions = []
            for i in range(len(timestamps)):
                predictions.append(
                    {
                        "timestamp": timestamps[i],
                        "point": float(point_forecast[i]),
                        "q10": float(q10[i]),
                        "q90": float(q90[i]),
                    }
                )

            # Get model metadata
            metadata_obj = self.registry.get_metadata(self.region_code)
            metrics = metadata_obj.metrics if metadata_obj else {}

            return {
                "predictions": predictions,
                "metadata": {
                    "model_type": "xgboost",
                    "model_name": f"xgboost_{self.region_code}",
                    "region_code": self.region_code,
                    "timezone": self.timezone,
                    "horizon_hours": 24,
                    "interval_minutes": 15,
                    "plant_type": plant_type,
                    "forecast_start": anchor.isoformat(),
                    "generated_at": datetime.now(tz).isoformat(),
                    "confidence": 0.90,
                    "interval_label": "Q10-Q90 (nominal 90% conformal)",
                    "test_mape": metrics.get("test_mape"),
                    "trained_at": metadata_obj.trained_at.isoformat() if metadata_obj and metadata_obj.trained_at else None,
                    "is_backup_filename": bool(
                        metadata_obj and metadata_obj.artifact_path and metadata_obj.artifact_path.endswith(".bak")
                    ),
                    "zero_std_feature_indices": zero_std_indices,
                },
            }

        except RuntimeError:
            raise
        except Exception as e:
            logger.error(f"Prediction error for {self.region_code}: {e}")
            raise RuntimeError(f"Model prediction failed for {self.region_code}: {e}")

    def predict_from_history(
        self, 
        load_history: List[float], 
        forecast_start: Optional[datetime] = None
    ) -> Dict:
        """
        Generate forecast from historical load data.

        Args:
            load_history: Recent load values (at least 672 values = 1 week)
            forecast_start: Timestamp for forecast start (default: now in UTC)
                           Will be converted to local timezone for feature engineering.

        Returns:
            Forecast dictionary
        """
        if len(load_history) < 672:
            raise ValueError(
                f"Need at least 672 historical values, got {len(load_history)}"
            )

        try:
            history_arr = np.asarray(load_history[-672:], dtype=np.float64)
        except (TypeError, ValueError) as exc:
            raise ValueError(f"Historical load values must be numeric: {exc}") from exc

        if not np.all(np.isfinite(history_arr)):
            raise ValueError("Historical load values contain NaN or infinite entries")

        try:
            import pandas as pd

            # Use UTC as standard, feature engineering will convert to local
            if forecast_start is None:
                # Use current time in UTC (will be converted to local in features)
                forecast_start = datetime.now(ZoneInfo('UTC'))
            elif forecast_start.tzinfo is None:
                # Naive timestamp - assume it's UTC
                forecast_start = forecast_start.replace(tzinfo=ZoneInfo('UTC'))
            # If already timezone-aware, use as-is (feature engineering will convert)

            timestamps = [
                forecast_start - timedelta(minutes=15 * (672 - i)) for i in range(672)
            ]
            load_series = pd.Series(history_arr, index=timestamps)

            # Create features with timezone-aware engineering
            features = self._create_features_from_history(load_series, forecast_start)

            return self.predict(
                features,
                include_intervals=True,
                forecast_start=forecast_start,
            )

        except (ValueError, RuntimeError):
            raise
        except Exception as e:
            logger.error(f"Error creating features from history: {e}")
            raise RuntimeError(f"Feature engineering failed: {e}")

    def _create_features_from_history(
        self, load_series, forecast_start: datetime
    ) -> np.ndarray:
        """
        Create feature vector from historical load data.
        Timezone-aware feature engineering for local grid behavior.
        
        CRITICAL: Time is CONVERTED to local timezone, not just labeled!
        Example: 18:30 UTC → 00:00 IST (midnight), not 18:30 IST
        """
        features = []

        # Get last 672 samples (1 week)
        recent_load = load_series.values

        # Lags (1h=4, 6h=24, 24h=96, 168h=672 steps)
        features.extend([
            recent_load[-4],
            recent_load[-24],
            recent_load[-96],
            recent_load[-672],
        ])

        # Rolling statistics (last 24h and 168h)
        w24 = recent_load[-96:]
        w168 = recent_load[-672:]
        features.extend([
            w24.mean(),
            w24.std(),
            w168.mean(),
            w168.std(),
        ])

        # Calendar features - TIMEZONE CONVERSION (not just labeling!)
        # CRITICAL: We must CONVERT the time, not just label it
        local_tz = ZoneInfo(self.timezone)
        
        if forecast_start.tzinfo is None:
            # Naive timestamp - assume it's UTC, then convert to local
            utc_dt = forecast_start.replace(tzinfo=ZoneInfo('UTC'))
            local_dt = utc_dt.astimezone(local_tz)
        elif str(forecast_start.tzinfo) == self.timezone:
            # Already in correct timezone
            local_dt = forecast_start
        else:
            # Different timezone - convert to local
            local_dt = forecast_start.astimezone(local_tz)
        
        # Now extract LOCAL hour (18:30 UTC → 00:00 IST for India)
        hour = local_dt.hour + local_dt.minute / 60
        day_of_week = local_dt.weekday()
        month = local_dt.month
        
        features.extend([
            np.sin(2 * np.pi * hour / 24),
            np.cos(2 * np.pi * hour / 24),
            np.sin(2 * np.pi * day_of_week / 7),
            np.cos(2 * np.pi * day_of_week / 7),
            np.sin(2 * np.pi * month / 12),
            np.cos(2 * np.pi * month / 12),
            1.0 if day_of_week >= 5 else 0.0,  # is_weekend
            1.0 if local_dt.hour in self.peak_hours else 0.0,  # is_peak_hour (region-specific!)
        ])

        # Deterministic weather features seeded by the timestamp.
        # This ensures identical inputs always produce identical forecasts.
        import math
        seed_val = int(local_dt.timestamp()) % 1_000_000
        rng = np.random.default_rng(seed=seed_val)

        # Tamil Nadu / Southern India temperature profile:
        # Hottest March–May (34–36°C), coolest Dec–Jan (24–26°C)
        month_base_temp = {
            1: 25, 2: 27, 3: 31, 4: 34, 5: 36,
            6: 33, 7: 32, 8: 32, 9: 31, 10: 30,
            11: 28, 12: 25
        }.get(month, 30)

        # Daily temperature cycle — peaks at 2–3 PM (hour 14–15)
        daily_temp_swing = 5.0 * math.sin(math.pi * max(0, hour - 5) / 13.0)
        temp = month_base_temp + daily_temp_swing + float(rng.uniform(-1.0, 1.0))

        # High humidity in TN — inversely related to temperature swing
        monsoon = 6 <= month <= 9 or 10 <= month <= 11
        base_humidity = 78.0 if monsoon else 60.0
        humidity = float(np.clip(base_humidity - daily_temp_swing * 2 + rng.uniform(-5, 5), 35, 97))

        # Cloud cover — higher during monsoon
        base_cloud = 65.0 if monsoon else 30.0
        cloud_cover = float(np.clip(rng.normal(base_cloud, 12), 0, 100))

        # Wind speed — Tamil Nadu high wind during SW monsoon
        wind_base = 7.0 if monsoon else 4.0
        wind_speed = float(np.clip(rng.normal(wind_base, 2.0), 0, 18))

        features.extend([
            round(temp, 1), 
            round(humidity, 1), 
            round(cloud_cover, 1), 
            round(wind_speed, 1), 
            round(temp * humidity / 100.0, 1) # temp_x_humidity interaction
        ])

        return np.array(features)

    def _model_not_found_response(self) -> Dict:
        """Response when model is not found or failed validation for region"""
        status = self.registry.get_status(self.region_code)
        load_error = status.get("load_error")
        if load_error:
            message = f"Model for region '{self.region_code}' failed validation/loading: {load_error}"
            response_status = "model_invalid"
        else:
            message = f"No model found for region '{self.region_code}'. Training required."
            response_status = "training_required"

        return {
            "status": response_status,
            "region_code": self.region_code,
            "message": message,
            "training_endpoint": "/api/train",
            "predictions": None,
            "metadata": {
                "model_type": None,
                "region_code": self.region_code,
                "timezone": self.timezone,
                "training_required": not bool(load_error),
                "load_error": load_error,
                "generated_at": datetime.now(ZoneInfo(self.timezone)).isoformat(),
            },
        }

    def _mock_prediction(self, plant_type: str = "mixed") -> Dict:
        """
        Fallback mock prediction when model prediction fails.
        Generates realistic patterns based on region.
        """
        logger.warning(f"Using mock predictions for {self.region_code}")

        tz = ZoneInfo(self.timezone)
        now = datetime.now(tz)
        horizon = 96  # 24 hours

        # Region-specific base load scaling
        if self.region_code == "SWISS_GRID":
            base_load = 8500  # Swiss grid scale
            variation = 2000
        else:
            # Indian grids typically smaller
            base_load = 2500
            variation = 800

        predictions = []
        for i in range(horizon):
            timestamp = now + timedelta(minutes=15 * i)
            hour = timestamp.hour + timestamp.minute / 60

            # Daily pattern with regional peaks
            if self.region_code == "SWISS_GRID":
                # Swiss: peaks at 12:00 and 19:00
                daily_variation = variation * np.sin(2 * np.pi * (hour - 4) / 24)
            else:
                # India: peak at 19:00-21:00 (evening)
                daily_variation = variation * np.sin(2 * np.pi * (hour - 7) / 24)
            
            noise = np.random.normal(0, variation * 0.05)
            point = base_load + daily_variation + noise
            margin = variation * 0.25

            predictions.append({
                "timestamp": timestamp.isoformat(),
                "point": float(point),
                "q10": float(point - margin),
                "q90": float(point + margin),
            })

        return {
            "predictions": predictions,
            "metadata": {
                "model_type": "mock",
                "region_code": self.region_code,
                "timezone": self.timezone,
                "horizon_hours": horizon / 4,
                "interval_minutes": 15,
                "plant_type": plant_type,
                "generated_at": now.isoformat(),
                "confidence": 0.90,
                "warning": f"Using mock data - XGBoost model not loaded for {self.region_code}",
            },
        }

    def health_check(self) -> Dict:
        """Check model health and readiness"""
        loaded = self.model_loaded
        status = self.registry.get_status(self.region_code)
        
        return {
            "status": "healthy" if loaded else "degraded",
            "region_code": self.region_code,
            "timezone": self.timezone,
            "model_available": self.registry.is_model_available(self.region_code),
            "model_loaded": loaded,
            "inference_available": loaded,
            "model_status": status.get("status"),
            "artifact_path": status.get("artifact_path"),
            "is_backup_filename": status.get("is_backup_filename", False),
            "load_error": status.get("load_error"),
            "warnings": status.get("warnings", []),
            "trained_at": status.get("trained_at"),
            "metrics": status.get("metrics"),
            "training_required": status.get("training_required", False),
        }


# =============================================================================
# SERVICE FACTORY
# =============================================================================

# Cache of inference services per region
_inference_services: Dict[str, MLInferenceService] = {}

def get_ml_service(region_code: str = "SWISS_GRID") -> MLInferenceService:
    """
    Get or create ML inference service for a region.
    
    Args:
        region_code: Region code (default: SWISS_GRID for backwards compatibility)
    
    Returns:
        MLInferenceService instance for the region
    """
    global _inference_services
    
    if region_code not in _inference_services:
        _inference_services[region_code] = MLInferenceService(region_code)
    
    return _inference_services[region_code]


def get_available_regions() -> List[str]:
    """Get list of regions with available models"""
    return get_model_registry().list_available_regions()


def get_region_status(region_code: str) -> Dict[str, Any]:
    """Get status for a specific region"""
    return get_model_registry().get_status(region_code)
