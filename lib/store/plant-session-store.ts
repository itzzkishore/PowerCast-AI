import { create } from "zustand"
import { persist, createJSONStorage } from "zustand/middleware"
import type { PlantType, Generator } from "@/lib/types/plant"
import { GENERATOR_DEFAULTS, GENERATOR_NAME_TEMPLATES } from "@/lib/types/plant"
import type { CSVRow } from "@/lib/utils/csv-parser"
import { useEffect, useState } from "react"

export interface ForecastDataPoint {
  timestamp: string
  output_mw: number
  q10: number
  q50: number
  q90: number
}

export interface ForecastMetadata {
  model_type: string
  model_name?: string
  region_code?: string
  timezone?: string
  horizon_hours: number
  interval_minutes: number
  plant_type?: string
  target?: string
  forecast_start?: string
  generated_at: string
  confidence?: number | null
  interval_label?: string
  test_mape?: number | null
  trained_at?: string | null
  is_backup_filename?: boolean
  zero_std_feature_indices?: number[]
  data_source?: string
  source?: string // 'xgboost' | 'simulated_demo'
  persisted?: boolean
  history_samples?: number
  latest_data_timestamp?: string | null
  earliest_data_timestamp?: string | null
  missing_intervals_in_history?: number
  warning?: string
}

export interface InferenceMetrics {
  peakOutput: number
  peakTime: string
  avgOutput: number
  avgEfficiency: number
  modelAccuracy: number | null
  confidenceLevel: number | null
  totalEnergy: number // MWh over forecast period
}

export interface PlantLocation {
  latitude: number
  longitude: number
  name: string // City/region name
}

export interface WeatherData {
  temperature: number // Celsius
  humidity: number // %
  windSpeed: number // m/s
  cloudCover: number // %
  condition: string // "Clear", "Cloudy", "Rain", etc.
  icon: string // Weather icon code
  fetchedAt: string // ISO timestamp
}

interface PlantSessionState {
  // Plant configuration
  plantType: PlantType | null
  plantName: string
  capacity: number
  regionCode: string
  location: PlantLocation | null

  // Weather data
  weatherData: WeatherData | null

  // Generator units (1-10 per plant)
  generators: Generator[]

  // CSV data
  csvData: CSVRow[] | null
  csvFileName: string | null
  csvRowCount: number

  // Forecast state
  forecastInitialized: boolean
  forecastData: ForecastDataPoint[] | null
  forecastMetadata: ForecastMetadata | null
  forecastHorizon: number // hours
  forecastError: string | null
  lastUploadId: string | null

  // Inference metrics
  inferenceMetrics: InferenceMetrics | null

  // Timestamps
  sessionStartedAt: string | null
  lastForecastAt: string | null

  // Actions
  setPlantConfig: (type: PlantType, name: string, capacity: number) => void
  setRegionCode: (regionCode: string) => void
  uploadCSV: (data: CSVRow[], fileName: string) => void
  initializeForecast: (
    forecastData: ForecastDataPoint[],
    metrics: InferenceMetrics,
    metadata?: ForecastMetadata | null,
    uploadId?: string | null
  ) => void
  setForecastError: (error: string | null) => void
  setForecastHorizon: (hours: number) => void
  clearSession: () => void

  // Location and weather actions
  setLocation: (location: PlantLocation) => void
  setWeatherData: (weather: WeatherData) => void

  // Generator actions
  setGenerators: (generators: Generator[]) => void
  addGenerator: (generator: Generator) => void
  removeGenerator: (id: string) => void
  updateGenerator: (id: string, updates: Partial<Generator>) => void

  // Computed getters
  isReadyToInitialize: () => boolean
  getPlantDisplayName: () => string
  getTotalGeneratorCapacity: () => number
}

const initialState = {
  plantType: null,
  plantName: "",
  capacity: 0,
  regionCode: "SOUTH_TN_TNEB",
  location: null as PlantLocation | null,
  weatherData: null as WeatherData | null,
  generators: [] as Generator[],
  csvData: null,
  csvFileName: null,
  csvRowCount: 0,
  forecastInitialized: false,
  forecastData: null,
  forecastMetadata: null as ForecastMetadata | null,
  forecastHorizon: 24,
  forecastError: null as string | null,
  lastUploadId: null as string | null,
  inferenceMetrics: null,
  sessionStartedAt: null,
  lastForecastAt: null,
}

export const usePlantSessionStore = create<PlantSessionState>()(
  persist(
    (set, get) => ({
      ...initialState,

      setPlantConfig: (type, name, capacity) =>
        set({
          plantType: type,
          plantName: name,
          capacity: capacity,
          sessionStartedAt: new Date().toISOString(),
        }),

      setRegionCode: (regionCode) => set({ regionCode }),

      uploadCSV: (data, fileName) =>
        set({
          csvData: data,
          csvFileName: fileName,
          csvRowCount: data.length,
        }),

      initializeForecast: (forecastData, metrics, metadata = null, uploadId = null) =>
        set({
          forecastInitialized: true,
          forecastData,
          forecastMetadata: metadata,
          forecastError: null,
          lastUploadId: uploadId,
          inferenceMetrics: metrics,
          lastForecastAt: new Date().toISOString(),
        }),

      setForecastError: (error) => set({ forecastError: error }),

      setForecastHorizon: (hours) => set({ forecastHorizon: hours }),

      clearSession: () => set({ ...initialState }),

      setLocation: (location) => set({ location }),

      setWeatherData: (weather) => set({ weatherData: weather }),

      setGenerators: (generators) => set({ generators }),

      addGenerator: (generator) =>
        set((state) => ({
          generators:
            state.generators.length < 10
              ? [...state.generators, generator]
              : state.generators,
        })),

      removeGenerator: (id) =>
        set((state) => ({
          generators: state.generators.filter((g) => g.id !== id),
        })),

      updateGenerator: (id, updates) =>
        set((state) => ({
          generators: state.generators.map((g) =>
            g.id === id ? { ...g, ...updates } : g
          ),
        })),

      isReadyToInitialize: () => {
        const state = get()
        return !!(
          state.plantType &&
          state.plantName.trim() &&
          state.capacity > 0 &&
          state.csvData &&
          state.csvData.length > 0
        )
      },

      getPlantDisplayName: () => {
        const state = get()
        if (!state.plantType) return ""
        return `${state.plantType.toUpperCase()} PLANT - ${state.capacity} MW`
      },

      getTotalGeneratorCapacity: () => {
        const state = get()
        return state.generators.reduce((sum, g) => sum + g.capacity, 0)
      },
    }),
    {
      name: "powercast-plant-session",
      storage: createJSONStorage(() => localStorage),
      skipHydration: true,
      partialize: (state) => ({
        plantType: state.plantType,
        plantName: state.plantName,
        capacity: state.capacity,
        regionCode: state.regionCode,
        location: state.location,
        generators: state.generators,
        csvFileName: state.csvFileName,
        csvRowCount: state.csvRowCount,
        forecastInitialized: state.forecastInitialized,
        forecastMetadata: state.forecastMetadata,
        forecastHorizon: state.forecastHorizon,
        lastUploadId: state.lastUploadId,
        inferenceMetrics: state.inferenceMetrics,
        sessionStartedAt: state.sessionStartedAt,
        lastForecastAt: state.lastForecastAt,
      }),
    }
  )
)

// Calculate summary KPIs strictly from actual forecast data & backend metadata (no hardcoded accuracy/95%)
export function calculateInferenceMetrics(
  forecastData: ForecastDataPoint[],
  capacity: number,
  metadata?: ForecastMetadata | null
): InferenceMetrics {
  const confidenceLevel =
    typeof metadata?.confidence === "number"
      ? Math.round(metadata.confidence * 100)
      : null
  const modelAccuracy =
    typeof metadata?.test_mape === "number"
      ? Math.round((100 - metadata.test_mape) * 100) / 100
      : null

  if (forecastData.length === 0) {
    return {
      peakOutput: 0,
      peakTime: "",
      avgOutput: 0,
      avgEfficiency: 0,
      modelAccuracy,
      confidenceLevel,
      totalEnergy: 0,
    }
  }

  const outputs = forecastData.map((f) => f.output_mw)
  const peakOutput = Math.max(...outputs)
  const peakIndex = outputs.indexOf(peakOutput)
  const peakTime = forecastData[peakIndex]?.timestamp || ""

  const avgOutput = outputs.reduce((a, b) => a + b, 0) / outputs.length
  const avgEfficiency = capacity > 0 ? (avgOutput / capacity) * 100 : 0

  // Total energy in MWh (15-min intervals = 0.25 h)
  const intervalHours = 0.25
  const totalEnergy = outputs.reduce((a, b) => a + b, 0) * intervalHours

  return {
    peakOutput: Math.round(peakOutput),
    peakTime,
    avgOutput: Math.round(avgOutput),
    avgEfficiency: Math.round(avgEfficiency * 10) / 10,
    modelAccuracy,
    confidenceLevel,
    totalEnergy: Math.round(totalEnergy),
  }
}

/**
 * Simulated demo forecast generator — ONLY for explicit opt-in Demo Mode.
 * Never call this silently or present its output as XGBoost predictions.
 */
export function generateForecastFromCSV(
  csvData: CSVRow[],
  horizonHours: number = 24
): ForecastDataPoint[] {
  if (csvData.length === 0) return []

  const forecasts: ForecastDataPoint[] = []
  const pointsNeeded = horizonHours * 4
  const baseTime = new Date(csvData[0].timestamp)

  for (let i = 0; i < pointsNeeded; i++) {
    const sourceIndex = i % csvData.length
    const row = csvData[sourceIndex]
    const baseOutput = typeof row.output_mw === "number" ? row.output_mw : 0
    const timestamp = new Date(baseTime.getTime() + i * 15 * 60 * 1000)

    const hoursAhead = i / 4
    const uncertaintyFactor = 1 + (hoursAhead / 168) * 0.5
    const variance = baseOutput * 0.15 * uncertaintyFactor
    const q50 = baseOutput
    const q10 = q50 - variance
    const q90 = q50 + variance

    forecasts.push({
      timestamp: timestamp.toISOString(),
      output_mw: Math.max(0, q50),
      q10: Math.max(0, q10),
      q50: Math.max(0, q50),
      q90: Math.max(0, q90),
    })
  }

  return forecasts
}

export function useHydratedPlantSession() {
  const [hydrated, setHydrated] = useState(false)
  const store = usePlantSessionStore()

  useEffect(() => {
    usePlantSessionStore.persist.rehydrate()
    setHydrated(true)
  }, [])

  return { ...store, hydrated }
}

export function createGenerator(
  plantType?: PlantType,
  existingGenerators: Generator[] = [],
  plantCapacity: number = 500
): Generator {
  const defaults = plantType
    ? GENERATOR_DEFAULTS[plantType]
    : { minTurndown: 30, rampRate: 10 }
  const nameTemplate = plantType
    ? GENERATOR_NAME_TEMPLATES[plantType][0]
    : "Unit"
  const index = existingGenerators.length + 1

  const usedCapacity = existingGenerators.reduce((sum, g) => sum + g.capacity, 0)
  const remainingCapacity = Math.max(0, plantCapacity - usedCapacity)
  const suggestedCapacity =
    remainingCapacity > 0
      ? remainingCapacity
      : Math.round(plantCapacity / (existingGenerators.length + 1))

  return {
    id: `gen-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
    name: `${nameTemplate} ${String.fromCharCode(64 + index)}`,
    capacity: suggestedCapacity,
    minTurndown: defaults.minTurndown ?? 30,
    rampRate: defaults.rampRate ?? 10,
    isOnline: true,
    unitType: plantType,
  }
}
