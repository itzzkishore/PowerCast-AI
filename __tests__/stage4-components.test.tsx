/**
 * Focused Stage 4 frontend honesty & integration tests (mocked fetch).
 */
import { render, screen, waitFor, fireEvent } from "@testing-library/react"
import { CommandCenter } from "@/components/dashboard/command-center"
import { PlantsTab } from "@/components/plants/plants-tab"
import { OptimizeTab } from "@/components/optimization/optimize-tab"
import { ScenariosPatternsTab } from "@/components/scenarios/scenarios-patterns-tab"
import { ScadaConnector } from "@/components/settings/scada-connector"

// Minimal Recharts ResponsiveContainer mock for jsdom
jest.mock("recharts", () => {
  const React = require("react")
  const Mock = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>
  return {
    ResponsiveContainer: Mock,
    AreaChart: Mock,
    Area: () => null,
    XAxis: () => null,
    YAxis: () => null,
    CartesianGrid: () => null,
    Tooltip: () => null,
  }
})

describe("Stage 4 frontend honesty and connected workflows (mocked fetch)", () => {
  const origFetch = global.fetch

  afterEach(() => {
    global.fetch = origFetch
    jest.clearAllMocks()
  })

  it("CommandCenter clearly labels simulated grid values and live/simulated weather", async () => {
    global.fetch = jest.fn().mockImplementation((url: string) => {
      if (url.includes("/api/forecast")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            status: "degraded",
            backend: "degraded",
            health: { model_loaded: true, database_connected: false },
          }),
        })
      }
      if (url.includes("/api/weather")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            temperature: 30.1,
            humidity: 62,
            windSpeed: 4.2,
            cloudCover: 35,
            condition: "Simulated weather",
            fetchedAt: new Date().toISOString(),
            source: "simulated_fallback",
            isSimulated: true,
            warning: "OPENWEATHERMAP_API_KEY not configured",
          }),
        })
      }
      if (url.includes("/api/v1/grid/status")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ current_load_mw: 12000, frequency_hz: 50.0, generation_mw: 12100 }),
        })
      }
      return Promise.resolve({ ok: true, json: async () => ({}) })
    }) as unknown as typeof fetch

    render(<CommandCenter />)
    await waitFor(() => {
      expect(screen.getByText(/NO LIVE SCADA OR INDIAN GRID FEED/i)).toBeInTheDocument()
      expect(screen.getAllByText(/SIMULATED/i).length).toBeGreaterThanOrEqual(3)
      expect(screen.queryByText(/98\.4%/i)).not.toBeInTheDocument()
      expect(screen.queryByText(/AES_XTS_256/i)).not.toBeInTheDocument()
    })
  })

  it("OptimizeTab removes fake CHF savings and states Apply does not control real equipment", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        suggestions: [
          {
            id: "sug-1",
            type: "efficiency",
            priority: "high",
            title: "TEST_SUGGESTION",
            description: "Advisory description",
            status: "pending",
            metadata: { source: "template" },
          },
        ],
        total: 1,
      }),
    }) as unknown as typeof fetch

    render(<OptimizeTab />)
    await waitFor(() => {
      expect(screen.getByText(/ADVISORY ONLY/i)).toBeInTheDocument()
      expect(screen.getByText(/TEST_SUGGESTION/i)).toBeInTheDocument()
      expect(screen.queryByText(/28,420\.00 CHF/i)).not.toBeInTheDocument()
    })
  })

  it("PlantsTab loads plants from backend and supports Add Plant form", async () => {
    global.fetch = jest.fn().mockImplementation((url: string) => {
      if (url.includes("/api/forecast")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ health: { database_connected: false } }),
        })
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({
          plants: [
            {
              id: "p1",
              name: "Tuticorin Test Plant",
              type: "thermal",
              capacity_mw: 1000,
              current_output_mw: 750,
              status: "online",
            },
          ],
          total: 1,
        }),
      })
    }) as unknown as typeof fetch

    render(<PlantsTab />)
    await waitFor(() => {
      expect(screen.getByText("Tuticorin Test Plant")).toBeInTheDocument()
      expect(screen.getByText(/IN-MEMORY MOCK DATABASE ACTIVE/i)).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole("button", { name: /Add Plant/i }))
    expect(screen.getByText("Add New Plant")).toBeInTheDocument()
  })

  it("ScenariosPatternsTab clearly labels simulated scenarios and static patterns", async () => {
    global.fetch = jest.fn().mockImplementation((url: string) => {
      if (url.includes("/strategies")) {
        return Promise.resolve({ ok: true, json: async () => ({ strategies: [{ name: "Conservative", description: "Static text" }] }) })
      }
      if (url.includes("/scenarios")) {
        return Promise.resolve({ ok: true, json: async () => ({ n_scenarios: 200 }) })
      }
      return Promise.resolve({ ok: true, json: async () => ({ patterns: [{ id: "pat1", name: "Evening Peak", description: "Static entry" }] }) })
    }) as unknown as typeof fetch

    render(<ScenariosPatternsTab />)
    await waitFor(() => {
      expect(screen.getByText(/SIMULATED & STATIC CATALOG/i)).toBeInTheDocument()
      expect(screen.getByText(/STATIC \(NOT LEARNED\)/i)).toBeInTheDocument()
      expect(screen.getByText("Evening Peak")).toBeInTheDocument()
    })
  })

  it("ScadaConnector never simulates a successful live connection", async () => {
    render(<ScadaConnector />)
    expect(screen.getByText("NOT IMPLEMENTED")).toBeInTheDocument()
    expect(screen.getByText("Disconnected")).toBeInTheDocument()
    const testBtn = screen.getByRole("button", { name: /Test/i })
    fireEvent.click(testBtn)
    await waitFor(() => {
      expect(screen.getByText(/not implemented in this backend/i)).toBeInTheDocument()
      expect(screen.getByText("Disconnected")).toBeInTheDocument()
    })
  })
})
