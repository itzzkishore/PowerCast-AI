/**
 * Focused Stage 2 frontend tests (uses mocked fetch — does NOT contact live servers).
 */

import {
  validateCSV,
  MIN_XGBOOST_HISTORY_SAMPLES,
  type CSVParseResult,
} from "@/lib/utils/csv-parser"
import { calculateInferenceMetrics } from "@/lib/store/plant-session-store"
import {
  fetchForecast,
  fetchPersistedForecast,
  ForecastApiError,
} from "@/lib/services/forecast-service"

function makeRows(count: number, startIso = "2024-06-01T00:00:00Z") {
  const start = Date.parse(startIso)
  return Array.from({ length: count }, (_, i) => ({
    timestamp: new Date(start + i * 15 * 60 * 1000).toISOString(),
    output_mw: 1000 + i,
  }))
}

describe("Stage 2 CSV pre-validation", () => {
  it("flags duplicates, invalid outputs, and min 672 history requirement", () => {
    const shortData = makeRows(10)
    shortData[5].timestamp = shortData[4].timestamp
    shortData[2].output_mw = Number.NaN

    const parsed: CSVParseResult = {
      success: true,
      data: shortData,
      errors: [],
      rowCount: shortData.length,
      columns: ["timestamp", "output_mw"],
    }

    const res = validateCSV(parsed, "solar")
    expect(res.isValid).toBe(false)
    expect(res.duplicateTimestamps).toBe(1)
    expect(res.meetsMinHistory).toBe(false)
    expect(res.errors.some((e) => e.includes("duplicate"))).toBe(true)
    expect(res.errors.some((e) => e.includes("non-finite"))).toBe(true)
  })

  it("marks clean 672-row CSV as ready for XGBoost", () => {
    const rows = makeRows(MIN_XGBOOST_HISTORY_SAMPLES)
    const parsed: CSVParseResult = {
      success: true,
      data: rows,
      errors: [],
      rowCount: rows.length,
      columns: ["timestamp", "output_mw"],
    }
    const res = validateCSV(parsed, "thermal")
    expect(res.isValid).toBe(true)
    expect(res.meetsMinHistory).toBe(true)
    expect(res.missingIntervals).toBe(0)
  })
})

describe("calculateInferenceMetrics", () => {
  it("does not invent hardcoded 97.2% accuracy or 95% confidence", () => {
    const rows = makeRows(4).map((r) => ({
      timestamp: r.timestamp,
      output_mw: r.output_mw,
      q10: r.output_mw - 50,
      q50: r.output_mw,
      q90: r.output_mw + 50,
    }))
    const metrics = calculateInferenceMetrics(rows, 2000, null)
    expect(metrics.modelAccuracy).toBeNull()
    expect(metrics.confidenceLevel).toBeNull()

    const withMeta = calculateInferenceMetrics(rows, 2000, {
      model_type: "xgboost",
      horizon_hours: 1,
      interval_minutes: 15,
      generated_at: "2024-06-01T01:00:00Z",
      confidence: 0.9,
      test_mape: 2.5,
    })
    expect(withMeta.confidenceLevel).toBe(90)
    expect(withMeta.modelAccuracy).toBe(97.5)
  })
})

describe("Stage 2 forecast service error handling (mocked fetch)", () => {
  const origFetch = global.fetch

  afterEach(() => {
    global.fetch = origFetch
  })

  it("propagates backend errors without silently returning mock predictions", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({
        error: "database_unavailable",
        message: "Supabase not configured",
      }),
    }) as unknown as typeof fetch

    await expect(fetchPersistedForecast("SOUTH_TN_TNEB", 24)).rejects.toMatchObject({
      name: "ForecastApiError",
      status: 503,
      code: "database_unavailable",
    })
  })

  it("reports backend_unavailable when fetch throws", async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error("ECONNREFUSED")) as unknown as typeof fetch

    await expect(fetchForecast("load", 500, 24, makeRows(10), "SOUTH_TN_TNEB")).rejects.toBeInstanceOf(
      ForecastApiError
    )
    await expect(fetchForecast("load", 500, 24, makeRows(10), "SOUTH_TN_TNEB")).rejects.toMatchObject({
      code: "backend_unavailable",
      status: 503,
    })
  })

  it("returns normalized real 96-step forecast on success", async () => {
    const mockPreds = makeRows(96).map((r) => ({
      timestamp: r.timestamp,
      point: r.output_mw,
      q10: r.output_mw - 100,
      q90: r.output_mw + 100,
    }))
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        forecast: mockPreds,
        metadata: {
          model_type: "xgboost",
          region_code: "SOUTH_TN_TNEB",
          horizon_hours: 24,
          interval_minutes: 15,
          generated_at: "2024-06-08T00:00:00Z",
          confidence: 0.9,
          source: "xgboost",
          persisted: false,
        },
      }),
    }) as unknown as typeof fetch

    const res = await fetchForecast("load", 16000, 24, makeRows(672), "SOUTH_TN_TNEB")
    expect(res.forecast).toHaveLength(96)
    expect(res.metadata.region_code).toBe("SOUTH_TN_TNEB")
    expect(res.metadata.source).toBe("xgboost")
  })
})
