"""
Powercast AI - Model Registry Service
Multi-region XGBoost model management with lazy loading and LRU cache.

Features:
- Dynamic model loading per region_code
- Lazy loading: models loaded only when requested
- LRU cache eviction for memory efficiency
- Fallback to training pipeline if model not found
"""

import numpy as np
import joblib
import json
from pathlib import Path
from typing import Dict, List, Optional, Any
from datetime import datetime
from functools import lru_cache
from collections import OrderedDict
import logging
import threading

logger = logging.getLogger(__name__)

# =============================================================================
# CONFIGURATION
# =============================================================================

# Model artifacts base directory
_BASE_DIR = Path(__file__).parent.parent  # backend/app/
_MODELS_DIR = _BASE_DIR / "models"  # backend/app/models/
_ML_OUTPUTS_DIR = _BASE_DIR.parent.parent / "ml" / "outputs"  # ml/outputs/

# Maximum models to keep in memory
MAX_CACHED_MODELS = 5

# Expected XGBoost artifact contract (24h forecast at 15-minute intervals)
EXPECTED_HORIZON = 96
EXPECTED_N_FEATURES = 21
REQUIRED_MARGIN_KEYS = ("q80", "q90", "q95")
DEFAULT_MODEL_REGION = "SWISS_GRID"

# Supported artifact suffixes in priority order (.joblib preferred over .joblib.bak)
SUPPORTED_MODEL_SUFFIXES = (".joblib", ".joblib.bak")

# Region timezone mapping (Indian Grid + Swiss)
REGION_TIMEZONES: Dict[str, str] = {
    # Swiss Grid
    "SWISS_GRID": "Europe/Zurich",
    
    # Indian Grids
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
    
    # Default
    "DEFAULT": "UTC",
}

# Peak hours by region (for feature engineering)
REGION_PEAK_HOURS: Dict[str, List[int]] = {
    "SWISS_GRID": [7, 8, 9, 10, 11, 12, 17, 18, 19, 20, 21],  # Swiss peaks
    "DEFAULT": [6, 7, 8, 9, 18, 19, 20, 21, 22],  # Indian evening peak
}


# =============================================================================
# ARTIFACT DISCOVERY & VALIDATION HELPERS
# =============================================================================

def extract_region_code(filename: str) -> Optional[str]:
    """
    Extract region code from a supported XGBoost artifact filename.

    Supports both canonical `.joblib` and existing `.joblib.bak` names without
    renaming artifacts on disk:
      - xgboost_model.joblib(.bak)          -> DEFAULT_MODEL_REGION ("SWISS_GRID")
      - xgboost_model_{REGION}.joblib(.bak) -> {REGION}
    """
    for suffix in SUPPORTED_MODEL_SUFFIXES:
        if filename == f"xgboost_model{suffix}":
            return DEFAULT_MODEL_REGION
        prefix = "xgboost_model_"
        if filename.startswith(prefix) and filename.endswith(suffix):
            region_code = filename[len(prefix):-len(suffix)]
            return region_code if region_code else None
    return None


def inspect_zero_variance_features(feature_stds: Any) -> List[int]:
    """Return 0-based feature indices where training standard deviation is exactly 0."""
    stds = np.asarray(feature_stds, dtype=np.float64)
    if stds.ndim != 1:
        return []
    return [int(i) for i in np.where(stds == 0.0)[0]]


def validate_model_artifact(
    model_data: Any,
    expected_horizon: int = EXPECTED_HORIZON,
    expected_n_features: int = EXPECTED_N_FEATURES,
    check_prediction: bool = True,
) -> List[str]:
    """
    Validate a deserialized XGBoost artifact dictionary.

    Returns a list of human-readable error strings. An empty list means valid.
    Zero values in `feature_stds` are permitted here (handled by zero-centering
    constant features during normalization), while negative/non-finite stds
    are rejected.
    """
    errors: List[str] = []

    if not isinstance(model_data, dict):
        return [f"Artifact must be a dict, got {type(model_data).__name__}"]

    # 1. Validate output_horizon if present
    if "output_horizon" in model_data:
        horizon = model_data["output_horizon"]
        if isinstance(horizon, bool) or not isinstance(horizon, (int, np.integer)) or int(horizon) != expected_horizon:
            errors.append(
                f"Expected output_horizon={expected_horizon}, got {horizon!r}"
            )

    # 2. Validate models collection (96 compatible estimators with 21-feature input)
    models = model_data.get("models")
    models_valid = False
    if not isinstance(models, (list, tuple)):
        errors.append(
            f"Artifact 'models' must be a list or tuple, got {type(models).__name__}"
        )
    elif len(models) != expected_horizon:
        errors.append(
            f"Expected {expected_horizon} horizon models, got {len(models)}"
        )
    else:
        bad_estimators = []
        for idx, estimator in enumerate(models):
            if not callable(getattr(estimator, "predict", None)):
                bad_estimators.append(f"model[{idx}] missing callable predict()")
                continue
            n_features_in = getattr(estimator, "n_features_in_", None)
            if n_features_in is not None and int(n_features_in) != expected_n_features:
                bad_estimators.append(
                    f"model[{idx}] expects {n_features_in} features, expected {expected_n_features}"
                )
        if bad_estimators:
            sample = "; ".join(bad_estimators[:3])
            suffix = f" (and {len(bad_estimators) - 3} more)" if len(bad_estimators) > 3 else ""
            errors.append(f"Incompatible estimator(s): {sample}{suffix}")
        else:
            models_valid = True

    # 3. Validate feature_means and feature_stds
    for key in ("feature_means", "feature_stds"):
        if key not in model_data:
            errors.append(f"Missing required field '{key}'")
            continue
        try:
            arr = np.asarray(model_data[key], dtype=np.float64)
        except (TypeError, ValueError) as exc:
            errors.append(f"Field '{key}' is not numeric: {exc}")
            continue
        if arr.shape != (expected_n_features,):
            errors.append(
                f"Field '{key}' must have shape ({expected_n_features},), got {arr.shape}"
            )
            continue
        if not np.all(np.isfinite(arr)):
            errors.append(f"Field '{key}' contains NaN or infinite values")
            continue
        if key == "feature_stds" and np.any(arr < 0.0):
            neg_idx = np.where(arr < 0.0)[0].tolist()
            errors.append(
                f"Field 'feature_stds' contains negative values at indices {neg_idx}"
            )

    # 4. Validate conformal_margins (q80, q90, q95)
    margins = model_data.get("conformal_margins")
    if not isinstance(margins, dict):
        errors.append(
            f"Field 'conformal_margins' must be a dict, got {type(margins).__name__}"
        )
    else:
        for qkey in REQUIRED_MARGIN_KEYS:
            if qkey not in margins:
                errors.append(f"Missing conformal margin array '{qkey}'")
                continue
            try:
                m_arr = np.asarray(margins[qkey], dtype=np.float64)
            except (TypeError, ValueError) as exc:
                errors.append(f"Conformal margin '{qkey}' is not numeric: {exc}")
                continue
            if m_arr.shape != (expected_horizon,):
                errors.append(
                    f"Conformal margin '{qkey}' must have shape ({expected_horizon},), got {m_arr.shape}"
                )
                continue
            if not np.all(np.isfinite(m_arr)):
                errors.append(
                    f"Conformal margin '{qkey}' contains NaN or infinite values"
                )
                continue
            if np.any(m_arr < 0.0):
                errors.append(f"Conformal margin '{qkey}' contains negative values")

    # 5. Smoke-check finite predictions using centered zero vector
    if check_prediction and not errors and models_valid:
        try:
            probe = np.zeros((1, expected_n_features), dtype=np.float64)
            preds = []
            for idx, estimator in enumerate(models):
                out = np.asarray(estimator.predict(probe), dtype=np.float64).reshape(-1)
                if out.shape != (1,):
                    errors.append(
                        f"model[{idx}].predict returned shape {out.shape}, expected (1,)"
                    )
                    break
                preds.append(out[0])
            else:
                preds_arr = np.asarray(preds, dtype=np.float64)
                if preds_arr.shape != (expected_horizon,) or not np.all(np.isfinite(preds_arr)):
                    errors.append(
                        "Artifact smoke prediction produced non-finite or malformed outputs"
                    )
        except Exception as exc:
            errors.append(f"Artifact smoke prediction failed: {exc}")

    return errors


# =============================================================================
# MODEL METADATA
# =============================================================================

class ModelMetadata:
    """Metadata for a trained regional model"""
    
    def __init__(
        self,
        region_code: str,
        timezone: str,
        trained_at: Optional[datetime] = None,
        data_start: Optional[datetime] = None,
        data_end: Optional[datetime] = None,
        capacity_scale: Optional[float] = None,
        training_version: str = "1.0.0",
        artifact_path: Optional[str] = None,
        metrics: Optional[Dict[str, float]] = None
    ):
        self.region_code = region_code
        self.timezone = timezone
        self.trained_at = trained_at
        self.data_start = data_start
        self.data_end = data_end
        self.capacity_scale = capacity_scale
        self.training_version = training_version
        self.artifact_path = artifact_path
        self.metrics = metrics or {}
    
    def to_dict(self) -> Dict[str, Any]:
        return {
            "region_code": self.region_code,
            "timezone": self.timezone,
            "trained_at": self.trained_at.isoformat() if self.trained_at else None,
            "data_start": self.data_start.isoformat() if self.data_start else None,
            "data_end": self.data_end.isoformat() if self.data_end else None,
            "capacity_scale": self.capacity_scale,
            "training_version": self.training_version,
            "artifact_path": self.artifact_path,
            "is_default": self.region_code == DEFAULT_MODEL_REGION,
            "is_backup_filename": bool(
                self.artifact_path and self.artifact_path.endswith(".bak")
            ),
            "metrics": self.metrics,
        }
    
    @classmethod
    def from_config(cls, config: Dict[str, Any], region_code: str) -> "ModelMetadata":
        """Create metadata from training config JSON"""
        return cls(
            region_code=region_code,
            timezone=config.get("timezone", REGION_TIMEZONES.get(region_code, "UTC")),
            trained_at=datetime.fromisoformat(config["trained_at"]) if config.get("trained_at") else None,
            data_start=datetime.fromisoformat(config["data_start"]) if config.get("data_start") else None,
            data_end=datetime.fromisoformat(config["data_end"]) if config.get("data_end") else None,
            capacity_scale=config.get("capacity_scale"),
            training_version=config.get("training_version", "1.0.0"),
            metrics=config.get("metrics", {}),
        )


# =============================================================================
# MODEL REGISTRY
# =============================================================================

class ModelRegistry:
    """
    Multi-region XGBoost model registry with lazy loading.
    
    Features:
    - Lazy loading: models loaded only when requested
    - LRU cache: evicts least recently used models when limit reached
    - Thread-safe: uses locks for concurrent access
    - Fallback: returns training_required status if model not found
    """
    
    _instance = None
    _lock = threading.Lock()
    
    def __new__(cls):
        if cls._instance is None:
            with cls._lock:
                if cls._instance is None:
                    cls._instance = super().__new__(cls)
                    cls._instance._initialized = False
        return cls._instance
    
    def __init__(self):
        if self._initialized:
            return
        
        # LRU cache for loaded models
        self._model_cache: OrderedDict[str, Dict[str, Any]] = OrderedDict()
        self._metadata_cache: Dict[str, ModelMetadata] = {}
        self._discovery_errors: Dict[str, str] = {}
        self._load_errors: Dict[str, str] = {}
        self._artifact_warnings: Dict[str, List[str]] = {}
        self._cache_lock = threading.Lock()
        
        # Scan available models on startup
        self._scan_available_models()
        
        self._initialized = True
        logger.info(
            f"ModelRegistry initialized. Found {len(self._metadata_cache)} models "
            f"({len(self._discovery_errors)} discovery error(s))."
        )
    
    def _scan_available_models(self):
        """
        Scan model directories for available XGBoost artifacts.

        Supports both `.joblib` and existing `.joblib.bak` files without
        renaming or overwriting originals. If both exist for the same region,
        the canonical `.joblib` artifact takes precedence.
        """
        self._discovery_errors.clear()

        # Check both locations (backend/app/models first, then optional ml/outputs)
        for models_dir in [_MODELS_DIR, _ML_OUTPUTS_DIR]:
            if not models_dir.exists():
                continue

            # Collect candidates per region, keeping suffix priority (.joblib before .joblib.bak)
            for suffix in SUPPORTED_MODEL_SUFFIXES:
                candidates = sorted(models_dir.glob(f"xgboost_model*{suffix}"))
                for model_file in candidates:
                    if not model_file.is_file():
                        continue

                    region_code = extract_region_code(model_file.name)
                    if not region_code:
                        self._discovery_errors[str(model_file)] = (
                            f"Unrecognized model artifact filename: {model_file.name}"
                        )
                        logger.warning(
                            f"Skipping unrecognized model artifact filename: {model_file.name}"
                        )
                        continue

                    # Keep higher-priority artifact (earlier dir or .joblib over .joblib.bak)
                    if region_code in self._metadata_cache:
                        logger.debug(
                            f"Skipping duplicate artifact for {region_code}: {model_file.name} "
                            f"(using {self._metadata_cache[region_code].artifact_path})"
                        )
                        continue

                    try:
                        if model_file.stat().st_size == 0:
                            self._discovery_errors[region_code] = (
                                f"Model artifact file is empty: {model_file}"
                            )
                            logger.error(self._discovery_errors[region_code])
                            continue
                    except OSError as exc:
                        self._discovery_errors[region_code] = (
                            f"Cannot access model artifact {model_file}: {exc}"
                        )
                        logger.error(self._discovery_errors[region_code])
                        continue

                    is_default = region_code == DEFAULT_MODEL_REGION
                    config_path = (
                        models_dir / "training_config.json"
                        if is_default
                        else models_dir / f"training_config_{region_code}.json"
                    )

                    metadata: Optional[ModelMetadata] = None
                    if config_path.exists():
                        try:
                            with open(config_path, encoding="utf-8") as f:
                                config = json.load(f)
                            metadata = ModelMetadata.from_config(config, region_code)
                        except (OSError, json.JSONDecodeError, ValueError, TypeError) as exc:
                            self._discovery_errors[f"{region_code}:config"] = (
                                f"Invalid training config {config_path.name}: {exc}"
                            )
                            logger.warning(
                                f"Failed to parse {config_path}: {exc}; using default metadata"
                            )

                    if metadata is None:
                        metadata = ModelMetadata(
                            region_code=region_code,
                            timezone=REGION_TIMEZONES.get(region_code, "UTC"),
                        )

                    metadata.artifact_path = str(model_file)
                    self._metadata_cache[region_code] = metadata
                    logger.info(
                        f"Discovered model artifact for {region_code}: {model_file.name}"
                    )
    
    def get_model(self, region_code: str) -> Optional[Dict[str, Any]]:
        """
        Get model for region. Lazy loads if not in cache.
        
        Returns None if model not found (triggers training_required).
        """
        with self._cache_lock:
            # Check if already loaded
            if region_code in self._model_cache:
                # Move to end (most recently used)
                self._model_cache.move_to_end(region_code)
                return self._model_cache[region_code]
        
        # Not in cache, try to load
        return self._load_model(region_code)
    
    def _load_model(self, region_code: str) -> Optional[Dict[str, Any]]:
        """Load and validate model artifact from disk into cache."""
        metadata = self._metadata_cache.get(region_code)
        
        if not metadata or not metadata.artifact_path:
            logger.warning(f"No model found for region: {region_code}")
            return None
        
        model_path = Path(metadata.artifact_path)
        if not model_path.exists():
            err = f"Model file not found: {model_path}"
            self._load_errors[region_code] = err
            logger.error(err)
            return None
        
        try:
            logger.info(f"Loading model for region: {region_code} from {model_path.name}")
            model_data = joblib.load(model_path)

            validation_errors = validate_model_artifact(model_data, check_prediction=True)
            if validation_errors:
                err = "; ".join(validation_errors)
                self._load_errors[region_code] = err
                logger.error(
                    f"Model artifact validation failed for {region_code} ({model_path.name}): {err}"
                )
                return None

            warnings: List[str] = []
            zero_std_idx = inspect_zero_variance_features(model_data["feature_stds"])
            if zero_std_idx:
                msg = (
                    f"Zero standard deviation at feature indices {zero_std_idx}; "
                    "inference will zero-center these constant training features."
                )
                warnings.append(msg)
                logger.warning(f"Model {region_code}: {msg}")

            with self._cache_lock:
                # Evict LRU if cache full
                while len(self._model_cache) >= MAX_CACHED_MODELS:
                    evicted = self._model_cache.popitem(last=False)
                    logger.info(f"Evicted model from cache: {evicted[0]}")
                
                # Add to cache
                self._model_cache[region_code] = model_data
                self._load_errors.pop(region_code, None)
                if warnings:
                    self._artifact_warnings[region_code] = warnings
                else:
                    self._artifact_warnings.pop(region_code, None)
            
            logger.info(f"Model loaded and validated for region: {region_code}")
            return model_data
            
        except Exception as e:
            self._load_errors[region_code] = str(e)
            logger.error(f"Failed to load model for {region_code}: {e}")
            return None
    
    def get_metadata(self, region_code: str) -> Optional[ModelMetadata]:
        """Get metadata for a region's model"""
        return self._metadata_cache.get(region_code)
    
    def get_timezone(self, region_code: str) -> str:
        """Get timezone for a region"""
        metadata = self._metadata_cache.get(region_code)
        if metadata:
            return metadata.timezone
        return REGION_TIMEZONES.get(region_code, "UTC")
    
    def get_peak_hours(self, region_code: str) -> List[int]:
        """Get peak hours for a region"""
        if region_code == "SWISS_GRID":
            return REGION_PEAK_HOURS["SWISS_GRID"]
        return REGION_PEAK_HOURS["DEFAULT"]
    
    def is_model_available(self, region_code: str) -> bool:
        """Check if model is available for a region"""
        return region_code in self._metadata_cache
    
    def list_available_regions(self) -> List[str]:
        """List all regions with available models"""
        return list(self._metadata_cache.keys())
    
    def get_discovery_errors(self) -> Dict[str, str]:
        """Return any errors recorded while scanning model directories."""
        return dict(self._discovery_errors)

    def get_load_errors(self) -> Dict[str, str]:
        """Return any errors recorded while loading/validating model artifacts."""
        return dict(self._load_errors)

    def get_status(self, region_code: str) -> Dict[str, Any]:
        """Get status for a region's model"""
        metadata = self._metadata_cache.get(region_code)
        
        if not metadata:
            return {
                "status": "not_found",
                "region_code": region_code,
                "message": "No model found for this region. Training required.",
                "training_required": True,
                "artifact_path": None,
                "load_error": self._load_errors.get(region_code),
            }
        
        is_loaded = region_code in self._model_cache
        load_error = self._load_errors.get(region_code)
        if is_loaded:
            status = "loaded"
        elif load_error:
            status = "invalid"
        else:
            status = "available"
        
        return {
            "status": status,
            "region_code": region_code,
            "timezone": metadata.timezone,
            "trained_at": metadata.trained_at.isoformat() if metadata.trained_at else None,
            "capacity_scale": metadata.capacity_scale,
            "artifact_path": metadata.artifact_path,
            "is_default": region_code == DEFAULT_MODEL_REGION,
            "is_backup_filename": bool(
                metadata.artifact_path and metadata.artifact_path.endswith(".bak")
            ),
            "metrics": metadata.metrics,
            "is_cached": is_loaded,
            "training_required": False,
            "load_error": load_error,
            "warnings": list(self._artifact_warnings.get(region_code, [])),
        }
    
    def clear_cache(self, region_code: Optional[str] = None):
        """Clear model cache (for testing or memory management)"""
        with self._cache_lock:
            if region_code:
                self._model_cache.pop(region_code, None)
            else:
                self._model_cache.clear()
    
    def register_model(
        self,
        region_code: str,
        model_path: str,
        config: Dict[str, Any]
    ):
        """Validate and register a newly trained model artifact."""
        path = Path(model_path)
        if not path.exists() or not path.is_file():
            raise ValueError(f"Model artifact file does not exist: {model_path}")

        model_data = joblib.load(path)
        validation_errors = validate_model_artifact(model_data, check_prediction=True)
        if validation_errors:
            err = "; ".join(validation_errors)
            self._load_errors[region_code] = err
            raise ValueError(f"Refusing to register invalid model for {region_code}: {err}")

        metadata = ModelMetadata.from_config(config, region_code)
        metadata.artifact_path = str(path)
        
        with self._cache_lock:
            self._metadata_cache[region_code] = metadata
            self._load_errors.pop(region_code, None)
            # Clear from cache to force reload
            self._model_cache.pop(region_code, None)
        
        logger.info(f"Registered new model for region: {region_code}")


# =============================================================================
# GLOBAL REGISTRY INSTANCE
# =============================================================================

_registry = None

def get_model_registry() -> ModelRegistry:
    """Get or create model registry singleton"""
    global _registry
    if _registry is None:
        _registry = ModelRegistry()
    return _registry


def reset_model_registry() -> None:
    """Reset the global registry singleton (intended for tests)."""
    global _registry
    _registry = None
    ModelRegistry._instance = None
