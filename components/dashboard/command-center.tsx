"use client"

import { useState, useEffect, useCallback } from "react"
import {
  Activity,
  Zap,
  AlertTriangle,
  Cpu,
  Globe,
  ArrowRight,
  Signal,
  RefreshCw,
  Cloud,
  Database,
  AlertCircle,
} from "lucide-react"
import {
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
} from "recharts"
import { cn } from "@/lib/utils"
import { api } from "@/lib/api/client"
import { useNavigationStore } from "@/lib/store/navigation-store"

interface GridStatusPayload {
  frequency_hz?: number
  total_load_mw?: number
  current_load_mw?: number
  load_mw?: number
  renewable_generation_mw?: number
  solar_generation_mw?: number
  wind_generation_mw?: number
  hydro_generation_mw?: number
  nuclear_generation_mw?: number
  net_load_mw?: number
  generation_mw?: number
  total_generation_mw?: number
  reserve_margin_mw?: number
  reserve_margin_pct?: number
  imbalance_mw?: number
  source?: string
  data_source?: string
  timestamp?: string
}

interface ReserveTier {
  required_mw?: number
  available_mw?: number
  status?: string
}

interface ReservesPayload {
  primary_mw?: number
  secondary_mw?: number
  tertiary_mw?: number
  primary_reserve?: ReserveTier
  secondary_reserve?: ReserveTier
  tertiary_reserve?: ReserveTier
  total_mw?: number
}

interface UncertaintyPayload {
  risk_level?: string
  confidence_score?: number
  forecast_error_mw?: number
  overall?: { risk_level?: string; confidence?: number }
  solar?: { risk_level?: string; confidence?: number }
  wind?: { risk_level?: string; confidence?: number }
}

interface WeatherPayload {
  temperature: number
  humidity: number
  windSpeed: number
  cloudCover: number
  condition: string
  fetchedAt: string
  source: "openweather" | "simulated_fallback"
  isSimulated: boolean
  warning?: string
}

interface BackendHealthPayload {
  status: string
  backend: string
  health?: {
    model_loaded?: boolean
    database_connected?: boolean | null
    forecast_inference_available?: boolean
    degraded_reasons?: string[]
  } | null
}

// Explicitly labelled static illustration curve (used ONLY when no real series exists)
const ILLUSTRATIVE_SIMULATED_PROFILE = Array.from({ length: 24 }, (_, i) => {
  const base = 11500 + Math.sin(((i - 6) / 24) * 2 * Math.PI) * 1800
  return {
    time: `${String(i).padStart(2, "0")}:00`,
    simulated_load: Math.round(base),
  }
})

export function CommandCenter() {
  const { setActiveTab } = useNavigationStore()
  const [loading, setLoading] = useState(true)
  const [backendHealth, setBackendHealth] = useState<BackendHealthPayload | null>(null)
  const [gridStatus, setGridStatus] = useState<GridStatusPayload | null>(null)
  const [reserves, setReserves] = useState<ReservesPayload | null>(null)
  const [uncertainty, setUncertainty] = useState<UncertaintyPayload | null>(null)
  const [weather, setWeather] = useState<WeatherPayload | null>(null)
  const [weatherError, setWeatherError] = useState<string | null>(null)
  const [gridError, setGridError] = useState<string | null>(null)
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null)

  const refreshAll = useCallback(async () => {
    setLoading(true)
    setGridError(null)
    setWeatherError(null)

    const [healthRes, statusRes, reservesRes, uncertRes, weatherRes] = await Promise.allSettled([
      fetch("/api/forecast").then((r) => r.json()),
      api.grid.status() as Promise<GridStatusPayload>,
      api.grid.reserves() as Promise<ReservesPayload>,
      api.grid.uncertainty() as Promise<UncertaintyPayload>,
      fetch("/api/weather?lat=13.0827&lon=80.2707").then(async (r) => {
        const body = await r.json()
        if (!r.ok) throw new Error(body?.message || `Weather error (${r.status})`)
        return body as WeatherPayload
      }),
    ])

    if (healthRes.status === "fulfilled") {
      setBackendHealth(healthRes.value)
    } else {
      setBackendHealth({ status: "unavailable", backend: "unavailable", health: null })
    }

    if (statusRes.status === "fulfilled") {
      setGridStatus(statusRes.value)
    } else {
      setGridStatus(null)
      setGridError(
        statusRes.reason instanceof Error
          ? statusRes.reason.message
          : "Grid status endpoint unavailable."
      )
    }

    if (reservesRes.status === "fulfilled") setReserves(reservesRes.value)
    else setReserves(null)

    if (uncertRes.status === "fulfilled") setUncertainty(uncertRes.value)
    else setUncertainty(null)

    if (weatherRes.status === "fulfilled") {
      setWeather(weatherRes.value)
    } else {
      setWeather(null)
      setWeatherError(
        weatherRes.reason instanceof Error
          ? weatherRes.reason.message
          : "Weather unavailable."
      )
    }

    setLastSyncedAt(new Date().toISOString())
    setLoading(false)
  }, [])

  useEffect(() => {
    refreshAll()
  }, [refreshAll])

  const loadMw = gridStatus?.total_load_mw ?? gridStatus?.current_load_mw ?? gridStatus?.load_mw ?? null
  const freqHz = gridStatus?.frequency_hz ?? null
  const summedGen =
    gridStatus &&
    (gridStatus.solar_generation_mw !== undefined ||
      gridStatus.wind_generation_mw !== undefined ||
      gridStatus.hydro_generation_mw !== undefined ||
      gridStatus.nuclear_generation_mw !== undefined)
      ? (gridStatus.solar_generation_mw ?? 0) +
        (gridStatus.wind_generation_mw ?? 0) +
        (gridStatus.hydro_generation_mw ?? 0) +
        (gridStatus.nuclear_generation_mw ?? 0)
      : null
  const genMw = gridStatus?.total_generation_mw ?? gridStatus?.generation_mw ?? summedGen
  const imbalanceMw =
    gridStatus?.imbalance_mw ??
    gridStatus?.net_load_mw ??
    (loadMw !== null && genMw !== null ? genMw - loadMw : null)
  const primaryReserveMw = reserves?.primary_reserve?.available_mw ?? reserves?.primary_mw ?? null
  const secondaryReserveMw = reserves?.secondary_reserve?.available_mw ?? reserves?.secondary_mw ?? null
  const tertiaryReserveMw = reserves?.tertiary_reserve?.available_mw ?? reserves?.tertiary_mw ?? null
  const overallRiskLevel = uncertainty?.overall?.risk_level ?? uncertainty?.risk_level ?? null

  return (
    <div className="space-y-6 animate-fade-in p-1">
      {/* Honest Demo / Telemetry Notice Banner */}
      <div className="p-3 border border-(--accent-warning) bg-(--accent-warning)/10 flex flex-wrap items-center justify-between gap-2 text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
        <div className="flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-(--accent-warning) shrink-0" />
          <span>
            NO LIVE SCADA OR INDIAN GRID FEED — Grid load, frequency, reserves, and chart curve below are SIMULATED backend/demo values.
          </span>
        </div>
        <button
          onClick={refreshAll}
          disabled={loading}
          className="px-3 py-1 border border-(--border-default) bg-(--surface-elevated) hover:border-(--accent-primary) flex items-center gap-1.5"
        >
          <RefreshCw className={cn("w-3 h-3", loading && "animate-spin")} />
          REFRESH
        </button>
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-(--border-default) pb-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 border border-(--accent-primary) flex items-center justify-center bg-(--accent-primary)/5">
            <Signal className="w-6 h-6 text-(--accent-primary)" />
          </div>
          <div>
            <h1 className="text-[11px] font-black uppercase tracking-[0.2em] text-(--text-primary) flex items-center gap-2">
              COMMAND_CENTER //{" "}
              <span
                className={cn(
                  backendHealth?.backend === "healthy"
                    ? "text-(--grid-nominal)"
                    : backendHealth?.backend === "degraded"
                      ? "text-(--accent-warning)"
                      : "text-(--grid-critical)"
                )}
              >
                API_{(backendHealth?.backend || "CHECKING").toUpperCase()}
              </span>
            </h1>
            <div className="flex flex-wrap items-center gap-4 text-[9px] font-black text-(--text-muted) uppercase mt-1 tracking-widest">
              <span className="flex items-center gap-1.5">
                <Globe className="w-3 h-3" /> SOUTH_TN_TNEB
              </span>
              <span>
                LAST_SYNC: {lastSyncedAt ? lastSyncedAt.split("T")[1].split(".")[0] + " UTC" : "—"}
              </span>
            </div>
          </div>
        </div>

        <div className="glass-panel border border-(--border-default) px-5 py-2 flex flex-col items-end justify-center">
          <span className="text-[8px] font-black text-(--text-muted) uppercase tracking-widest">
            GRID_FREQUENCY (SIMULATED)
          </span>
          <span className="text-lg font-black data-mono tracking-widest text-(--text-primary)">
            {freqHz !== null ? `${Number(freqHz).toFixed(2)}` : "—"}{" "}
            <span className="text-[10px] font-normal opacity-50">Hz</span>
          </span>
        </div>
      </div>

      {/* Primary Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Sidebar Diagnostics */}
        <div className="lg:col-span-3 space-y-5">
          {/* Real Backend Health Card */}
          <section className="glass-panel border border-(--border-default) p-5 space-y-3">
            <div className="flex items-center gap-2 border-b border-(--border-default) pb-2.5">
              <Cpu className="w-4 h-4 text-(--accent-primary)" />
              <h3 className="text-[9px] font-black text-(--text-primary) uppercase tracking-widest">
                Backend_Health (Real)
              </h3>
            </div>
            <div className="space-y-2 text-[9px] font-black uppercase tracking-widest">
              <div className="flex justify-between">
                <span className="text-(--text-muted)">API</span>
                <span className={backendHealth?.backend === "unavailable" ? "text-(--grid-critical)" : "text-(--grid-nominal)"}>
                  {backendHealth?.backend === "unavailable" ? "OFFLINE" : "ONLINE"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-(--text-muted)">ML Model</span>
                <span className={backendHealth?.health?.model_loaded ? "text-(--grid-nominal)" : "text-(--accent-warning)"}>
                  {backendHealth?.health?.model_loaded ? "LOADED" : "UNVERIFIED"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-(--text-muted)">Database</span>
                <span className={backendHealth?.health?.database_connected === false ? "text-(--accent-warning)" : "text-(--text-primary)"}>
                  {backendHealth?.health?.database_connected === false
                    ? "MOCK / OFF"
                    : backendHealth?.health?.database_connected === null
                      ? "CONFIGURED"
                      : "—"}
                </span>
              </div>
            </div>
            <button
              onClick={() => setActiveTab("dashboard")}
              className="w-full py-2.5 bg-(--accent-primary) text-(--text-inverted) text-[9px] font-black uppercase tracking-widest hover:opacity-90 transition-all flex items-center justify-center gap-2"
            >
              UPLOAD CSV &amp; FORECAST <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </section>

          {/* Weather Card (Live vs Simulated Clearly Labeled) */}
          <section className="glass-panel border border-(--border-default) p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cloud className="w-4 h-4 text-(--accent-primary)" />
                <h3 className="text-[9px] font-black text-(--text-primary) uppercase tracking-widest">
                  Weather (Chennai)
                </h3>
              </div>
              {weather && (
                <span
                  className={cn(
                    "px-1.5 py-0.5 text-[7px] font-black uppercase border",
                    weather.isSimulated
                      ? "border-(--accent-warning) text-(--accent-warning)"
                      : "border-(--grid-nominal) text-(--grid-nominal)"
                  )}
                >
                  {weather.isSimulated ? "SIMULATED" : "OPENWEATHER"}
                </span>
              )}
            </div>
            {weatherError ? (
              <div className="text-[9px] font-black text-(--accent-danger) flex items-start gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{weatherError}</span>
              </div>
            ) : weather ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2.5 border border-(--border-default) bg-(--surface-elevated)">
                    <span className="text-[8px] font-black text-(--text-muted) uppercase">TEMP</span>
                    <p className="text-[11px] font-black text-(--text-primary) data-mono">
                      {weather.temperature}°C
                    </p>
                  </div>
                  <div className="p-2.5 border border-(--border-default) bg-(--surface-elevated)">
                    <span className="text-[8px] font-black text-(--text-muted) uppercase">CLOUD</span>
                    <p className="text-[11px] font-black text-(--text-primary) data-mono">
                      {weather.cloudCover}%
                    </p>
                  </div>
                  <div className="p-2.5 border border-(--border-default) bg-(--surface-elevated)">
                    <span className="text-[8px] font-black text-(--text-muted) uppercase">HUMID</span>
                    <p className="text-[11px] font-black text-(--text-primary) data-mono">
                      {weather.humidity}%
                    </p>
                  </div>
                  <div className="p-2.5 border border-(--border-default) bg-(--surface-elevated)">
                    <span className="text-[8px] font-black text-(--text-muted) uppercase">WIND</span>
                    <p className="text-[11px] font-black text-(--text-primary) data-mono">
                      {weather.windSpeed} m/s
                    </p>
                  </div>
                </div>
                {weather.warning && (
                  <p className="text-[8px] text-(--text-muted) font-bold leading-snug">
                    {weather.warning}
                  </p>
                )}
              </>
            ) : (
              <p className="text-[9px] text-(--text-muted) font-black uppercase">Loading weather...</p>
            )}
          </section>

          {/* Simulated Reserves Summary */}
          <section className="glass-panel border border-(--border-default) p-5 space-y-2 text-[9px] font-black uppercase tracking-widest">
            <div className="flex items-center justify-between border-b border-(--border-default) pb-2">
              <span className="text-(--text-primary) flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-(--accent-warning)" /> Reserves
              </span>
              <span className="text-[7px] text-(--accent-warning)">SIMULATED</span>
            </div>
            <div className="flex justify-between">
              <span className="text-(--text-muted)">Primary</span>
              <span className="data-mono">{primaryReserveMw !== null ? `${primaryReserveMw} MW` : "—"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-(--text-muted)">Secondary</span>
              <span className="data-mono">{secondaryReserveMw !== null ? `${secondaryReserveMw} MW` : "—"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-(--text-muted)">Tertiary</span>
              <span className="data-mono">{tertiaryReserveMw !== null ? `${tertiaryReserveMw} MW` : "—"}</span>
            </div>
          </section>
        </div>

        {/* Main Simulated Grid Profile */}
        <div className="lg:col-span-9 space-y-6">
          <section className="glass-panel border border-(--border-default) p-6 h-[420px] flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-6">
              <div>
                <h2 className="text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
                  Illustrative Daily Load Curve (Simulated — Not Live Telemetry)
                </h2>
                <p className="text-[9px] font-black text-(--text-muted) uppercase mt-1">
                  For genuine 24h XGBoost predictions, use Dashboard → Upload CSV → Forecasts.
                </p>
              </div>
              <div className="text-right">
                <div className="flex items-center justify-end gap-2 text-(--text-primary)">
                  <span className="text-2xl data-mono font-black tracking-widest">
                    {loadMw !== null ? Math.round(loadMw).toLocaleString() : "—"}
                  </span>
                  <span className="text-[9px] font-black uppercase opacity-50">MW (SIM)</span>
                </div>
              </div>
            </div>

            {gridError && (
              <div className="mb-3 p-2 border border-(--accent-danger) bg-(--accent-danger)/10 text-[9px] font-black text-(--text-primary)">
                Backend grid endpoint unavailable: {gridError}
              </div>
            )}

            <div className="flex-1 min-h-0">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={ILLUSTRATIVE_SIMULATED_PROFILE}>
                  <defs>
                    <linearGradient id="colorSim" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--accent-primary)" stopOpacity={0.2} />
                      <stop offset="95%" stopColor="var(--accent-primary)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-default)" vertical={false} opacity={0.15} />
                  <XAxis dataKey="time" stroke="var(--text-muted)" fontSize={9} tickLine={false} axisLine={false} />
                  <YAxis stroke="var(--text-muted)" fontSize={9} tickLine={false} axisLine={false} tickFormatter={(v) => `${(v / 1000).toFixed(1)}k`} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--background)",
                      border: "1px solid var(--border-default)",
                      borderRadius: "0px",
                      fontSize: "9px",
                      fontFamily: "monospace",
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="simulated_load"
                    name="Simulated MW"
                    stroke="var(--accent-primary)"
                    strokeWidth={2}
                    strokeDasharray="4 4"
                    fill="url(#colorSim)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* Simulated Metrics Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="glass-panel border border-(--border-default) p-5">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-[9px] font-black text-(--text-muted) uppercase tracking-widest">
                  Generation (SIM)
                </h3>
                <Zap className="w-3.5 h-3.5 text-(--accent-primary)" />
              </div>
              <span className="text-xl data-mono font-black text-(--text-primary)">
                {genMw !== null ? `${Math.round(genMw).toLocaleString()} MW` : "—"}
              </span>
            </div>

            <div className="glass-panel border border-(--border-default) p-5">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-[9px] font-black text-(--text-muted) uppercase tracking-widest">
                  Risk Level (SIM)
                </h3>
                <Activity className="w-3.5 h-3.5 text-(--accent-warning)" />
              </div>
              <span className="text-xl data-mono font-black text-(--text-primary) uppercase">
                {overallRiskLevel ?? "—"}
              </span>
            </div>

            <div className="glass-panel border border-(--border-default) p-5">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-[9px] font-black text-(--text-muted) uppercase tracking-widest">
                  Imbalance (SIM)
                </h3>
                <AlertTriangle className="w-3.5 h-3.5 text-(--grid-warning)" />
              </div>
              <span className="text-xl data-mono font-black text-(--grid-warning)">
                {imbalanceMw !== null ? `${imbalanceMw >= 0 ? "+" : ""}${Math.round(imbalanceMw)} MW` : "—"}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
