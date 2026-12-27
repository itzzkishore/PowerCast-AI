"use client"

import { useState, useCallback, useMemo, useEffect } from "react"
import { NeuCard } from "@/components/ui/neu-card"
import { NeuButton } from "@/components/ui/neu-button"
import {
  Zap,
  TrendingUp,
  Activity,
  Sun,
  Droplets,
  Atom,
  Flame,
  Wind,
  Upload,
  FileCheck,
  X,
  AlertCircle,
  AlertTriangle,
  Rocket,
  Sparkles,
  RefreshCw,
  Plus,
  MapPin,
  Database,
  Cpu,
} from "lucide-react"
import { cn } from "@/lib/utils"
import type { PlantType, Generator } from "@/lib/types/plant"
import {
  parseCSV,
  validateCSV,
  getDataSummary,
  MIN_XGBOOST_HISTORY_SAMPLES,
  type CSVParseResult,
} from "@/lib/utils/csv-parser"
import {
  usePlantSessionStore,
  generateForecastFromCSV,
  calculateInferenceMetrics,
} from "@/lib/store/plant-session-store"
import {
  fetchAvailableRegions,
  uploadCSVToBackend,
  fetchPersistedForecast,
  fetchForecast,
  ForecastApiError,
  type RegionInfoDTO,
} from "@/lib/services/forecast-service"
import { ScadaConnector } from "@/components/settings/scada-connector"
import { AddUnitModal } from "@/components/generators/add-unit-modal"
import { GeneratorCard } from "@/components/generators/generator-card"
import { useModelStore, getTimezoneForRegion } from "@/lib/store/model-store"
import { UploadFeedbackPanel } from "@/components/data/upload-feedback-panel"
import { DataQualityIndicator } from "@/components/data/data-quality-indicator"
import { SystemIntelligenceStatus } from "@/components/dashboard/system-intelligence-status"

import { useNavigationStore } from "@/lib/store/navigation-store"

interface DashboardTabProps {
  onNavigateToForecasts: () => void
}

const PRESET_LOCATIONS = [
  { name: "Kudankulam, TN", lat: 8.167, lon: 77.711 },
  { name: "Tuticorin, TN", lat: 8.764, lon: 78.134 },
  { name: "Kanyakumari, TN", lat: 8.088, lon: 77.538 },
  { name: "Chennai, TN", lat: 13.0827, lon: 80.2707 },
  { name: "Custom", lat: 0, lon: 0 },
]

const PLANT_TYPES: { type: PlantType; label: string; icon: typeof Sun; color: string }[] = [
  { type: "solar", label: "Solar", icon: Sun, color: "#FFD600" },
  { type: "wind", label: "Wind", icon: Wind, color: "#00E5FF" },
  { type: "hydro", label: "Hydro", icon: Droplets, color: "#2979FF" },
  { type: "thermal", label: "Thermal", icon: Flame, color: "#FF3D00" },
  { type: "nuclear", label: "Nuclear", icon: Atom, color: "#00E676" },
]

const FALLBACK_REGIONS = ["SOUTH_TN_TNEB", "SWISS_GRID"]

export function DashboardTab({ onNavigateToForecasts }: DashboardTabProps) {
  const [plantName, setPlantName] = useState("")
  const [plantType, setPlantType] = useState<PlantType>("solar")
  const [capacity, setCapacity] = useState<number | "">(500)
  const [selectedRegion, setSelectedRegion] = useState("SOUTH_TN_TNEB")
  const [availableRegions, setAvailableRegions] = useState<RegionInfoDTO[]>([])
  const [regionDiscoveryError, setRegionDiscoveryError] = useState<string | null>(null)
  const [latitude, setLatitude] = useState<number | "">(8.167)
  const [longitude, setLongitude] = useState<number | "">(77.711)
  const [locationName, setLocationName] = useState("Kudankulam, TN")
  const [isDragging, setIsDragging] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [parseResult, setParseResult] = useState<CSVParseResult | null>(null)
  const [validationErrors, setValidationErrors] = useState<string[]>([])
  const [validationWarnings, setValidationWarnings] = useState<string[]>([])
  const [meetsMinHistory, setMeetsMinHistory] = useState(false)
  const [isInitializing, setIsInitializing] = useState(false)
  const [pipelineStage, setPipelineStage] = useState<string | null>(null)
  const [pipelineError, setPipelineError] = useState<{ code: string; message: string } | null>(null)
  const [dbUnavailable, setDbUnavailable] = useState(false)
  const [hydrated, setHydrated] = useState(false)

  const [isAddUnitModalOpen, setIsAddUnitModalOpen] = useState(false)
  const [editingGenerator, setEditingGenerator] = useState<Generator | null>(null)

  const store = usePlantSessionStore()
  const { setActiveTab } = useNavigationStore()
  const {
    setActiveRegion,
    setModelStatus,
    setDataQuality,
    setUploadFeedback,
    detectRegionFromCode,
  } = useModelStore()

  useEffect(() => {
    usePlantSessionStore.persist.rehydrate()
    setHydrated(true)
  }, [])

  // Query backend model registry on mount so region status is factual, never assumed
  useEffect(() => {
    let active = true
    fetchAvailableRegions()
      .then((res) => {
        if (!active) return
        setAvailableRegions(res.regions || [])
        setRegionDiscoveryError(null)
        const matching = (res.regions || []).find((r) => r.region_code === selectedRegion)
        if (matching) {
          setModelStatus(
            matching.status === "loaded" || matching.status === "available"
              ? "loaded"
              : matching.status === "invalid"
                ? "invalid"
                : "not_found"
          )
        } else if ((res.regions || []).length > 0) {
          setModelStatus("not_found")
        }
      })
      .catch((err) => {
        if (!active) return
        setRegionDiscoveryError(err instanceof Error ? err.message : "Backend unavailable")
        setModelStatus("unavailable")
      })
    return () => {
      active = false
    }
  }, [selectedRegion, setModelStatus])

  const {
    forecastInitialized,
    setPlantConfig,
    setRegionCode,
    uploadCSV,
    initializeForecast,
    clearSession,
    setLocation,
    plantType: storedPlantType,
    plantName: storedPlantName,
    capacity: storedCapacity,
    regionCode: storedRegionCode,
    forecastMetadata,
    inferenceMetrics,
    generators,
    addGenerator,
    removeGenerator,
    updateGenerator,
    getTotalGeneratorCapacity,
  } = store

  const kpiData = useMemo(() => {
    if (forecastInitialized && inferenceMetrics) {
      return [
        { label: "Peak Output", value: inferenceMetrics.peakOutput.toLocaleString(), unit: "MW", icon: Zap },
        { label: "Avg Efficiency", value: inferenceMetrics.avgEfficiency.toFixed(1), unit: "%", icon: Activity },
        {
          label: "Source",
          value: forecastMetadata?.source === "simulated_demo" ? "DEMO" : "XGB",
          unit: forecastMetadata?.persisted ? "DB" : forecastMetadata?.source === "simulated_demo" ? "SIM" : "CSV",
          icon: Cpu,
        },
        { label: "Total Energy", value: (inferenceMetrics.totalEnergy / 1000).toFixed(1), unit: "GWh", icon: Sparkles },
      ]
    }
    return [
      { label: "Peak Output", value: "—", unit: "", icon: Zap },
      { label: "Efficiency", value: "—", unit: "", icon: Activity },
      {
        label: "Region Model",
        value: availableRegions.some((r) => r.region_code === selectedRegion) ? "FOUND" : "—",
        unit: "",
        icon: Cpu,
      },
      { label: "Status", value: regionDiscoveryError ? "OFFLINE" : "READY", unit: "", icon: Sparkles },
    ]
  }, [forecastInitialized, inferenceMetrics, forecastMetadata, availableRegions, selectedRegion, regionDiscoveryError])

  const handleDrag = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(e.type === "dragenter" || e.type === "dragover")
  }, [])

  const processFile = async (selectedFile: File) => {
    setFile(selectedFile)
    setValidationErrors([])
    setValidationWarnings([])
    setPipelineError(null)
    setDbUnavailable(false)
    if (!plantName) setPlantName(selectedFile.name.replace(/\.csv$/i, "").replace(/_/g, " "))

    const result = await parseCSV(selectedFile)
    setParseResult(result)

    const validation = validateCSV(result, plantType)
    setValidationErrors(validation.errors)
    setValidationWarnings(validation.warnings)
    setMeetsMinHistory(validation.meetsMinHistory)

    // Detect region_code from CSV if present — reject mixed regions cleanly
    let effectiveRegion = selectedRegion
    if (result.data.length > 0 && result.columns.includes("region_code")) {
      const uniqueRegions = Array.from(
        new Set(
          result.data
            .map((r) => String(r.region_code ?? "").trim().toUpperCase())
            .filter(Boolean)
        )
      )
      if (uniqueRegions.length > 1) {
        setValidationErrors((prev) => [
          ...prev,
          `CSV contains multiple region codes (${uniqueRegions.join(", ")}). Upload one region per file.`,
        ])
      } else if (uniqueRegions.length === 1) {
        effectiveRegion = uniqueRegions[0]
        setSelectedRegion(uniqueRegions[0])
      }
    }

    const regionInfo = detectRegionFromCode(effectiveRegion)
    const knownInBackend = availableRegions.some((r) => r.region_code === effectiveRegion)
    setActiveRegion({
      ...regionInfo,
      timezone: getTimezoneForRegion(effectiveRegion),
    })
    setModelStatus(
      regionDiscoveryError
        ? "unavailable"
        : knownInBackend
          ? "loaded"
          : "not_found"
    )
    setUploadFeedback({
      detectedRegionCode: effectiveRegion,
      mappedTimezone: getTimezoneForRegion(effectiveRegion),
      pipelineSelected: knownInBackend ? "forecast" : "training",
      isNewRegion: !knownInBackend,
    })

    // Evaluate completeness from parsed CSV
    const totalCells = Math.max(1, result.data.length * Math.max(1, result.columns.length))
    const missingCells = result.data.reduce((acc, row) => {
      return acc + Object.values(row).filter((v) => v === null || v === undefined || v === "").length
    }, 0)
    const completeness = ((totalCells - missingCells) / totalCells) * 100

    setDataQuality({
      status:
        validation.missingIntervals === 0 && completeness >= 99
          ? "clean"
          : validation.missingIntervals > 0
            ? "minor_gaps_fixed"
            : "major_gaps_detected",
      completeness,
      missingValues: {},
      irregularIntervals: validation.missingIntervals,
      message: "",
    })
  }

  const handleDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setIsDragging(false)
      const droppedFile = e.dataTransfer.files[0]
      if (droppedFile?.name.toLowerCase().endsWith(".csv")) await processFile(droppedFile)
      else setValidationErrors(["Please upload a CSV file"])
    },
    [plantType, plantName, selectedRegion, availableRegions, regionDiscoveryError]
  )

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0]
    if (selectedFile?.name.toLowerCase().endsWith(".csv")) await processFile(selectedFile)
    else if (selectedFile) setValidationErrors(["Please upload a CSV file"])
  }

  const clearFile = () => {
    setFile(null)
    setParseResult(null)
    setValidationErrors([])
    setValidationWarnings([])
    setPipelineError(null)
    setDbUnavailable(false)
    setMeetsMinHistory(false)
  }

  /**
   * Primary real Stage 2 pipeline:
   * CSV Upload (POST /api/v1/data) -> Supabase persistence -> Historical Retrieval -> XGBoost Inference (GET /api/v1/forecast)
   * Zero silent fallbacks.
   */
  const handleInitializeForecast = async () => {
    if (!file || !parseResult || validationErrors.length > 0 || !plantName.trim()) return
    const validCapacity = Number(capacity) || 0
    if (validCapacity <= 0) return

    setIsInitializing(true)
    setPipelineError(null)
    setDbUnavailable(false)

    try {
      setPipelineStage("Uploading & validating CSV with FastAPI backend...")
      const uploadResp = await uploadCSVToBackend(file, selectedRegion)

      setPipelineStage(`Running XGBoost load forecast (${selectedRegion})...`)
      const forecastResp = await fetchPersistedForecast(selectedRegion, 24)

      setPlantConfig(plantType, plantName.trim(), validCapacity)
      setRegionCode(selectedRegion)
      setLocation({
        latitude: Number(latitude) || 0,
        longitude: Number(longitude) || 0,
        name: locationName,
      })
      uploadCSV(parseResult.data, file.name)

      const metrics = calculateInferenceMetrics(
        forecastResp.forecast,
        validCapacity,
        forecastResp.metadata
      )
      setModelStatus("loaded")
      initializeForecast(
        forecastResp.forecast,
        metrics,
        forecastResp.metadata,
        uploadResp.id
      )
      onNavigateToForecasts()
    } catch (err) {
      if (err instanceof ForecastApiError) {
        if (err.code === "database_unavailable" || err.status === 503) {
          setDbUnavailable(true)
        }
        setPipelineError({ code: err.code, message: err.message })
        if (err.code === "model_not_found") setModelStatus("not_found")
        if (err.code === "model_invalid") setModelStatus("invalid")
        if (err.code === "backend_unavailable") setModelStatus("unavailable")
      } else {
        setPipelineError({
          code: "unexpected_error",
          message: err instanceof Error ? err.message : "Forecast pipeline failed.",
        })
      }
    } finally {
      setPipelineStage(null)
      setIsInitializing(false)
    }
  }

  /**
   * Explicit non-persisted XGBoost run (for environments where Supabase is unconfigured).
   * Calls Next /api/forecast -> FastAPI POST /api/v1/forecast/predict with the real CSV rows.
   * Explicitly labeled persisted=false (NO fake persistence claim, NO mock data).
   */
  const handleRunDirectXGBoost = async () => {
    if (!file || !parseResult || validationErrors.length > 0 || !plantName.trim()) return
    const validCapacity = Number(capacity) || 0
    if (validCapacity <= 0) return

    setIsInitializing(true)
    setPipelineError(null)

    try {
      setPipelineStage(`Running direct XGBoost inference for ${selectedRegion} (not persisted)...`)
      const historicalPayload = parseResult.data.map((row) => ({
        timestamp: String(row.timestamp),
        output_mw: Number(row.output_mw),
      }))
      const forecastResp = await fetchForecast(
        "load",
        validCapacity,
        24,
        historicalPayload,
        selectedRegion
      )

      setPlantConfig(plantType, plantName.trim(), validCapacity)
      setRegionCode(selectedRegion)
      setLocation({
        latitude: Number(latitude) || 0,
        longitude: Number(longitude) || 0,
        name: locationName,
      })
      uploadCSV(parseResult.data, file.name)

      const metrics = calculateInferenceMetrics(
        forecastResp.forecast,
        validCapacity,
        forecastResp.metadata
      )
      setModelStatus("loaded")
      initializeForecast(forecastResp.forecast, metrics, forecastResp.metadata, null)
      onNavigateToForecasts()
    } catch (err) {
      if (err instanceof ForecastApiError) {
        setPipelineError({ code: err.code, message: err.message })
      } else {
        setPipelineError({
          code: "direct_inference_failed",
          message: err instanceof Error ? err.message : "Direct XGBoost inference failed.",
        })
      }
    } finally {
      setPipelineStage(null)
      setIsInitializing(false)
    }
  }

  /**
   * Explicit opt-in Simulated Demo Mode — clearly tagged as simulated_demo (NOT XGBoost).
   */
  const handleLaunchSimulatedDemo = () => {
    if (!file || !parseResult || !plantName.trim()) return
    const validCapacity = Number(capacity) || 500

    setPlantConfig(plantType, plantName.trim(), validCapacity)
    setRegionCode(selectedRegion)
    setLocation({
      latitude: Number(latitude) || 0,
      longitude: Number(longitude) || 0,
      name: locationName,
    })
    uploadCSV(parseResult.data, file.name)

    const demoData = generateForecastFromCSV(parseResult.data, 24)
    const demoMeta = {
      model_type: "simulated_demo",
      model_name: "local_simulated_demo",
      region_code: selectedRegion,
      horizon_hours: 24,
      interval_minutes: 15,
      plant_type: plantType,
      generated_at: new Date().toISOString(),
      confidence: null,
      interval_label: "Simulated band (not calibrated)",
      source: "simulated_demo",
      data_source: "simulated_demo",
      persisted: false,
      warning: "SIMULATED DEMO OUTPUT — NOT generated by XGBoost.",
    }
    const metrics = calculateInferenceMetrics(demoData, validCapacity, demoMeta)
    initializeForecast(demoData, metrics, demoMeta, null)
    onNavigateToForecasts()
  }

  const handleClearSession = () => {
    clearSession()
    setFile(null)
    setParseResult(null)
    setPlantName("")
    setCapacity(500)
    setValidationErrors([])
    setValidationWarnings([])
    setPipelineError(null)
    setDbUnavailable(false)
    setMeetsMinHistory(false)
  }

  const handleAddGenerator = (generator: Generator) => {
    if (editingGenerator) {
      updateGenerator(generator.id, generator)
    } else {
      addGenerator(generator)
    }
    setEditingGenerator(null)
  }

  const handleEditGenerator = (generator: Generator) => {
    setEditingGenerator(generator)
    setIsAddUnitModalOpen(true)
  }

  const handleToggleOnline = (id: string) => {
    const gen = generators.find((g) => g.id === id)
    if (gen) updateGenerator(id, { isOnline: !gen.isOnline })
  }

  const safeCapacity = capacity || 0
  const totalGeneratorCapacity = getTotalGeneratorCapacity()
  const capacityDifference = totalGeneratorCapacity - safeCapacity
  const isOverCapacity = capacityDifference > 0
  const capacityPercentage =
    safeCapacity > 0 ? Math.min((totalGeneratorCapacity / safeCapacity) * 100, 100) : 0

  const summary = parseResult ? getDataSummary(parseResult.data) : null
  const isReadyToInitialize =
    file && parseResult && validationErrors.length === 0 && plantName.trim() && safeCapacity > 0

  const regionOptions = useMemo(() => {
    const codes = new Set<string>(FALLBACK_REGIONS)
    availableRegions.forEach((r) => codes.add(r.region_code))
    if (selectedRegion) codes.add(selectedRegion)
    return Array.from(codes)
  }, [availableRegions, selectedRegion])

  if (!hydrated) {
    return (
      <div className="h-[80vh] flex items-center justify-center text-(--text-muted)">
        Loading...
      </div>
    )
  }

  return (
    <div className="space-y-3 animate-fade-in">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-(--text-primary)">
            {forecastInitialized ? "Session Active" : "Powercast Command Center"}
          </h2>
          <p className="text-[10px] font-black uppercase tracking-widest text-(--text-muted)">
            {forecastInitialized
              ? `${storedPlantName} (${storedPlantType?.toUpperCase()}) · ${storedCapacity} MW · ${storedRegionCode}`
              : "Configure plant, choose grid region, and upload CSV for XGBoost forecasting"}
          </p>
        </div>
        {forecastInitialized && (
          <NeuButton variant="ghost" size="sm" onClick={handleClearSession}>
            <RefreshCw className="w-4 h-4 mr-1" /> New Session
          </NeuButton>
        )}
      </div>

      {/* Backend connectivity notice */}
      {regionDiscoveryError && !forecastInitialized && (
        <div className="p-3 border border-(--accent-warning) bg-(--accent-warning)/10 flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
          <AlertTriangle className="w-4 h-4 text-(--accent-warning) shrink-0" />
          <span>Backend unavailable: {regionDiscoveryError}. Real XGBoost upload/inference requires FastAPI running.</span>
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-4 gap-2">
        {kpiData.map((kpi) => {
          const Icon = kpi.icon
          return (
            <NeuCard key={kpi.label} variant="flat" padding="sm">
              <div className="flex items-center gap-2">
                <Icon className="w-4 h-4 text-(--accent-primary)" />
                <div>
                  <p className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
                    {kpi.label}
                  </p>
                  <p className="text-lg font-bold text-(--text-primary)">
                    {kpi.value}
                    <span className="text-[9px] font-black uppercase tracking-widest ml-0.5">
                      {kpi.unit}
                    </span>
                  </p>
                </div>
              </div>
            </NeuCard>
          )
        })}
      </div>

      {/* Config + Upload */}
      {!forecastInitialized && (
        <div className="grid grid-cols-2 gap-3">
          {/* Plant Configuration */}
          <NeuCard variant="raised" padding="md">
            <div className="flex items-center gap-2 mb-4">
              <Sparkles className="w-4 h-4 text-(--accent-primary)" />
              <span className="text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
                Configure Plant &amp; Region
              </span>
            </div>

            {/* Name + Capacity */}
            <div className="grid grid-cols-2 gap-2 mb-3">
              <input
                id="plant-name"
                name="plantName"
                type="text"
                aria-label="Plant name"
                value={plantName}
                onChange={(e) => setPlantName(e.target.value)}
                placeholder="Plant name"
                className="px-3 py-2 bg-(--surface-elevated) border border-(--border-default) rounded-none text-[10px] font-black uppercase tracking-widest text-(--text-primary) placeholder:text-(--text-subtle) focus:outline-none"
              />
              <div className="relative">
                <input
                  id="plant-capacity-mw"
                  name="capacityMw"
                  type="number"
                  aria-label="Plant capacity in MW"
                  value={capacity}
                  onChange={(e) => setCapacity(e.target.value === "" ? "" : Number(e.target.value))}
                  min={1}
                  className="w-full px-3 py-2 pr-10 bg-(--surface-elevated) border border-(--border-default) rounded-none text-[10px] font-black uppercase tracking-widest text-(--text-primary) focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
                  MW
                </span>
              </div>
            </div>

            {/* Regional XGBoost Model Selector */}
            <div className="space-y-1.5 mb-4">
              <div className="flex items-center justify-between text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
                <span className="flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5" /> Grid Region / XGBoost Model
                </span>
                <span
                  className={cn(
                    availableRegions.some((r) => r.region_code === selectedRegion)
                      ? "text-(--accent-success)"
                      : "text-(--accent-warning)"
                  )}
                >
                  {regionDiscoveryError
                    ? "UNVERIFIED"
                    : availableRegions.some((r) => r.region_code === selectedRegion)
                      ? "MODEL AVAILABLE"
                      : "NO MODEL"}
                </span>
              </div>
              <select
                id="grid-region"
                name="gridRegion"
                value={selectedRegion}
                onChange={(e) => setSelectedRegion(e.target.value)}
                aria-label="Grid Region"
                className="w-full px-3 py-2 bg-(--surface-elevated) border border-(--border-default) rounded-none text-[10px] font-black uppercase tracking-widest text-(--text-primary) focus:outline-none"
              >
                {regionOptions.map((code) => {
                  const found = availableRegions.find((r) => r.region_code === code)
                  return (
                    <option key={code} value={code} className="bg-(--surface) text-(--text-primary)">
                      {code}
                      {found?.is_default ? " (default)" : ""}
                      {found?.is_backup_filename ? " [.bak]" : ""}
                    </option>
                  )
                })}
              </select>
            </div>

            {/* Plant Type Selector */}
            <div className="space-y-2 mb-4">
              <div className="flex items-center gap-2 text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
                <Zap className="w-3.5 h-3.5" />
                <span>Plant Type (metadata)</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {PLANT_TYPES.map(({ type, label, icon: Icon, color }) => {
                  const isSelected = plantType === type
                  return (
                    <button
                      key={type}
                      onClick={() => setPlantType(type)}
                      className={cn(
                        "relative flex items-center gap-2 px-3 py-2 rounded-none text-[9px] font-black uppercase tracking-widest transition-all duration-200",
                        isSelected
                          ? "neu-raised scale-[1.02] ring-2 ring-offset-1 ring-offset-(--bg-card)"
                          : "glass-panel border border-(--border-default) text-(--text-muted) hover:text-(--text-primary)"
                      )}
                      style={
                        isSelected
                          ? ({
                              background: `linear-gradient(135deg, ${color}15, ${color}08)`,
                              "--tw-ring-color": color,
                            } as React.CSSProperties)
                          : undefined
                      }
                    >
                      <Icon className="w-4 h-4" style={isSelected ? { color } : undefined} />
                      <span className={isSelected ? "text-(--text-primary)" : ""}>{label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Location Configuration */}
            <div className="space-y-2 mb-4">
              <div className="flex items-center gap-2 text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
                <MapPin className="w-3.5 h-3.5" />
                <span>Location</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  id="plant-location"
                  name="location"
                  aria-label="Plant location"
                  value={PRESET_LOCATIONS.find((p) => p.name === locationName)?.name || "Custom"}
                  onChange={(e) => {
                    const preset = PRESET_LOCATIONS.find((p) => p.name === e.target.value)
                    if (preset) {
                      setLocationName(preset.name)
                      if (preset.name !== "Custom") {
                        setLatitude(preset.lat)
                        setLongitude(preset.lon)
                      }
                    }
                  }}
                  className="px-3 py-2 bg-(--surface-elevated) border border-(--border-default) rounded-none text-[10px] font-black uppercase tracking-widest text-(--text-primary) focus:outline-none appearance-none"
                >
                  {PRESET_LOCATIONS.map((p) => (
                    <option key={p.name} value={p.name} className="bg-(--surface) text-(--text-primary)">
                      {p.name}
                    </option>
                  ))}
                </select>
                {locationName === "Custom" ? (
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      id="plant-latitude"
                      name="latitude"
                      type="number"
                      aria-label="Latitude"
                      value={latitude}
                      onChange={(e) => setLatitude(e.target.value === "" ? "" : Number(e.target.value))}
                      placeholder="Lat"
                      className="px-2 py-2 bg-(--surface-elevated) border border-(--border-default) rounded-none text-[10px] font-black uppercase tracking-widest text-(--text-primary) focus:outline-none"
                    />
                    <input
                      id="plant-longitude"
                      name="longitude"
                      type="number"
                      aria-label="Longitude"
                      value={longitude}
                      onChange={(e) => setLongitude(e.target.value === "" ? "" : Number(e.target.value))}
                      placeholder="Lon"
                      className="px-2 py-2 bg-(--surface-elevated) border border-(--border-default) rounded-none text-[10px] font-black uppercase tracking-widest text-(--text-primary) focus:outline-none"
                    />
                  </div>
                ) : (
                  <div className="px-3 py-2 bg-(--surface-elevated) border border-(--border-default) rounded-none text-[10px] font-black uppercase tracking-widest text-(--text-muted) flex items-center justify-between">
                    <span>
                      {Number(latitude).toFixed(2)}, {Number(longitude).toFixed(2)}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Generator Fleet Section */}
            <div className="pt-4 border-t border-(--border-default)">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <Zap className="w-4 h-4 text-(--accent-primary)" />
                  <span className="text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
                    Generator Fleet
                  </span>
                  <span className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
                    ({generators.length}/10)
                  </span>
                </div>
                <NeuButton
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setEditingGenerator(null)
                    setIsAddUnitModalOpen(true)
                  }}
                  disabled={generators.length >= 10}
                  className="py-1.5! px-3!"
                >
                  <Plus className="w-3.5 h-3.5 mr-1" /> Add Unit
                </NeuButton>
              </div>

              {generators.length > 0 ? (
                <div className="space-y-2 mb-3">
                  {generators.map((gen) => (
                    <GeneratorCard
                      key={gen.id}
                      generator={gen}
                      onEdit={handleEditGenerator}
                      onDelete={removeGenerator}
                      onToggleOnline={handleToggleOnline}
                    />
                  ))}
                </div>
              ) : (
                <div className="py-5 text-center text-[10px] font-black uppercase tracking-widest text-(--text-muted) bg-(--surface-elevated) border border-(--border-default) rounded-none mb-3">
                  <Zap className="w-7 h-7 mx-auto mb-1 opacity-30" />
                  <p>No units configured yet</p>
                </div>
              )}

              {generators.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[9px] font-black uppercase tracking-widest">
                    <span className="text-(--text-muted)">Total: {totalGeneratorCapacity} MW</span>
                    {isOverCapacity && (
                      <span className="text-(--accent-warning)">
                        {capacityDifference} MW over target
                      </span>
                    )}
                  </div>
                  <div className="h-1.5 rounded-none bg-(--bg-secondary) overflow-hidden">
                    <div
                      className={cn(
                        "h-full rounded-none transition-all duration-300",
                        isOverCapacity ? "bg-(--accent-warning)" : "bg-(--accent-primary)"
                      )}
                      style={{ width: `${Math.min(capacityPercentage, 100)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          </NeuCard>

          {/* CSV Upload */}
          <NeuCard variant="raised" padding="md">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Upload className="w-4 h-4 text-(--accent-primary)" />
                <span className="text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
                  Upload Historical CSV
                </span>
              </div>
              <span className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
                Min {MIN_XGBOOST_HISTORY_SAMPLES} rows (15-min)
              </span>
            </div>

            <div
              onDragEnter={handleDrag}
              onDragLeave={handleDrag}
              onDragOver={handleDrag}
              onDrop={handleDrop}
              className={cn(
                "relative border-2 border-dashed rounded-none p-5 text-center transition-all cursor-pointer",
                isDragging ? "border-(--accent-primary) bg-(--accent-primary)/5" : "border-(--border-default)"
              )}
            >
              <input
                id="historical-csv-upload"
                name="historicalCsv"
                type="file"
                aria-label="Upload historical CSV file"
                accept=".csv"
                onChange={handleFileSelect}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
              {file ? (
                <div className="flex items-center justify-center gap-2">
                  <FileCheck className="w-5 h-5 text-(--accent-primary)" />
                  <div className="text-left">
                    <p className="text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
                      {file.name}
                    </p>
                    <p className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
                      {parseResult?.rowCount.toLocaleString()} rows ·{" "}
                      {meetsMinHistory ? "XGBoost-ready" : `Need ${MIN_XGBOOST_HISTORY_SAMPLES}+ for standalone forecast`}
                    </p>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      clearFile()
                    }}
                    className="p-1 glass-panel border border-(--border-default) rounded-none"
                    aria-label="Clear selected CSV"
                  >
                    <X className="w-3 h-3 text-(--text-muted)" />
                  </button>
                </div>
              ) : (
                <div>
                  <Upload className="w-6 h-6 mx-auto mb-1 text-(--text-muted)" />
                  <p className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
                    Drop CSV (timestamp, output_mw) or click to browse
                  </p>
                </div>
              )}
            </div>

            {validationErrors.length > 0 && (
              <div className="mt-2 p-2.5 border border-(--accent-danger) bg-(--accent-danger)/10 text-[9px] font-black uppercase tracking-widest space-y-1">
                {validationErrors.map((e, i) => (
                  <div key={i} className="flex items-start gap-1.5">
                    <AlertCircle className="w-3 h-3 text-(--accent-danger) shrink-0 mt-0.5" />
                    <span>{e}</span>
                  </div>
                ))}
              </div>
            )}

            {validationWarnings.length > 0 && validationErrors.length === 0 && (
              <div className="mt-2 p-2.5 border border-(--accent-warning)/50 bg-(--accent-warning)/10 text-[9px] font-black uppercase tracking-widest space-y-1">
                {validationWarnings.slice(0, 3).map((w, i) => (
                  <div key={i} className="flex items-start gap-1.5">
                    <AlertTriangle className="w-3 h-3 text-(--accent-warning) shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {summary && summary.rowCount > 0 && validationErrors.length === 0 && (
              <div className="mt-3 p-2.5 border border-(--border-default) bg-(--surface-elevated) text-[9px] font-black uppercase tracking-widest text-(--text-muted) grid grid-cols-2 gap-1.5">
                <span>Rows: {summary.rowCount.toLocaleString()}</span>
                <span>Avg: {summary.avgOutput.toFixed(0)} MW</span>
                <span>Max: {summary.maxOutput.toFixed(0)} MW</span>
                <span>Min: {summary.minOutput.toFixed(0)} MW</span>
              </div>
            )}

            <p className="mt-3 text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
              Note: XGBoost forecasts regional electrical <span className="text-(--text-primary)">load</span> over 24 hours (96 × 15-min steps) with nominal 90% Q10–Q90 conformal intervals.
            </p>
          </NeuCard>

          <UploadFeedbackPanel className="col-span-2" />
          <DataQualityIndicator className="col-span-2" showDetails />
        </div>
      )}

      {/* Pipeline Progress */}
      {pipelineStage && (
        <div className="p-3 border border-(--accent-primary) bg-(--accent-primary)/10 text-[10px] font-black uppercase tracking-widest text-(--text-primary) flex items-center gap-2">
          <RefreshCw className="w-4 h-4 animate-spin text-(--accent-primary)" />
          <span>{pipelineStage}</span>
        </div>
      )}

      {/* Pipeline Error Banner — never hidden, never replaced with mock output */}
      {pipelineError && !forecastInitialized && (
        <div className="p-4 border border-(--accent-danger) bg-(--accent-danger)/10 space-y-2">
          <div className="flex items-start gap-2 text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
            <AlertCircle className="w-4 h-4 text-(--accent-danger) shrink-0 mt-0.5" />
            <div>
              <p>Pipeline Failed ({pipelineError.code})</p>
              <p className="text-(--text-secondary) mt-1 normal-case font-medium">{pipelineError.message}</p>
            </div>
          </div>
          {dbUnavailable && (
            <div className="text-[9px] font-black uppercase tracking-widest text-(--text-muted) flex items-center gap-1.5 pl-6">
              <Database className="w-3.5 h-3.5 text-(--accent-warning)" />
              <span>Configure SUPABASE_URL &amp; SUPABASE_ANON_KEY in backend/.env to enable database persistence.</span>
            </div>
          )}
        </div>
      )}

      {/* System Intelligence Status when initialized */}
      {forecastInitialized && <SystemIntelligenceStatus className="mb-3" />}

      {/* Primary + Explicit Secondary Actions */}
      {!forecastInitialized && (
        <div className="space-y-2">
          <NeuButton
            variant="primary"
            size="md"
            onClick={handleInitializeForecast}
            loading={isInitializing}
            disabled={!isReadyToInitialize || isInitializing}
            className="w-full"
          >
            <Rocket className="w-4 h-4 mr-2" />
            Upload to Backend &amp; Run XGBoost Forecast
          </NeuButton>

          {isReadyToInitialize && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <NeuButton
                variant="ghost"
                size="sm"
                onClick={handleRunDirectXGBoost}
                disabled={isInitializing || !meetsMinHistory}
                className="w-full border border-(--border-default)"
              >
                <Cpu className="w-3.5 h-3.5 mr-1.5" />
                Run Direct XGBoost (No DB Persistence)
              </NeuButton>
              <NeuButton
                variant="ghost"
                size="sm"
                onClick={handleLaunchSimulatedDemo}
                disabled={isInitializing}
                className="w-full border border-(--accent-warning)/50 text-(--accent-warning)"
              >
                <AlertTriangle className="w-3.5 h-3.5 mr-1.5" />
                Launch Simulated Demo (Not XGBoost)
              </NeuButton>
            </div>
          )}
        </div>
      )}

      {/* Quick Actions when active */}
      {forecastInitialized && (
        <div className="grid grid-cols-2 gap-3">
          <NeuCard
            variant="raised"
            padding="md"
            className="cursor-pointer hover:scale-[1.01] transition-transform"
            onClick={onNavigateToForecasts}
          >
            <div className="flex items-center gap-3">
              <TrendingUp className="w-6 h-6 text-(--accent-primary)" />
              <div>
                <p className="font-semibold text-(--text-primary)">View Forecasts</p>
                <p className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
                  {forecastMetadata?.source === "simulated_demo"
                    ? "Simulated demo preview (not XGBoost)"
                    : "24h XGBoost load forecast (Q10–Q90 nominal 90%)"}
                </p>
              </div>
            </div>
          </NeuCard>
          <NeuCard
            variant="raised"
            padding="md"
            className="cursor-pointer hover:scale-[1.01] transition-transform"
            onClick={() => setActiveTab("optimize")}
          >
            <div className="flex items-center gap-3">
              <Sparkles className="w-6 h-6 text-(--accent-warning)" />
              <div>
                <p className="font-semibold text-(--text-primary)">Optimizations</p>
                <p className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
                  Recommendations for {storedPlantType}
                </p>
              </div>
            </div>
          </NeuCard>
        </div>
      )}

      {forecastInitialized && <ScadaConnector />}

      <AddUnitModal
        isOpen={isAddUnitModalOpen}
        onClose={() => {
          setIsAddUnitModalOpen(false)
          setEditingGenerator(null)
        }}
        onAdd={handleAddGenerator}
        existingGenerators={generators}
        plantCapacity={capacity || 0}
        editGenerator={editingGenerator}
      />
    </div>
  )
}
