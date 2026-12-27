"""
Powercast AI - External API Services
Weather (OpenWeather) and Indian Grid (POSOCO/NLDC) data with automatic
fallback to India-specific simulated data when APIs are not configured.

Grid data is modeled for the Southern Regional Grid (SRLDC) / Tamil Nadu (TNEB),
which is the primary deployment target.
"""

from typing import Optional, Dict, Any, List
from datetime import datetime, timedelta
from dataclasses import dataclass
import logging
import math
import httpx
import numpy as np

from app.core.config import settings

logger = logging.getLogger(__name__)


# =========================================
# Data Models
# =========================================


@dataclass
class WeatherData:
    """Weather data point"""

    timestamp: str
    temperature: float      # Celsius
    humidity: float         # Percentage
    wind_speed: float       # m/s
    wind_direction: float   # Degrees
    cloud_cover: float      # Percentage
    pressure: float         # hPa
    irradiance: float       # W/m² (solar radiation)
    precipitation: float    # mm

    def to_dict(self) -> Dict[str, Any]:
        return {
            "timestamp": self.timestamp,
            "temperature": self.temperature,
            "humidity": self.humidity,
            "wind_speed": self.wind_speed,
            "wind_direction": self.wind_direction,
            "cloud_cover": self.cloud_cover,
            "pressure": self.pressure,
            "irradiance": self.irradiance,
            "precipitation": self.precipitation,
        }


@dataclass
class GridPriceData:
    """Indian electricity tariff/rate data (INR/kWh or IEX price in INR/MWh)"""

    timestamp: str
    price: float        # INR/MWh (IEX Market Clearing Price)
    currency: str       # "INR"
    area: str           # e.g. "SOUTH", "TN"

    def to_dict(self) -> Dict[str, Any]:
        return {
            "timestamp": self.timestamp,
            "price": self.price,
            "currency": self.currency,
            "area": self.area,
        }


# =========================================
# Weather API Service
# =========================================


class WeatherService:
    """
    OpenWeather API with deterministic fallback to simulated data.
    Defaults are set to Chennai/Tamil Nadu coordinates.
    """

    # Default coords: Chennai (Tamil Nadu HQ / TNEB HQ)
    DEFAULT_LAT = 13.0827
    DEFAULT_LON = 80.2707

    def __init__(self):
        self.api_key = settings.openweather_api_key
        self.base_url = settings.openweather_base_url
        self.use_real_api = settings.use_real_weather_api

    async def get_current_weather(self, lat: float, lon: float) -> Dict[str, Any]:
        """Get current weather for a location"""
        if self.use_real_api and self.api_key:
            return await self._fetch_real_weather(lat, lon)
        return self._generate_deterministic_weather(lat, lon)

    async def get_weather_forecast(
        self, lat: float, lon: float, hours: int = 48
    ) -> List[Dict[str, Any]]:
        """Get weather forecast for a location"""
        if self.use_real_api and self.api_key:
            return await self._fetch_real_forecast(lat, lon, hours)
        return self._generate_deterministic_forecast(lat, lon, hours)

    async def _fetch_real_weather(self, lat: float, lon: float) -> Dict[str, Any]:
        """Fetch real weather data from OpenWeather API"""
        try:
            async with httpx.AsyncClient() as client:
                response = await client.get(
                    f"{self.base_url}/onecall",
                    params={
                        "lat": lat,
                        "lon": lon,
                        "appid": self.api_key,
                        "units": "metric",
                        "exclude": "minutely,alerts",
                    },
                    timeout=10.0,
                )
                response.raise_for_status()
                data = response.json()
                current = data.get("current", {})

                return WeatherData(
                    timestamp=datetime.utcnow().isoformat(),
                    temperature=current.get("temp", 30.0),
                    humidity=current.get("humidity", 70.0),
                    wind_speed=current.get("wind_speed", 5.0),
                    wind_direction=current.get("wind_deg", 180),
                    cloud_cover=current.get("clouds", 30.0),
                    pressure=current.get("pressure", 1008.0),
                    irradiance=current.get("uvi", 7.0) * 100,
                    precipitation=current.get("rain", {}).get("1h", 0.0),
                ).to_dict()

        except Exception as e:
            logger.warning(f"OpenWeather API error: {e}. Falling back to simulated data.")
            return self._generate_deterministic_weather(lat, lon)

    async def _fetch_real_forecast(
        self, lat: float, lon: float, hours: int
    ) -> List[Dict[str, Any]]:
        """Fetch real forecast from OpenWeather API"""
        try:
            async with httpx.AsyncClient() as client:
                response = await client.get(
                    f"{self.base_url}/onecall",
                    params={
                        "lat": lat,
                        "lon": lon,
                        "appid": self.api_key,
                        "units": "metric",
                        "exclude": "minutely,alerts",
                    },
                    timeout=10.0,
                )
                response.raise_for_status()
                data = response.json()
                hourly = data.get("hourly", [])[:hours]

                return [
                    WeatherData(
                        timestamp=datetime.utcfromtimestamp(h.get("dt", 0)).isoformat(),
                        temperature=h.get("temp", 30.0),
                        humidity=h.get("humidity", 70.0),
                        wind_speed=h.get("wind_speed", 5.0),
                        wind_direction=h.get("wind_deg", 180),
                        cloud_cover=h.get("clouds", 30.0),
                        pressure=h.get("pressure", 1008.0),
                        irradiance=h.get("uvi", 7.0) * 100,
                        precipitation=h.get("rain", {}).get("1h", 0.0),
                    ).to_dict()
                    for h in hourly
                ]

        except Exception as e:
            logger.warning(f"OpenWeather forecast error: {e}. Falling back to simulated data.")
            return self._generate_deterministic_forecast(lat, lon, hours)

    def _generate_deterministic_weather(self, lat: float, lon: float) -> Dict[str, Any]:
        """
        Generate realistic, deterministic weather data for Tamil Nadu / South India.
        Seeded by the current hour so results are stable within the same hour.
        """
        now = datetime.now()
        hour = now.hour
        month = now.month

        # Seed RNG by (lat, lon, hour, day, month) for determinism
        seed = int(abs(lat * 100) + abs(lon * 100) + hour * 1000 + now.day + month * 100)
        rng = np.random.default_rng(seed=seed)

        # Tamil Nadu temperature profile — hot tropical climate
        # Peak in April-May, relatively cooler Dec-Jan
        month_base_temp = {
            1: 26, 2: 28, 3: 31, 4: 34, 5: 36,
            6: 34, 7: 33, 8: 33, 9: 32, 10: 30,
            11: 28, 12: 26
        }.get(month, 30)

        # Daily temperature cycle — peak at 2-3 PM
        temp_cycle = 5 * math.sin((hour - 5) * math.pi / 12) if 5 <= hour <= 21 else -3
        temperature = month_base_temp + temp_cycle + float(rng.uniform(-1.5, 1.5))

        # Monsoon cloud cover: high Jun-Sep (SW monsoon) and Oct-Nov (NE monsoon)
        monsoon = 6 <= month <= 9 or 10 <= month <= 11
        base_cloud = 65 if monsoon else 30
        cloud_cover = float(np.clip(rng.normal(base_cloud, 15), 0, 100))

        # Solar irradiance — peaks at noon, blocked by clouds
        if 6 <= hour <= 18:
            max_irr = 1100 * (1 - cloud_cover / 100)
            irradiance = max_irr * math.sin((hour - 6) * math.pi / 12)
        else:
            irradiance = 0.0

        # Tamil Nadu wind — strong SW monsoon wind from Gulf of Mannar
        wind_base = 7.0 if monsoon else 4.0
        wind_speed = float(np.clip(rng.normal(wind_base, 2.0), 0, 20))

        # High humidity in TN
        humidity = float(np.clip(rng.normal(75 if monsoon else 55, 10), 30, 98))

        return WeatherData(
            timestamp=now.isoformat(),
            temperature=round(temperature, 1),
            humidity=round(humidity, 1),
            wind_speed=round(wind_speed, 1),
            wind_direction=round(float(rng.uniform(180, 270)), 0),  # SW monsoon wind
            cloud_cover=round(cloud_cover, 1),
            pressure=round(float(rng.uniform(1004, 1014)), 1),
            irradiance=round(max(0, irradiance), 1),
            precipitation=round(
                float(rng.uniform(0, 5)) if cloud_cover > 70 else 0.0, 1
            ),
        ).to_dict()

    def _generate_deterministic_forecast(
        self, lat: float, lon: float, hours: int
    ) -> List[Dict[str, Any]]:
        """Generate deterministic weather forecast for Tamil Nadu"""
        now = datetime.now()
        forecasts = []
        month = now.month

        month_base_temp = {
            1: 26, 2: 28, 3: 31, 4: 34, 5: 36,
            6: 34, 7: 33, 8: 33, 9: 32, 10: 30,
            11: 28, 12: 26
        }.get(month, 30)

        monsoon = 6 <= month <= 9 or 10 <= month <= 11

        for i in range(hours):
            forecast_time = now + timedelta(hours=i)
            hour = forecast_time.hour

            # Use a stable seed per forecast slot
            seed = int(
                abs(lat * 100) + abs(lon * 100) +
                hour * 1000 + forecast_time.day + month * 100 + i
            )
            rng = np.random.default_rng(seed=seed)

            temp_cycle = 5 * math.sin((hour - 5) * math.pi / 12) if 5 <= hour <= 21 else -3
            temperature = month_base_temp + temp_cycle + float(rng.uniform(-1, 1))

            base_cloud = 65 if monsoon else 30
            cloud_cover = float(np.clip(rng.normal(base_cloud, 15), 0, 100))

            if 6 <= hour <= 18:
                max_irr = 1100 * (1 - cloud_cover / 100)
                irradiance = max_irr * math.sin((hour - 6) * math.pi / 12)
            else:
                irradiance = 0.0

            wind_base = 7.0 if monsoon else 4.0
            wind_speed = float(np.clip(rng.normal(wind_base, 2.0), 0, 20))
            humidity = float(np.clip(rng.normal(75 if monsoon else 55, 10), 30, 98))

            forecasts.append(
                WeatherData(
                    timestamp=forecast_time.isoformat(),
                    temperature=round(temperature, 1),
                    humidity=round(humidity, 1),
                    wind_speed=round(wind_speed, 1),
                    wind_direction=round(float(rng.uniform(180, 270)), 0),
                    cloud_cover=round(cloud_cover, 1),
                    pressure=round(float(rng.uniform(1004, 1014)), 1),
                    irradiance=round(max(0, irradiance), 1),
                    precipitation=round(
                        float(rng.uniform(0, 5)) if cloud_cover > 70 else 0.0, 1
                    ),
                ).to_dict()
            )

        return forecasts


# =========================================
# India Grid Service (POSOCO / IEX / SRLDC)
# =========================================


class GridService:
    """
    Indian Grid data service for Southern Region / Tamil Nadu.

    Data sources for real integration (not yet configured):
      - POSOCO / NLDC Real-time Dashboard: https://www.nldc.in
      - SRLDC (Southern Regional Load Dispatch Centre): https://srldc.in
      - IEX (Indian Energy Exchange): https://iexindia.com
      - SLDC Tamil Nadu: https://www.tantransco.gov.in

    Currently uses deterministic simulated data that follows real Indian
    grid patterns (daily load curve, seasonal wind, etc.)
    """

    def __init__(self):
        # Future: set INDIA_GRID_API_KEY and INDIA_GRID_BASE_URL in backend/.env
        self.api_key = getattr(settings, "india_grid_api_key", None)
        self.use_real_api = bool(self.api_key)

        # Reference areas for Southern Grid
        self.areas = {
            "TN": "Tamil Nadu (TNEB)",
            "AP": "Andhra Pradesh (APSPDCL/APEPDCL)",
            "KA": "Karnataka (BESCOM/ESCOMS)",
            "KL": "Kerala (KSEB)",
            "TS": "Telangana (TSSPDCL/TSNPDCL)",
            "SOUTH": "Southern Regional Grid (SRLDC)",
        }

    async def get_day_ahead_prices(
        self, area: str = "TN", hours: int = 24
    ) -> List[Dict[str, Any]]:
        """Get IEX day-ahead market prices (INR/MWh)"""
        if self.use_real_api:
            return await self._fetch_real_iex_prices(area, hours)
        return self._generate_india_mock_prices(area, hours)

    async def get_grid_load(self, area: str = "TN") -> Dict[str, Any]:
        """Get current grid load for specified Indian region"""
        if self.use_real_api:
            return await self._fetch_real_srldc_load(area)
        return self._generate_india_mock_load(area)

    async def _fetch_real_iex_prices(self, area: str, hours: int) -> List[Dict[str, Any]]:
        """
        Fetch real IEX (Indian Energy Exchange) day-ahead prices.
        IEX API: https://iexindia.com (requires registration)
        """
        try:
            # IEX API implementation placeholder
            # In production: use IEX REST API with API key
            logger.info("IEX API not configured — using simulated Indian grid prices.")
            return self._generate_india_mock_prices(area, hours)
        except Exception as e:
            logger.warning(f"IEX API error: {e}. Falling back to simulated data.")
            return self._generate_india_mock_prices(area, hours)

    async def _fetch_real_srldc_load(self, area: str) -> Dict[str, Any]:
        """
        Fetch real load data from SRLDC / NLDC dashboard.
        NLDC API: https://www.nldc.in (public real-time data)
        """
        try:
            # NLDC/SRLDC real-time data integration placeholder
            logger.info("SRLDC API not configured — using simulated Southern Grid data.")
            return self._generate_india_mock_load(area)
        except Exception as e:
            logger.warning(f"SRLDC API error: {e}. Falling back to simulated data.")
            return self._generate_india_mock_load(area)

    def _generate_india_mock_prices(self, area: str, hours: int) -> List[Dict[str, Any]]:
        """
        Generate realistic IEX Market Clearing Price (MCP) data.
        Typical range: INR 2,500–8,000/MWh (₹2.5–8.0/kWh)
        Peak: morning 9–11 AM and evening 6–9 PM
        """
        now = datetime.now()
        prices = []

        # Tamil Nadu base IEX price varies by season
        month = now.month
        monsoon = 6 <= month <= 9
        base_price = 3500 if monsoon else 4500  # INR/MWh

        for i in range(hours):
            price_time = now + timedelta(hours=i)
            hour = price_time.hour

            # India-specific peak pricing pattern
            if 9 <= hour <= 11:
                # Morning industrial peak
                multiplier = 1.4
            elif 18 <= hour <= 21:
                # Evening domestic peak — highest demand
                multiplier = 1.8
            elif 22 <= hour or hour <= 5:
                # Night off-peak
                multiplier = 0.6
            elif 12 <= hour <= 16:
                # Afternoon — solar surplus reduces price
                multiplier = 0.85
            else:
                multiplier = 1.0

            # Stable per-hour variation using deterministic seed
            seed = int(price_time.timestamp()) // 3600
            rng = np.random.default_rng(seed=seed)
            noise = float(rng.uniform(-200, 200))
            price = base_price * multiplier + noise

            prices.append(
                GridPriceData(
                    timestamp=price_time.isoformat(),
                    price=round(max(1000, price), 0),  # Floor at ₹1000/MWh
                    currency="INR",
                    area=area,
                ).to_dict()
            )

        return prices

    def _generate_india_mock_load(self, area: str) -> Dict[str, Any]:
        """
        Generate realistic Southern Grid / TNEB load data.
        Tamil Nadu typical demand: 7,000–16,000 MW
        """
        now = datetime.now()
        hour = now.hour
        month = now.month

        # Seasonal base demand adjustment
        if 3 <= month <= 5:  # Summer — AC load surge
            base_load = 14000
        elif 6 <= month <= 9:  # SW Monsoon — reduced AC, high wind gen
            base_load = 11000
        elif 10 <= month <= 11:  # NE Monsoon
            base_load = 12000
        else:  # Winter — lowest demand in TN
            base_load = 10000

        # Time-of-day multiplier
        if 9 <= hour <= 11:
            multiplier = 1.15   # Industrial morning peak
        elif 18 <= hour <= 21:
            multiplier = 1.25   # Evening domestic peak
        elif hour < 6 or hour > 23:
            multiplier = 0.65   # Night trough
        elif 12 <= hour <= 16:
            multiplier = 1.05   # Afternoon shoulder
        else:
            multiplier = 1.0

        # Deterministic variation seeded per hour
        seed = int(now.timestamp()) // 3600
        rng = np.random.default_rng(seed=seed)
        noise_factor = float(rng.uniform(0.97, 1.03))

        current_load = base_load * multiplier * noise_factor

        # Tamil Nadu generation mix
        thermal_cap = 10500
        hydro_cap = 2800
        solar_cap = 5000
        wind_cap = 9700
        nuclear_cap = 2000

        is_daytime = 6 <= hour <= 18
        monsoon = 6 <= month <= 9

        solar_gen = (
            solar_cap * 0.75 * math.sin((hour - 6) * math.pi / 12)
            if is_daytime else 0
        )
        wind_gen = wind_cap * (0.55 if monsoon else 0.35) * float(rng.uniform(0.8, 1.2))
        nuclear_gen = nuclear_cap * 0.85
        hydro_gen = hydro_cap * float(rng.uniform(0.5, 0.9))
        renewable_gen = solar_gen + wind_gen + hydro_gen
        thermal_gen = max(0, current_load - renewable_gen - nuclear_gen)

        capacity = thermal_cap + hydro_cap + solar_cap + wind_cap + nuclear_cap

        return {
            "timestamp": now.isoformat(),
            "area": area,
            "area_name": self.areas.get(area, area),
            "current_load_mw": round(current_load),
            "capacity_mw": capacity,
            "utilization_pct": round((current_load / capacity) * 100, 1),
            "generation_mix": {
                "thermal_mw": round(thermal_gen),
                "solar_mw": round(max(0, solar_gen)),
                "wind_mw": round(wind_gen),
                "hydro_mw": round(hydro_gen),
                "nuclear_mw": round(nuclear_gen),
            },
            "renewable_pct": round((renewable_gen / current_load) * 100, 1),
            "import_export_mw": round(current_load - (thermal_gen + renewable_gen + nuclear_gen)),
            "frequency_hz": round(50.0 + float(rng.uniform(-0.12, 0.12)), 3),
            "grid": "Southern Regional Grid (SRLDC)",
        }


# =========================================
# Service Instances
# =========================================


def get_weather_service() -> WeatherService:
    """Get weather service instance"""
    return WeatherService()


def get_grid_service() -> GridService:
    """Get grid service instance"""
    return GridService()
