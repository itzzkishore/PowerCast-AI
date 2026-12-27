import Papa from "papaparse"
import type { PlantType } from "@/lib/types/plant"

export const MIN_XGBOOST_HISTORY_SAMPLES = 672 // 1 week at 15-minute intervals

export interface CSVParseResult {
  success: boolean
  data: CSVRow[]
  errors: string[]
  rowCount: number
  columns: string[]
}

export interface CSVRow {
  timestamp: string
  output_mw: number
  temperature?: number
  weather?: string
  [key: string]: string | number | undefined
}

export interface CSVValidationResult {
  isValid: boolean
  errors: string[]
  warnings: string[]
  duplicateTimestamps: number
  missingIntervals: number
  meetsMinHistory: boolean
}

const REQUIRED_COLUMNS: Record<PlantType, string[]> = {
  solar: ["timestamp", "output_mw"],
  hydro: ["timestamp", "output_mw"],
  nuclear: ["timestamp", "output_mw"],
  thermal: ["timestamp", "output_mw"],
  wind: ["timestamp", "output_mw"],
}

const OPTIONAL_COLUMNS: Record<PlantType, string[]> = {
  solar: ["temperature", "irradiance", "cloud_cover"],
  hydro: ["water_level", "flow_rate"],
  nuclear: ["reactor_temp", "capacity_factor"],
  thermal: ["fuel_consumption", "efficiency"],
  wind: ["wind_speed", "wind_direction", "temperature"],
}

export async function parseCSV(file: File): Promise<CSVParseResult> {
  return new Promise((resolve) => {
    const errors: string[] = []

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: true,
      transformHeader: (header) => header.trim().toLowerCase(),
      complete: (results) => {
        const data = results.data as CSVRow[]
        const columns = (results.meta.fields || []).map((c) => c.trim().toLowerCase())

        if (results.errors.length > 0) {
          results.errors.forEach((err) => {
            errors.push(`Row ${err.row}: ${err.message}`)
          })
        }

        resolve({
          success: errors.length === 0,
          data,
          errors,
          rowCount: data.length,
          columns,
        })
      },
      error: (error) => {
        resolve({
          success: false,
          data: [],
          errors: [error.message],
          rowCount: 0,
          columns: [],
        })
      },
    })
  })
}

export function validateCSV(
  result: CSVParseResult,
  plantType: PlantType
): CSVValidationResult {
  const errors: string[] = []
  const warnings: string[] = []
  let duplicateTimestamps = 0
  let missingIntervals = 0

  const required = REQUIRED_COLUMNS[plantType]
  const optional = OPTIONAL_COLUMNS[plantType]
  const normalizedCols = result.columns.map((c) => c.trim().toLowerCase())

  for (const col of required) {
    if (!normalizedCols.includes(col)) {
      errors.push(`Missing required column: "${col}"`)
    }
  }

  for (const col of optional) {
    if (!normalizedCols.includes(col)) {
      warnings.push(`Optional column "${col}" not found - some features may be limited`)
    }
  }

  if (result.data.length === 0) {
    errors.push("CSV file contains no data rows")
  } else {
    const invalidTimestamps = result.data.filter(
      (row) => !row.timestamp || isNaN(Date.parse(String(row.timestamp)))
    )
    if (invalidTimestamps.length > 0) {
      errors.push(`${invalidTimestamps.length} rows have invalid timestamps`)
    }

    const invalidOutputs = result.data.filter(
      (row) =>
        typeof row.output_mw !== "number" || !Number.isFinite(row.output_mw)
    )
    if (invalidOutputs.length > 0) {
      errors.push(`${invalidOutputs.length} rows have missing, non-numeric, or non-finite output_mw`)
    }

    const negativeOutputs = result.data.filter(
      (row) => typeof row.output_mw === "number" && Number.isFinite(row.output_mw) && row.output_mw < 0
    )
    if (negativeOutputs.length > 0) {
      warnings.push(`${negativeOutputs.length} rows have negative output values`)
    }

    // Check duplicates & 15-minute intervals
    const parsedTimes = result.data
      .map((row) => Date.parse(String(row.timestamp)))
      .filter((t) => !isNaN(t))

    const isSorted = parsedTimes.every((t, i) => i === 0 || t >= parsedTimes[i - 1])
    if (!isSorted) {
      warnings.push("Timestamps are not in ascending chronological order (backend will sort)")
    }

    const sortedTimes = [...parsedTimes].sort((a, b) => a - b)
    const seen = new Set<number>()
    for (const t of sortedTimes) {
      if (seen.has(t)) duplicateTimestamps++
      seen.add(t)
    }
    if (duplicateTimestamps > 0) {
      errors.push(`${duplicateTimestamps} duplicate timestamp(s) detected`)
    }

    const expectedMs = 15 * 60 * 1000
    for (let i = 1; i < sortedTimes.length; i++) {
      const diff = sortedTimes[i] - sortedTimes[i - 1]
      if (diff > expectedMs) {
        missingIntervals += Math.max(0, Math.round(diff / expectedMs) - 1)
      }
    }
    if (missingIntervals > 0) {
      warnings.push(`${missingIntervals} missing 15-minute interval(s) detected`)
    }
  }

  const meetsMinHistory = errors.length === 0 && result.data.length >= MIN_XGBOOST_HISTORY_SAMPLES
  if (errors.length === 0 && !meetsMinHistory) {
    warnings.push(
      `File has ${result.data.length} rows; XGBoost forecasting requires at least ${MIN_XGBOOST_HISTORY_SAMPLES} 15-minute observations (1 week).`
    )
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    duplicateTimestamps,
    missingIntervals,
    meetsMinHistory,
  }
}

export function getDataSummary(data: CSVRow[]): {
  startDate: string
  endDate: string
  rowCount: number
  avgOutput: number
  maxOutput: number
  minOutput: number
} {
  if (data.length === 0) {
    return {
      startDate: "",
      endDate: "",
      rowCount: 0,
      avgOutput: 0,
      maxOutput: 0,
      minOutput: 0,
    }
  }

  const timestamps = data
    .map((row) => new Date(row.timestamp))
    .filter((d) => !isNaN(d.getTime()))
    .sort((a, b) => a.getTime() - b.getTime())

  const outputs = data
    .map((row) => row.output_mw)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v))

  return {
    startDate: timestamps[0]?.toISOString() || "",
    endDate: timestamps[timestamps.length - 1]?.toISOString() || "",
    rowCount: data.length,
    avgOutput: outputs.length ? outputs.reduce((a, b) => a + b, 0) / outputs.length : 0,
    maxOutput: outputs.length ? Math.max(...outputs) : 0,
    minOutput: outputs.length ? Math.min(...outputs) : 0,
  }
}
