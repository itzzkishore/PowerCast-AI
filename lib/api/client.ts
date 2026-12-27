/**
 * Powercast AI — Typed API Client
 * All endpoints aligned with actual FastAPI backend routes.
 *
 * Backend base URL is set via NEXT_PUBLIC_API_URL env variable.
 * Defaults to http://localhost:8000 for local development.
 */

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
    // Ignore session lookup failures; backend will respond with 401
  }
  return {}
}

class APIClient {
  private baseURL: string

  constructor(baseURL: string) {
    this.baseURL = baseURL
  }

  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const url = `${this.baseURL}${endpoint}`
    const authHeaders = await getAuthHeaders()
    const headers: HeadersInit = {
      "Content-Type": "application/json",
      ...authHeaders,
      ...options.headers,
    }

    const response = await fetch(url, { ...options, headers })

    if (!response.ok) {
      const error = await response.json().catch(() => ({}))
      const detail = error?.detail || error?.message || `API Error: ${response.status} ${response.statusText}`
      // Stringify if detail is an object (FastAPI validation errors)
      throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail))
    }

    return response.json()
  }

  get<T>(endpoint: string): Promise<T> {
    return this.request<T>(endpoint, { method: "GET" })
  }

  post<T>(endpoint: string, data: unknown): Promise<T> {
    return this.request<T>(endpoint, {
      method: "POST",
      body: JSON.stringify(data),
    })
  }

  patch<T>(endpoint: string, data?: unknown): Promise<T> {
    return this.request<T>(endpoint, {
      method: "PATCH",
      body: data ? JSON.stringify(data) : undefined,
    })
  }

  put<T>(endpoint: string, data: unknown): Promise<T> {
    return this.request<T>(endpoint, {
      method: "PUT",
      body: JSON.stringify(data),
    })
  }

  delete<T>(endpoint: string): Promise<T> {
    return this.request<T>(endpoint, { method: "DELETE" })
  }

  async uploadFile<T>(
    endpoint: string,
    file: File,
    metadata: Record<string, string>
  ): Promise<T> {
    const formData = new FormData()
    formData.append("file", file)
    Object.entries(metadata).forEach(([key, value]) => {
      formData.append(key, value)
    })

    const authHeaders = await getAuthHeaders()
    const response = await fetch(`${this.baseURL}${endpoint}`, {
      method: "POST",
      headers: authHeaders,
      body: formData,
      // NOTE: Do NOT set Content-Type here — browser sets multipart boundary automatically
    })

    if (!response.ok) {
      const error = await response.json().catch(() => ({}))
      const detail = error?.detail || error?.message || `Upload Error: ${response.status}`
      throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail))
    }

    return response.json()
  }
}

export const apiClient = new APIClient(API_BASE)

/**
 * Typed API endpoints — aligned with FastAPI backend routes.
 *
 * Backend API prefix: /api/v1/
 * Health check:       /health  (no /api/v1/ prefix)
 */
export const api = {
  // ── Health ────────────────────────────────────────────────────────────────
  health: () => apiClient.get<{ status: string; mode: string }>("/health"),

  // ── Plants ────────────────────────────────────────────────────────────────
  plants: {
    list: (params?: { type?: string; status?: string; limit?: number }) => {
      const qs = params
        ? "?" + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString()
        : ""
      return apiClient.get<{ plants: unknown[]; total: number }>(`/api/v1/plants${qs}`)
    },
    get: (id: string) => apiClient.get(`/api/v1/plants/${id}`),
    create: (data: unknown) => apiClient.post("/api/v1/plants", data),
    update: (id: string, data: unknown) => apiClient.patch(`/api/v1/plants/${id}`, data),
    delete: (id: string) => apiClient.delete(`/api/v1/plants/${id}`),
    getForecast: (id: string, hours = 24) =>
      apiClient.get(`/api/v1/plants/${id}/forecast?hours=${hours}`),
    getMetrics: (id: string) => apiClient.get(`/api/v1/plants/${id}/metrics`),
  },

  // ── Forecasts ─────────────────────────────────────────────────────────────
  forecasts: {
    /**
     * GET /api/v1/forecast
     * Requires trained model + uploaded data. Returns HTTP 400 if missing.
     */
    get: (params?: { target?: string; horizon_hours?: number; region_code?: string }) => {
      const qs = params
        ? "?" + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString()
        : ""
      return apiClient.get(`/api/v1/forecast${qs}`)
    },
    /**
     * POST /api/v1/forecast/predict
     * Send plant_type + optional historical_data directly. Falls back to mock if no model.
     */
    predict: (data: {
      plant_type?: string
      capacity?: number
      horizon_hours?: number
      historical_data?: Array<{ output_mw: number }>
      region_code?: string
    }) => apiClient.post("/api/v1/forecast/predict", data),

    /** GET /api/v1/forecast/all — all targets for a region */
    getAll: (region_code = "SOUTH_TN_TNEB", horizon_hours = 24) =>
      apiClient.get(`/api/v1/forecast/all?region_code=${region_code}&horizon_hours=${horizon_hours}`),

    /** GET /api/v1/forecast/regions — list regions with trained models */
    regions: () => apiClient.get("/api/v1/forecast/regions"),

    /** GET /api/v1/forecast/accuracy */
    accuracy: (region_code = "SOUTH_TN_TNEB") =>
      apiClient.get(`/api/v1/forecast/accuracy?region_code=${region_code}`),

    /** GET /api/v1/forecast/data-summary */
    dataSummary: (region_code = "SOUTH_TN_TNEB") =>
      apiClient.get(`/api/v1/forecast/data-summary?region_code=${region_code}`),
  },

  // ── Data Upload ───────────────────────────────────────────────────────────
  data: {
    /** POST /api/v1/data — upload CSV file */
    upload: (file: File, regionCode = "SOUTH_TN_TNEB", plantId?: string) => {
      const metadata: Record<string, string> = { region_code: regionCode }
      if (plantId) metadata.plant_id = plantId
      return apiClient.uploadFile("/api/v1/data", file, metadata)
    },

    /** POST /api/v1/data/validate — validate CSV before upload */
    validate: (file: File) => apiClient.uploadFile("/api/v1/data/validate", file, {}),

    /** GET /api/v1/data — list uploads */
    list: (params?: { status?: string; plant_id?: string; limit?: number }) => {
      const qs = params
        ? "?" + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString()
        : ""
      return apiClient.get(`/api/v1/data${qs}`)
    },

    /** GET /api/v1/data/{id} */
    get: (id: string) => apiClient.get(`/api/v1/data/${id}`),

    /** DELETE /api/v1/data/{id} */
    delete: (id: string) => apiClient.delete(`/api/v1/data/${id}`),

    /** POST /api/v1/data/realtime — ingest real-time ESP32/SCADA data */
    ingestRealtime: (data: {
      device_id: string
      timestamp: string
      output_mw: number
      temperature?: number
      humidity?: number
      region_code?: string
    }) => apiClient.post("/api/v1/data/realtime", data),
  },

  // ── Optimization ──────────────────────────────────────────────────────────
  optimization: {
    /** GET /api/v1/optimization — list all suggestions */
    list: (params?: { type?: string; priority?: string; status?: string }) => {
      const qs = params
        ? "?" + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString()
        : ""
      return apiClient.get(`/api/v1/optimization${qs}`)
    },

    /** GET /api/v1/optimization/summary */
    summary: () => apiClient.get("/api/v1/optimization/summary"),

    /** POST /api/v1/optimization/generate */
    generate: (count = 6) =>
      apiClient.post(`/api/v1/optimization/generate?count=${encodeURIComponent(String(count))}`, null),

    /** PATCH /api/v1/optimization/{id}/apply */
    apply: (suggestionId: string) =>
      apiClient.patch(`/api/v1/optimization/${suggestionId}/apply`),

    /** PATCH /api/v1/optimization/{id}/dismiss */
    dismiss: (suggestionId: string) =>
      apiClient.patch(`/api/v1/optimization/${suggestionId}/dismiss`),

    /** DELETE /api/v1/optimization/{id} */
    delete: (suggestionId: string) =>
      apiClient.delete(`/api/v1/optimization/${suggestionId}`),
  },

  // ── Grid Status ───────────────────────────────────────────────────────────
  grid: {
    status: () => apiClient.get("/api/v1/grid/status"),
    reserves: () => apiClient.get("/api/v1/grid/reserves"),
    uncertainty: () => apiClient.get("/api/v1/grid/uncertainty"),
    optimization: () => apiClient.get("/api/v1/grid/optimization"),
  },

  // ── Assets ────────────────────────────────────────────────────────────────
  assets: {
    list: (params?: { asset_type?: string; status?: string }) => {
      const qs = params
        ? "?" + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString()
        : ""
      return apiClient.get(`/api/v1/assets${qs}`)
    },
    get: (id: string) => apiClient.get(`/api/v1/assets/${id}`),
    summary: () => apiClient.get("/api/v1/assets/summary/by-type"),
  },

  // ── Patterns ──────────────────────────────────────────────────────────────
  patterns: {
    list: () => apiClient.get("/api/v1/patterns"),
    library: () => apiClient.get("/api/v1/patterns/library"),
    get: (id: string) => apiClient.get(`/api/v1/patterns/${id}`),
  },

  // ── Scenarios ─────────────────────────────────────────────────────────────
  scenarios: {
    list: (n_scenarios = 1000) =>
      apiClient.get(`/api/v1/scenarios?n_scenarios=${n_scenarios}`),
    heatmap: () => apiClient.get("/api/v1/scenarios/heatmap"),
    strategies: () => apiClient.get("/api/v1/scenarios/optimization-strategies"),
  },
}
