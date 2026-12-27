/**
 * Forecast & Pipeline Service
 *
 * Typed helpers for the real Stage 2 pipeline:
 * CSV validation -> backend upload (Supabase) -> historical retrieval -> XGBoost inference.
 * No silent mock fallbacks.
 */

import type { ForecastDataPoint, ForecastMetadata } from "@/lib/store/plant-session-store"
import type { PlantType } from "@/lib/types/plant"
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase/client"

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"

async function getAuthHeaders(): Promise<Record<string, string>> {
  if (!isSupabaseConfigured || typeof window === "undefined") {
    return {}
  }
  const supabase = getSupabaseClient()
  if (!supabase) return {}
  try {
    const { data: { session } } = await supabase.auth.getSession()
    if (session?.access_token) {
      return { Authorization: `Bearer ${session.access_token}` }
    }
  } catch {
    // Let backend enforce 401 when token cannot be read
  }
  return {}
}

export class ForecastApiError extends Error {
  status: number
  code: string
  detail?: unknown

  constructor(message: string, status: number, code: string = "api_error", detail?: unknown) {
    super(message)
    this.name = "ForecastApiError"
    this.status = status
    this.code = code
    this.detail = detail
  }
}

export interface ForecastResponse {
  forecast: ForecastDataPoint[]
  metadata: ForecastMetadata
}

export interface RegionInfoDTO {
  status: string
  region_code: string
  timezone?: string
  trained_at?: string | null
  capacity_scale?: number | null
  artifact_path?: string | null
  is_default?: boolean
  is_backup_filename?: boolean
  metrics?: Record<string, number>
  is_cached?: boolean
  training_required?: boolean
  load_error?: string | null
  warnings?: string[]
}

export interface RegionsResponse {
  regions: RegionInfoDTO[]
  total: number
  discovery_errors?: Record<string, string>
  load_errors?: Record<string, string>
}

export interface BackendUploadResponse {
  id: string
  user_id: string
  plant_id?: string | null
  region_code?: string | null
  filename: string
  file_size: number
  rows_count: number
  status: "processing" | "completed" | "failed"
  error_message?: string | null
  metadata: Record<string, unknown>
  uploaded_at: string
  processed_at?: string | null
}

function normalizePredictions(raw: Array<{
  timestamp: string
  output_mw?: number
  point?: number
  q10: number
  q50?: number
  q90: number
}>): ForecastDataPoint[] {
  return raw.map((point) => {
    const value = point.output_mw ?? point.point ?? point.q50 ?? 0
    return {
      timestamp: point.timestamp,
      output_mw: value,
      q10: point.q10,
      q50: point.q50 ?? value,
      q90: point.q90,
    }
  })
}

async function parseErrorResponse(response: Response, fallbackMsg: string): Promise<ForecastApiError> {
  const payload = await response.json().catch(() => ({}))
  const detail = payload?.detail
  const code =
    (typeof detail === "object" && detail?.error) ||
    payload?.error ||
    `http_${response.status}`
  const message =
    (typeof detail === "object" && detail?.message) ||
    (typeof detail === "string" && detail) ||
    payload?.message ||
    fallbackMsg
  return new ForecastApiError(message, response.status, String(code), detail)
}

/**
 * Fetch available regional models from FastAPI registry.
 */
export async function fetchAvailableRegions(): Promise<RegionsResponse> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}/api/v1/forecast/regions`, {
      signal: AbortSignal.timeout(8000),
    })
  } catch {
    throw new ForecastApiError(
      `Cannot reach FastAPI backend at ${API_BASE}.`,
      503,
      "backend_unavailable"
    )
  }

  if (!response.ok) {
    throw await parseErrorResponse(response, `Failed to load regions (${response.status})`)
  }
  return response.json()
}

/**
 * Upload a CSV file to FastAPI POST /api/v1/data (persists to Supabase when configured).
 */
export async function uploadCSVToBackend(
  file: File,
  regionCode: string,
  plantId?: string
): Promise<BackendUploadResponse> {
  const formData = new FormData()
  formData.append("file", file)
  formData.append("region_code", regionCode)
  if (plantId) formData.append("plant_id", plantId)

  let response: Response
  try {
    const authHeaders = await getAuthHeaders()
    response = await fetch(`${API_BASE}/api/v1/data`, {
      method: "POST",
      headers: authHeaders,
      body: formData,
      signal: AbortSignal.timeout(60000),
    })
  } catch {
    throw new ForecastApiError(
      `Cannot reach FastAPI backend at ${API_BASE}. File was not uploaded.`,
      503,
      "backend_unavailable"
    )
  }

  if (!response.ok) {
    throw await parseErrorResponse(response, `Upload failed (${response.status})`)
  }

  return response.json()
}

/**
 * Fetch upload history from FastAPI GET /api/v1/data.
 */
export async function fetchUploadsList(): Promise<{
  uploads: BackendUploadResponse[]
  total: number
  database_configured: boolean
}> {
  let response: Response
  try {
    const authHeaders = await getAuthHeaders()
    response = await fetch(`${API_BASE}/api/v1/data`, {
      headers: authHeaders,
      signal: AbortSignal.timeout(10000),
    })
  } catch {
    throw new ForecastApiError(
      `Cannot reach FastAPI backend at ${API_BASE}.`,
      503,
      "backend_unavailable"
    )
  }
  if (!response.ok) {
    throw await parseErrorResponse(response, `Failed to load uploads (${response.status})`)
  }
  return response.json()
}

/**
 * Delete an upload record via FastAPI DELETE /api/v1/data/{id}.
 */
export async function deleteUploadRecord(uploadId: string): Promise<void> {
  let response: Response
  try {
    const authHeaders = await getAuthHeaders()
    response = await fetch(`${API_BASE}/api/v1/data/${encodeURIComponent(uploadId)}`, {
      method: "DELETE",
      headers: authHeaders,
      signal: AbortSignal.timeout(10000),
    })
  } catch {
    throw new ForecastApiError(
      `Cannot reach FastAPI backend at ${API_BASE}.`,
      503,
      "backend_unavailable"
    )
  }
  if (!response.ok) {
    throw await parseErrorResponse(response, `Delete failed (${response.status})`)
  }
}

/**
 * Fetch persisted XGBoost load forecast from FastAPI GET /api/v1/forecast.
 * Uses stored Supabase historical observations — never returns mock data.
 */
export async function fetchPersistedForecast(
  regionCode: string,
  horizonHours: number = 24,
  plantId?: string
): Promise<ForecastResponse> {
  const params = new URLSearchParams({
    target: "load",
    region_code: regionCode,
    horizon_hours: String(horizonHours),
  })
  if (plantId) params.set("plant_id", plantId)

  let response: Response
  try {
    const authHeaders = await getAuthHeaders()
    response = await fetch(`${API_BASE}/api/v1/forecast?${params.toString()}`, {
      headers: authHeaders,
      signal: AbortSignal.timeout(30000),
    })
  } catch {
    throw new ForecastApiError(
      `Cannot reach FastAPI backend at ${API_BASE}.`,
      503,
      "backend_unavailable"
    )
  }

  if (!response.ok) {
    throw await parseErrorResponse(response, `Forecast request failed (${response.status})`)
  }

  const data = await response.json()
  return {
    forecast: normalizePredictions(data.predictions || []),
    metadata: data.metadata,
  }
}

/**
 * Fetch forecast via Next.js /api/forecast proxy -> FastAPI POST /api/v1/forecast/predict.
 * Sends inline historical observations directly without persisting to Supabase.
 */
export async function fetchForecast(
  plantType: PlantType | "load",
  capacity: number,
  horizon: number = 24,
  historicalData?: Array<{ timestamp?: string; output_mw: number }>,
  regionCode: string = "SOUTH_TN_TNEB",
  plantId?: string
): Promise<ForecastResponse> {
  let response: Response
  try {
    const authHeaders = await getAuthHeaders()
    response = await fetch("/api/forecast", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({
        plantType,
        capacity,
        horizon,
        regionCode,
        plantId,
        historicalData,
      }),
      signal: AbortSignal.timeout(35000),
    })
  } catch {
    throw new ForecastApiError(
      "Cannot reach the forecast API proxy.",
      503,
      "backend_unavailable"
    )
  }

  if (!response.ok) {
    throw await parseErrorResponse(response, `Forecast API error (${response.status})`)
  }

  const data = await response.json()
  return {
    forecast: normalizePredictions(data.forecast || []),
    metadata: data.metadata,
  }
}

/**
 * Check backend health status via /api/forecast proxy.
 */
export async function checkBackendHealth(): Promise<{
  status: string
  backend: string
  capabilities: string[]
  health?: Record<string, unknown> | null
}> {
  try {
    const response = await fetch("/api/forecast")
    if (response.ok) {
      return await response.json()
    }
    return { status: "error", backend: "unavailable", capabilities: [] }
  } catch {
    return { status: "error", backend: "unavailable", capabilities: [] }
  }
}
