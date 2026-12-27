import { NextRequest, NextResponse } from "next/server"

/**
 * Weather API Route
 *
 * Calls OpenWeatherMap when OPENWEATHERMAP_API_KEY (or OPENWEATHER_API_KEY) is set.
 * Clearly distinguishes live API weather (`source: "openweather"`, `isSimulated: false`)
 * from simulated fallback weather (`source: "simulated_fallback"`, `isSimulated: true`).
 */

interface WeatherResponse {
  temperature: number
  humidity: number
  windSpeed: number
  cloudCover: number
  condition: string
  icon: string
  fetchedAt: string
  source: "openweather" | "simulated_fallback"
  isSimulated: boolean
  warning?: string
}

function generateSimulatedWeather(lat: number): WeatherResponse {
  const isNorthern = lat > 30
  const baseTemp = isNorthern ? 15 : 29
  const tempVariation = Math.sin(Date.now() / 3600000) * 3

  return {
    temperature: Math.round((baseTemp + tempVariation) * 10) / 10,
    humidity: 62,
    windSpeed: 4.2,
    cloudCover: 35,
    condition: "Simulated weather",
    icon: "03d",
    fetchedAt: new Date().toISOString(),
    source: "simulated_fallback",
    isSimulated: true,
    warning: "OPENWEATHERMAP_API_KEY not configured — displaying simulated placeholder weather.",
  }
}

async function fetchRealWeather(
  lat: number,
  lon: number,
  apiKey: string
): Promise<WeatherResponse> {
  const url = `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lon}&appid=${apiKey}&units=metric`
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) })

  if (!response.ok) {
    throw new Error(`OpenWeatherMap API error: ${response.status}`)
  }

  const data = await response.json()
  return {
    temperature: Math.round(data.main.temp * 10) / 10,
    humidity: data.main.humidity,
    windSpeed: Math.round(data.wind.speed * 10) / 10,
    cloudCover: data.clouds.all,
    condition: data.weather[0]?.description || "Unknown",
    icon: data.weather[0]?.icon || "01d",
    fetchedAt: new Date().toISOString(),
    source: "openweather",
    isSimulated: false,
  }
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const lat = parseFloat(searchParams.get("lat") || "13.0827")
    const lon = parseFloat(searchParams.get("lon") || "80.2707")

    if (isNaN(lat) || isNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return NextResponse.json(
        { error: "Invalid latitude or longitude" },
        { status: 400 }
      )
    }

    const apiKey = process.env.OPENWEATHERMAP_API_KEY || process.env.OPENWEATHER_API_KEY

    if (apiKey) {
      try {
        const weather = await fetchRealWeather(lat, lon, apiKey)
        return NextResponse.json(weather)
      } catch (upstreamErr) {
        console.error("OpenWeather upstream error:", upstreamErr)
        return NextResponse.json(
          {
            error: "weather_upstream_unavailable",
            message: "OpenWeather API key is configured, but the upstream request failed.",
            isSimulated: false,
          },
          { status: 502 }
        )
      }
    }

    return NextResponse.json(generateSimulatedWeather(lat))
  } catch (error) {
    console.error("Weather API error:", error)
    return NextResponse.json(
      { error: "Failed to fetch weather data" },
      { status: 500 }
    )
  }
}
