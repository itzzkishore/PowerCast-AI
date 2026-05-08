"use client"

import { useState, useMemo, useEffect, useCallback } from "react"
import { ForecastChart } from "@/components/charts"
import { 
  TrendingUp, 
  Download, 
  RefreshCw,
  Sun,
  Droplets,
  Atom,
  Flame,
  Wind,
  Zap,
  Activity,
  Clock,
  Target,
  AlertCircle,
  Timer,
  Pause,
  Play,
  Cloud,
  Thermometer,
  ChevronDown,
  FileSpreadsheet,
  FileText,
  Layers,
  Cpu
} from "lucide-react"
import { cn } from "@/lib/utils"
import { usePlantSessionStore, generateForecastFromCSV, calculateInferenceMetrics } from "@/lib/store/plant-session-store"
import type { PlantType } from "@/lib/types/plant"

const PLANT_ICONS: Record<PlantType, typeof Sun> = {
  solar: Sun, hydro: Droplets, nuclear: Atom, thermal: Flame, wind: Wind,
}

type HorizonCategory = "hours" | "days" | "weeks"

interface HorizonOption {
  value: number
  label: string
  category: HorizonCategory
}

const HORIZON_OPTIONS: HorizonOption[] = [
  { value: 6, label: "06H", category: "hours" },
  { value: 12, label: "12H", category: "hours" },
  { value: 24, label: "24H", category: "hours" },
  { value: 48, label: "48H", category: "hours" },
  { value: 72, label: "03D", category: "days" },
  { value: 168, label: "07D", category: "days" },
  { value: 336, label: "14D", category: "days" },
  { value: 672, label: "04W", category: "weeks" },
  { value: 1344, label: "08W", category: "weeks" },
  { value: 2016, label: "12W", category: "weeks" },
]

const AUTO_REFRESH_INTERVAL = 10 * 60

export function ForecastsTab() {
  const [hydrated, setHydrated] = useState(false)
  const [selectedHorizon, setSelectedHorizon] = useState(24)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState(true)
  const [countdown, setCountdown] = useState(AUTO_REFRESH_INTERVAL)
  const [showExportMenu, setShowExportMenu] = useState(false)

  const store = usePlantSessionStore()

  useEffect(() => {
    usePlantSessionStore.persist.rehydrate()
    setHydrated(true)
  }, [])

  const { 
    forecastInitialized, plantType, plantName, capacity,
    forecastData, inferenceMetrics, csvData, setForecastHorizon, initializeForecast,
    location, weatherData, setWeatherData
  } = store

  const PlantIcon = plantType ? PLANT_ICONS[plantType] : Zap

  const filteredForecastData = useMemo(() => {
    if (!forecastData) return []
    const pointsToShow = selectedHorizon * 4
    return forecastData.slice(0, Math.min(forecastData.length, pointsToShow))
  }, [forecastData, selectedHorizon])

  const displayMetrics = useMemo(() => {
    if (!filteredForecastData.length || !capacity) return inferenceMetrics
    return calculateInferenceMetrics(filteredForecastData, capacity)
  }, [filteredForecastData, capacity, inferenceMetrics])

  const handleHorizonChange = (hours: number) => {
    setSelectedHorizon(hours)
    setForecastHorizon(hours)
  }

  const handleRefresh = useCallback(async () => {
    if (!csvData || !capacity) return
    setIsRefreshing(true)
    await new Promise((resolve) => setTimeout(resolve, 800))
    const newForecast = generateForecastFromCSV(csvData, 2016)
    const newMetrics = calculateInferenceMetrics(newForecast, capacity)
    initializeForecast(newForecast, newMetrics)
    setIsRefreshing(false)
    setCountdown(AUTO_REFRESH_INTERVAL)
  }, [csvData, capacity, initializeForecast])

  useEffect(() => {
    if (!forecastInitialized || !autoRefreshEnabled) return
    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          handleRefresh()
          return AUTO_REFRESH_INTERVAL
        }
        return prev - 1
      })
    }, 1000)
    return () => clearInterval(timer)
  }, [forecastInitialized, autoRefreshEnabled, handleRefresh])

  const formatCountdown = (seconds: number) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  const handleExportCSV = () => {
    if (!filteredForecastData.length || !plantName) return
    const headers = "timestamp,output_mw,q10,q50,q90\n"
    const rows = filteredForecastData.map(row => 
      `${row.timestamp},${row.output_mw.toFixed(2)},${row.q10.toFixed(2)},${row.q50.toFixed(2)},${row.q90.toFixed(2)}`
    ).join("\n")
    const blob = new Blob([headers + rows], { type: "text/csv" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `${plantName.replace(/\s+/g, "_")}_forecast.csv`
    a.click()
    URL.revokeObjectURL(url)
    setShowExportMenu(false)
  }

  if (!hydrated) return null

  if (!forecastInitialized) {
    return (
      <div className="h-[70vh] flex flex-col items-center justify-center text-center">
        <div className="w-16 h-16 border border-(--border-default) flex items-center justify-center mb-6">
          <Layers className="w-8 h-8 text-(--text-muted)" />
        </div>
        <h2 className="text-[9px] font-black uppercase tracking-[0.1em] font-black text-(--text-primary) uppercase tracking-widest mb-2">NO_ACTIVE_TELEMETRY</h2>
        <p className="text-[10px] text-(--text-muted) max-w-sm uppercase font-black tracking-widest">
          Awaiting system initialization via the Dashboard controller.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-fade-in p-1">
      {/* Tab Header Row */}
      <div className="flex items-center justify-between border-b border-(--border-default) pb-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 border border-(--accent-primary) flex items-center justify-center">
            <PlantIcon className="w-6 h-6 text-(--accent-primary)" />
          </div>
          <div>
            <h2 className="text-[10px] font-black uppercase tracking-[0.2em] font-black text-(--text-primary) uppercase tracking-widest">
              {plantType?.toUpperCase()} // {capacity} MW_CAPACITY
            </h2>
            <p className="text-[10px] text-(--text-muted) font-black uppercase mt-0.5 tracking-tighter">
              NODE_ID: {plantName}
            </p>
          </div>
        </div>

        {/* Weather Data Overlay */}
        {weatherData && location && (
          <div className="hidden md:flex items-center gap-6 px-5 py-2 border border-(--border-default) bg-(--surface-elevated)">
            <div className="flex items-center gap-3">
              <div className="text-right">
                <p className="text-[10px] font-black text-(--text-primary) uppercase tracking-tighter">{location.name}</p>
                <p className="text-[8px] font-black text-(--text-muted) uppercase tracking-[0.2em]">{weatherData.condition}</p>
              </div>
              <Cloud className="w-5 h-5 text-(--accent-primary)" />
            </div>
            <div className="w-px h-8 bg-(--border-default)" />
            <div className="flex items-center gap-4">
               <div className="text-center">
                 <p className="text-[8px] font-black text-(--text-muted) uppercase">TEMP</p>
                 <p className="text-[10px] font-black text-(--text-primary) data-mono">{weatherData.temperature}°C</p>
               </div>
               <div className="text-center">
                 <p className="text-[8px] font-black text-(--text-muted) uppercase">HUMID</p>
                 <p className="text-[10px] font-black text-(--text-primary) data-mono">{weatherData.humidity}%</p>
               </div>
               <div className="text-center">
                 <p className="text-[8px] font-black text-(--text-muted) uppercase">WIND</p>
                 <p className="text-[10px] font-black text-(--text-primary) data-mono">{weatherData.windSpeed}m/s</p>
               </div>
            </div>
          </div>
        )}

        <div className="flex items-center gap-3">
          {/* Sync Controls */}
          <div className="flex items-center gap-2 px-3 py-2 border border-(--border-default) bg-(--surface-elevated)">
            <button
              onClick={() => setAutoRefreshEnabled(!autoRefreshEnabled)}
              className={cn(
                "p-1 transition-all",
                autoRefreshEnabled ? "text-(--accent-success) shadow-[0_0_8px_currentColor]" : "text-(--text-muted)"
              )}
            >
              {autoRefreshEnabled ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            </button>
            <div className="w-px h-4 bg-(--border-default) mx-1" />
            <div className="flex items-center gap-2">
              <Timer className="w-3 h-3 text-(--text-muted)" />
              <span className="text-[10px] font-black text-(--text-primary) data-mono w-10">
                {autoRefreshEnabled ? formatCountdown(countdown) : "STDBY"}
              </span>
            </div>
          </div>
          
          <button 
            onClick={handleRefresh} 
            disabled={isRefreshing}
            className="w-10 h-10 border border-(--border-default) flex items-center justify-center text-(--text-primary) hover:border-(--accent-primary) transition-all"
          >
            <RefreshCw className={cn("w-4 h-4", isRefreshing && "animate-spin text-(--accent-primary)")} />
          </button>
          
          {/* Export Suite */}
          <div className="relative">
            <button 
              onClick={() => setShowExportMenu(!showExportMenu)}
              className="px-4 h-10 border border-(--border-default) bg-(--surface-elevated) flex items-center gap-2 text-[10px] font-black uppercase tracking-widest hover:border-(--text-primary) transition-all"
            >
              <Download className="w-3 h-3" /> EXPORT_DATA <ChevronDown className="w-3 h-3" />
            </button>
            
            {showExportMenu && (
              <div className="absolute right-0 top-full mt-2 z-50 min-w-[180px] glass-panel border border-(--border-default) overflow-hidden animate-scale-in">
                <button onClick={handleExportCSV} className="w-full px-4 py-3 text-left text-[9px] font-black uppercase tracking-widest flex items-center gap-3 hover:bg-(--accent-primary)/10 text-(--text-primary)">
                  <FileText className="w-3.5 h-3.5 text-(--text-muted)" /> DOWNLOAD_CSV
                </button>
                <button className="w-full px-4 py-3 text-left text-[9px] font-black uppercase tracking-widest flex items-center gap-3 hover:bg-(--accent-primary)/10 text-(--text-primary)">
                  <FileSpreadsheet className="w-3.5 h-3.5 text-(--accent-success)" /> DOWNLOAD_XLS
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Control Grid */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
        {/* Horizon Selectors */}
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-1 border border-(--border-default) p-1 bg-(--surface-elevated)">
            {HORIZON_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                onClick={() => handleHorizonChange(opt.value)}
                className={cn(
                  "px-3 py-1.5 text-[9px] font-black tracking-widest transition-all",
                  selectedHorizon === opt.value 
                    ? "bg-(--accent-primary) text-(--text-inverted) shadow-[0_0_10px_var(--accent-primary)]" 
                    : "text-(--text-muted) hover:text-(--text-primary)"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Real-time Metrics Summary */}
        <div className="flex items-center gap-6 px-4 py-2 bg-(--surface-elevated) border border-(--border-default)">
          <div className="flex items-center gap-2">
            <Zap className="w-3.5 h-3.5 text-(--accent-warning)" />
            <div className="text-left">
              <span className="text-[8px] font-black text-(--text-muted) uppercase block">PEAK_OUT</span>
              <span className="text-[10px] font-black text-(--text-primary) data-mono">{displayMetrics?.peakOutput || 0} MW</span>
            </div>
          </div>
          <div className="w-px h-6 bg-(--border-default)" />
          <div className="flex items-center gap-2">
            <Activity className="w-3.5 h-3.5 text-(--accent-primary)" />
            <div className="text-left">
              <span className="text-[8px] font-black text-(--text-muted) uppercase block">AVG_OUT</span>
              <span className="text-[10px] font-black text-(--text-primary) data-mono">{displayMetrics?.avgOutput || 0} MW</span>
            </div>
          </div>
          <div className="w-px h-6 bg-(--border-default)" />
          <div className="flex items-center gap-2">
            <Target className="w-3.5 h-3.5 text-(--accent-success)" />
            <div className="text-left">
              <span className="text-[8px] font-black text-(--text-muted) uppercase block">EFF_RATING</span>
              <span className="text-[10px] font-black text-(--accent-success) data-mono">{displayMetrics?.avgEfficiency || 0}%</span>
            </div>
          </div>
        </div>
      </div>

      {/* Main Telemetry Chart */}
      <div className="glass-panel border border-(--border-default) p-8">
        <div className="flex items-center justify-between mb-8">
           <div className="flex items-center gap-2">
             <div className="w-2 h-2 bg-(--accent-primary) shadow-[0_0_5px_var(--accent-primary)]" />
             <h3 className="text-[10px] font-black text-(--text-primary) uppercase tracking-widest">Active_Forecasting_Horizon</h3>
           </div>
           <div className="flex items-center gap-4 text-[8px] font-black text-(--text-muted) uppercase tracking-widest">
             <div className="flex items-center gap-1.5"><div className="w-3 h-1 bg-(--accent-primary) opacity-30" /> CONFIDENCE_BAND (95%)</div>
             <div className="flex items-center gap-1.5"><div className="w-3 h-1 bg-(--accent-primary)" /> XGBOOST_PREDICTION</div>
           </div>
        </div>
        <ForecastChart
          data={filteredForecastData}
          showConfidenceBands={true}
          height={400}
          color="var(--accent-primary)"
          enableBrush={selectedHorizon > 48}
        />
      </div>

      {/* Performance Matrix Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: "PEAK_TELEMETRY", value: displayMetrics?.peakOutput || 0, unit: "MW", color: "text-(--text-primary)" },
          { label: "GRID_EFFICIENCY", value: displayMetrics?.avgEfficiency || 0, unit: "%", color: "text-(--accent-primary)" },
          { label: "ENERGY_YIELD", value: displayMetrics?.totalEnergy || 0, unit: "MWh", color: "text-(--text-primary)" },
          { label: "MODEL_CONFIDENCE", value: "95.0", unit: "%", color: "text-(--accent-success)" },
        ].map((metric, i) => (
          <div key={i} className="glass-panel border border-(--border-default) bg-(--surface-elevated) p-5 text-center hover:border-(--accent-primary) transition-all">
            <p className="text-[9px] font-black text-(--text-muted) uppercase tracking-[0.2em] mb-2">{metric.label}</p>
            <p className={cn("text-xl data-mono font-black data-mono tracking-tighter mb-1", metric.color)}>{metric.value}</p>
            <p className="text-[9px] font-black text-(--text-muted) uppercase">{metric.unit}</p>
          </div>
        ))}
      </div>
    </div>
  )
}

