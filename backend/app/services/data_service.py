"""
Powercast AI - Data Service
Provides unified data access for grid status, forecasts, and ML inference.
Supports both real ML mode (with trained model) and mock mode (no model required).
"""

from datetime import datetime, timedelta
import random
import logging
from typing import Dict, List, Optional
import numpy as np
from .ml_inference import get_ml_service

logger = logging.getLogger(__name__)


class DataServiceSingleton:
    """
    Singleton service that combines data service and ML inference.
    Works in both real-data mode (Supabase + trained model) and
    mock mode (no external dependencies required).
    """

    _instance = None
    _initialized = False

    def __new__(cls):
        if cls._instance is None:
            cls._instance = super().__new__(cls)
        return cls._instance

    @classmethod
    def initialize(cls):
        """Initialize the data service"""
        if not cls._initialized:
            logger.info("Initializing Data Service...")
            cls._ml_service = get_ml_service()
            cls._initialized = True
            logger.info("✓ Data Service initialized")

    @classmethod
    def get_forecast(cls, target: str = "load", horizon_hours: int = 24) -> Dict:
        """
        Get forecast for specified target.

        Uses predict_from_history() which handles feature engineering internally.
        Falls back to mock forecast if no model or data is available.

        Args:
            target: 'load', 'solar', 'wind', or 'net_load'
            horizon_hours: Forecast horizon in hours

        Returns:
            Forecast dictionary with predictions and metadata
        """
        if not cls._initialized:
            cls.initialize()

        try:
            # Try to get real data from the store
            from .real_data_store import get_real_data_store
            data_store = get_real_data_store()

            # Use the default region if not specified
            default_region = "SOUTH_TN_TNEB"
            load_history = data_store.get_load_history(default_region, n_samples=672)

            if load_history and len(load_history) >= 96:
                # Use real data with ML model
                forecast = cls._ml_service.predict_from_history(load_history)
            else:
                # Fall back to mock forecast
                forecast = cls._get_mock_forecast(target, horizon_hours)

            # Limit to requested horizon
            n_intervals = horizon_hours * 4  # 15-min intervals
            if forecast.get("predictions"):
                forecast["predictions"] = forecast["predictions"][:n_intervals]
            if "metadata" in forecast:
                forecast["metadata"]["horizon_hours"] = horizon_hours

            return forecast

        except Exception as e:
            logger.warning(f"Falling back to mock forecast for {target}: {e}")
            return cls._get_mock_forecast(target, horizon_hours)

    @classmethod
    def get_grid_status(cls) -> Dict:
        """
        Get current grid status — India-specific (TNEB / Southern Region GRID).
        Values reflect Indian grid characteristics: 50 Hz, MW-scale Tamil Nadu.
        """
        now = datetime.now()
        hour = now.hour

        # Indian load profile: morning peak 9-11 AM, evening peak 6-9 PM
        is_morning_peak = 9 <= hour <= 11
        is_evening_peak = 18 <= hour <= 21
        is_night = hour < 6 or hour > 22
        is_daytime = 6 <= hour <= 18

        if is_morning_peak or is_evening_peak:
            base_load = random.randint(12000, 15000)
        elif is_night:
            base_load = random.randint(7000, 9000)
        else:
            base_load = random.randint(9000, 12000)

        thermal = random.randint(4000, 7000)
        hydro = random.randint(1000, 2500)
        solar = (
            random.randint(500, 3500) if is_daytime else random.randint(0, 50)
        )
        wind = random.randint(1000, 4000)  # Tamil Nadu has high wind capacity
        nuclear = random.randint(400, 900)  # Kudankulam Nuclear
        total_gen = thermal + hydro + solar + wind + nuclear
        net_import = base_load - total_gen

        # Frequency varies more in Indian grid
        freq = 50.0 + random.uniform(-0.15, 0.15)

        return {
            "timestamp": now.isoformat(),
            "total_load_mw": base_load,
            "generation": {
                "thermal_mw": thermal,
                "hydro_mw": hydro,
                "solar_mw": solar,
                "wind_mw": wind,
                "nuclear_mw": nuclear,
                "total_mw": total_gen,
            },
            "net_import_mw": net_import,
            "frequency_hz": round(freq, 3),
            "status": "normal" if abs(net_import) < 2000 else "stressed",
            "region": "Southern Region (TNEB)",
            "grid": "Southern Regional Grid",
        }

    @classmethod
    def get_assets(cls) -> Dict:
        """Get India/Tamil Nadu specific asset status and metrics"""
        now = datetime.now()
        is_daytime = 6 <= now.hour <= 18

        return {
            "thermal": {
                "name": "TNEB Thermal Plants",
                "capacity_mw": 10000,
                "current_output_mw": random.randint(5000, 8000),
                "availability": random.randint(72, 88),
                "status": "operational",
            },
            "hydro": {
                "name": "TNEB Hydro Stations",
                "capacity_mw": 2800,
                "current_output_mw": random.randint(1200, 2200),
                "availability": random.randint(80, 95),
                "status": "operational",
            },
            "solar": {
                "name": "Solar Power Plants",
                "capacity_mw": 5000,
                "current_output_mw": (
                    random.randint(800, 4000) if is_daytime else random.randint(0, 30)
                ),
                "availability": random.randint(75, 92),
                "status": "operational",
            },
            "wind": {
                "name": "Wind Power (Tamil Nadu)",
                "capacity_mw": 9700,
                "current_output_mw": random.randint(2000, 7500),
                "availability": random.randint(70, 90),
                "status": "operational",
            },
            "nuclear": {
                "name": "Kudankulam Nuclear Power",
                "capacity_mw": 2000,
                "current_output_mw": random.randint(800, 1900),
                "availability": random.randint(85, 98),
                "status": "operational",
            },
        }

    @classmethod
    def get_current_state(cls) -> Dict:
        """
        Get comprehensive current system state including patterns, metrics, and status.
        Used by the patterns API endpoint.
        """
        now = datetime.now()
        hour = now.hour

        # Detect the current operating pattern
        if 9 <= hour <= 11:
            active_pattern = "morning_peak"
            pattern_desc = "Morning industrial load surge"
        elif 18 <= hour <= 21:
            active_pattern = "evening_peak"
            pattern_desc = "Evening domestic demand peak"
        elif hour < 6 or hour > 22:
            active_pattern = "off_peak"
            pattern_desc = "Night off-peak valley"
        elif 6 <= hour <= 18:
            active_pattern = "solar_generation"
            pattern_desc = "Daytime solar injection period"
        else:
            active_pattern = "normal"
            pattern_desc = "Normal load period"

        patterns = [
            {
                "id": "PAT_MORNING_PEAK",
                "name": "Morning Industrial Peak",
                "description": "Load surge between 9–11 AM as industries begin operations.",
                "confidence": 0.93,
                "confidence_label": "High",
                "active": active_pattern == "morning_peak",
                "times_applied": 187,
                "success_rate": 0.91,
                "created_at": "2024-01-15T09:00:00Z",
            },
            {
                "id": "PAT_EVENING_PEAK",
                "name": "Evening Domestic Peak",
                "description": "Demand spike 6–9 PM driven by domestic AC and lighting load.",
                "confidence": 0.95,
                "confidence_label": "High",
                "active": active_pattern == "evening_peak",
                "times_applied": 215,
                "success_rate": 0.94,
                "created_at": "2024-01-15T18:00:00Z",
            },
            {
                "id": "PAT_SOLAR_GEN",
                "name": "Solar Generation Ramp",
                "description": "Solar output ramps 7 AM–1 PM, reducing grid import needs.",
                "confidence": 0.88,
                "confidence_label": "High",
                "active": active_pattern == "solar_generation",
                "times_applied": 312,
                "success_rate": 0.87,
                "created_at": "2024-02-01T07:00:00Z",
            },
            {
                "id": "PAT_WIND_SEASON",
                "name": "Seasonal Wind Pattern",
                "description": "High wind generation June–September during SW monsoon.",
                "confidence": 0.81,
                "confidence_label": "Medium",
                "active": 6 <= now.month <= 9,
                "times_applied": 98,
                "success_rate": 0.83,
                "created_at": "2024-06-01T00:00:00Z",
            },
            {
                "id": "PAT_SUMMER_HEAT",
                "name": "Summer Heatwave AC Load",
                "description": "March–May temperature spike drives AC demand surge.",
                "confidence": 0.87,
                "confidence_label": "High",
                "active": 3 <= now.month <= 5,
                "times_applied": 67,
                "success_rate": 0.89,
                "created_at": "2024-03-15T12:00:00Z",
            },
        ]

        return {
            "timestamp": now.isoformat(),
            "active_pattern": active_pattern,
            "active_pattern_description": pattern_desc,
            "patterns": patterns,
            "total_patterns": len(patterns),
            "active_count": sum(1 for p in patterns if p.get("active")),
            "system_status": "normal",
        }

    @classmethod
    def get_scenarios(cls, n_scenarios: int = 1000) -> Dict:
        """
        Generate Monte Carlo scenarios for stochastic optimization.

        Args:
            n_scenarios: Number of scenarios to generate (100–5000)

        Returns:
            Dict with scenario statistics and percentiles
        """
        now = datetime.now()
        horizon_intervals = 96  # 24h × 4 (15-min steps)

        # India-specific base load (Tamil Nadu ~12 GW average)
        base_load = 12000
        std_dev = 1200

        # Generate random scenario statistics
        rng = np.random.default_rng(seed=int(now.timestamp()) // 3600)  # Stable per hour
        scenario_draws = rng.normal(loc=base_load, scale=std_dev, size=n_scenarios)

        percentiles = {
            "p5": float(np.percentile(scenario_draws, 5)),
            "p10": float(np.percentile(scenario_draws, 10)),
            "p25": float(np.percentile(scenario_draws, 25)),
            "p50": float(np.percentile(scenario_draws, 50)),
            "p75": float(np.percentile(scenario_draws, 75)),
            "p90": float(np.percentile(scenario_draws, 90)),
            "p95": float(np.percentile(scenario_draws, 95)),
        }

        return {
            "generated_at": now.isoformat(),
            "n_scenarios": n_scenarios,
            "horizon_intervals": horizon_intervals,
            "base_region": "SOUTH_TN_TNEB",
            "percentiles": percentiles,
            "statistics": {
                "mean": float(np.mean(scenario_draws)),
                "std": float(np.std(scenario_draws)),
                "min": float(np.min(scenario_draws)),
                "max": float(np.max(scenario_draws)),
            },
            "scenarios": {
                "baseline": {
                    "name": "Normal Demand",
                    "probability": 0.60,
                    "load_mw": percentiles["p50"],
                    "description": "Typical demand following historical pattern",
                },
                "high_demand": {
                    "name": "High Demand (Heatwave)",
                    "probability": 0.20,
                    "load_mw": base_load + 2500,
                    "description": "AC load surge during extreme heat (March–May)",
                },
                "low_demand": {
                    "name": "Low Demand (Holiday)",
                    "probability": 0.10,
                    "load_mw": base_load - 3000,
                    "description": "Festive / holiday demand reduction",
                },
                "renewable_surplus": {
                    "name": "Renewable Surplus",
                    "probability": 0.10,
                    "load_mw": base_load - 1500,
                    "description": "High wind + solar injection during monsoon",
                },
            },
        }

    @classmethod
    def get_accuracy_metrics(cls) -> Dict:
        """Get model accuracy metrics"""
        if not cls._initialized:
            cls.initialize()

        health = cls._ml_service.health_check() if cls._initialized else {}

        return {
            "period": "24h",
            "mape": health.get("test_mape", 2.49),
            "mae": health.get("test_mae", 323),
            "coverage_90": health.get("coverage_90", 91),
            "bias": -0.3,
            "region": "SOUTH_TN_TNEB",
            "last_updated": datetime.now().isoformat(),
        }

    @classmethod
    def _get_mock_forecast(cls, target: str, horizon_hours: int) -> Dict:
        """
        Generate India-aware mock forecast when ML model or data not available.
        Uses Tamil Nadu load profile with realistic daily shape.
        """
        now = datetime.now()

        # Tamil Nadu base load by target type
        base_loads = {
            "load": 12000,
            "solar": 2500,
            "wind": 4000,
            "net_load": 8000,
        }
        base_load = base_loads.get(target, 12000)

        predictions = []
        for i in range(horizon_hours * 4):
            timestamp = now + timedelta(minutes=15 * i)
            hour = timestamp.hour + timestamp.minute / 60

            # India-specific daily load shape
            if target == "load":
                # Twin peaks: morning 9-11 AM, evening 6-9 PM
                morning_peak = 2000 * np.exp(-0.5 * ((hour - 10) / 1.5) ** 2)
                evening_peak = 2500 * np.exp(-0.5 * ((hour - 19) / 1.5) ** 2)
                night_valley = -1500 * np.exp(-0.5 * ((hour - 3) / 2) ** 2)
                variation = morning_peak + evening_peak + night_valley
            elif target == "solar":
                # Solar: bell curve 7 AM to 6 PM, peak at 1 PM
                variation = (
                    base_load * np.exp(-0.5 * ((hour - 13) / 3) ** 2)
                    if 7 <= hour <= 18
                    else -base_load * 0.9
                )
            elif target == "wind":
                # Wind: higher at night and during monsoon season
                variation = 1000 * np.sin(2 * np.pi * hour / 24) + 500
            else:
                # Net load
                variation = 1000 * (0.5 + 0.5 * np.sin(2 * np.pi * (hour - 4) / 24))

            # Seed noise by timestamp for determinism
            seed_val = int(timestamp.timestamp()) % 1000000
            rng = np.random.default_rng(seed=seed_val)
            noise = rng.normal(0, base_load * 0.02)

            point = max(0.0, base_load + variation + noise)
            uncertainty = base_load * 0.05 * (1 + i / (horizon_hours * 4) * 0.5)

            predictions.append({
                "timestamp": timestamp.isoformat(),
                "point": round(float(point), 1),
                "q10": round(float(max(0, point - uncertainty * 1.5)), 1),
                "q90": round(float(point + uncertainty * 1.5), 1),
            })

        return {
            "predictions": predictions,
            "metadata": {
                "model_type": "mock",
                "horizon_hours": horizon_hours,
                "interval_minutes": 15,
                "plant_type": target,
                "region": "SOUTH_TN_TNEB",
                "generated_at": now.isoformat(),
                "confidence": 0.85,
                "warning": "Using mock data — upload CSV or train model for real forecasts",
            },
        }
