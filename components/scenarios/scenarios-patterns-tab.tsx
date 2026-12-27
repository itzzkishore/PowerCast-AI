"use client"

import { useState, useEffect, useCallback } from "react"
import { NeuCard, NeuCardHeader, NeuCardTitle, NeuCardContent } from "@/components/ui/neu-card"
import { NeuButton } from "@/components/ui/neu-button"
import { Layers, RefreshCw, AlertTriangle, AlertCircle, BookOpen } from "lucide-react"
import { cn } from "@/lib/utils"
import { api } from "@/lib/api/client"

interface ScenarioStats {
  n_scenarios?: number
  horizon_hours?: number
  mean_load_mw?: number
  std_load_mw?: number
  p10_mw?: number
  p90_mw?: number
  strategies?: Array<{ name?: string; description?: string; risk?: string }>
  [key: string]: unknown
}

interface PatternEntry {
  id?: string
  name?: string
  description?: string
  category?: string
  frequency?: string
  [key: string]: unknown
}

export function ScenariosPatternsTab() {
  const [scenarios, setScenarios] = useState<ScenarioStats | null>(null)
  const [strategies, setStrategies] = useState<Array<{ name?: string; title?: string; description?: string }>>([])
  const [patterns, setPatterns] = useState<PatternEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [scenRes, stratRes, patRes] = await Promise.all([
        api.scenarios.list(200) as Promise<ScenarioStats>,
        api.scenarios.strategies() as Promise<{ strategies?: Array<{ name?: string; title?: string; description?: string }> } | Array<{ name?: string; title?: string; description?: string }>>,
        api.patterns.list() as Promise<{ patterns?: PatternEntry[] } | PatternEntry[]>,
      ])
      setScenarios(scenRes || null)
      setStrategies(Array.isArray(stratRes) ? stratRes : stratRes?.strategies || [])
      setPatterns(Array.isArray(patRes) ? patRes : patRes?.patterns || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load scenarios/patterns from backend.")
      setScenarios(null)
      setStrategies([])
      setPatterns([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const scenarioStats =
    ((scenarios as Record<string, unknown>)?.statistics as Record<string, unknown> | undefined) ??
    ((scenarios as Record<string, unknown>)?.summary as Record<string, unknown> | undefined)
  const scenarioPercentiles = (scenarios as Record<string, unknown>)?.percentiles as Record<string, unknown> | undefined
  const scenarioCount =
    (scenarios as Record<string, unknown>)?.n_scenarios ??
    (Array.isArray((scenarios as Record<string, unknown>)?.scenarios)
      ? ((scenarios as Record<string, unknown>).scenarios as unknown[]).length
      : "—")

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl data-mono font-bold text-(--text-primary) mb-1">
            Scenarios &amp; Pattern Library
          </h2>
          <p className="text-[10px] font-black uppercase tracking-widest text-(--text-muted)">
            Simulated Monte Carlo scenarios &amp; static catalog descriptions
          </p>
        </div>
        <NeuButton variant="ghost" size="sm" onClick={loadData} aria-label="Refresh scenarios and patterns">
          <RefreshCw className={cn("w-4 h-4 mr-1.5", loading && "animate-spin")} />
          Refresh
        </NeuButton>
      </div>

      {/* Honest Simulation Disclaimer */}
      <div className="p-3 border border-(--accent-warning) bg-(--accent-warning)/10 flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
        <AlertTriangle className="w-4 h-4 text-(--accent-warning) shrink-0" />
        <span>
          SIMULATED &amp; STATIC CATALOG — Scenarios are random Monte Carlo samples from DataService (not linked to a dispatch optimizer). Patterns are static descriptions with NO adaptive learning loop active.
        </span>
      </div>

      {error && (
        <div className="p-4 border border-(--accent-danger) bg-(--accent-danger)/10 flex items-center gap-2 text-[10px] font-black text-(--text-primary)">
          <AlertCircle className="w-4 h-4 text-(--accent-danger) shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Scenarios Card */}
        <NeuCard variant="raised" padding="lg">
          <NeuCardHeader>
            <div className="flex items-center justify-between w-full">
              <div className="flex items-center gap-2">
                <Layers className="w-5 h-5 text-(--accent-primary)" />
                <NeuCardTitle>Scenario Simulations</NeuCardTitle>
              </div>
              <span className="px-2 py-0.5 text-[8px] font-black uppercase border border-(--accent-warning) text-(--accent-warning)">
                SIMULATED
              </span>
            </div>
          </NeuCardHeader>
          <NeuCardContent>
            {loading ? (
              <p className="text-[10px] font-black uppercase text-(--text-muted) py-6">
                Loading scenarios...
              </p>
            ) : !scenarios ? (
              <p className="text-[10px] font-black uppercase text-(--text-muted) py-6">
                No scenario data available.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 text-[10px] font-black uppercase tracking-widest">
                  <div className="p-3 bg-(--surface-elevated) border border-(--border-default)">
                    <span className="text-(--text-muted) block text-[8px]">Generated Samples</span>
                    <span className="text-base data-mono text-(--text-primary)">
                      {String(scenarioCount)}
                    </span>
                  </div>
                  <div className="p-3 bg-(--surface-elevated) border border-(--border-default)">
                    <span className="text-(--text-muted) block text-[8px]">Mean Load</span>
                    <span className="text-base data-mono text-(--text-primary)">
                      {typeof scenarioStats?.mean === "number"
                        ? `${Math.round(scenarioStats.mean).toLocaleString()} MW`
                        : "—"}
                    </span>
                  </div>
                  {typeof scenarioPercentiles?.p10 === "number" && (
                    <div className="p-3 bg-(--surface-elevated) border border-(--border-default)">
                      <span className="text-(--text-muted) block text-[8px]">P10 Draw</span>
                      <span className="text-base data-mono text-(--text-primary)">
                        {Math.round(scenarioPercentiles.p10).toLocaleString()} MW
                      </span>
                    </div>
                  )}
                  {typeof scenarioPercentiles?.p90 === "number" && (
                    <div className="p-3 bg-(--surface-elevated) border border-(--border-default)">
                      <span className="text-(--text-muted) block text-[8px]">P90 Draw</span>
                      <span className="text-base data-mono text-(--text-primary)">
                        {Math.round(scenarioPercentiles.p90).toLocaleString()} MW
                      </span>
                    </div>
                  )}
                </div>
                {strategies.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
                      Static Strategy Descriptions
                    </p>
                    {strategies.map((st, i) => (
                      <div key={i} className="p-3 border border-(--border-default) bg-(--surface-elevated)">
                        <p className="text-[10px] font-black text-(--text-primary) uppercase">
                          {st.name || st.title || `Strategy ${i + 1}`}
                        </p>
                        {st.description && (
                          <p className="text-[10px] text-(--text-secondary) mt-1">{st.description}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </NeuCardContent>
        </NeuCard>

        {/* Patterns Card */}
        <NeuCard variant="raised" padding="lg">
          <NeuCardHeader>
            <div className="flex items-center justify-between w-full">
              <div className="flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-(--accent-primary)" />
                <NeuCardTitle>Pattern Reference Catalog</NeuCardTitle>
              </div>
              <span className="px-2 py-0.5 text-[8px] font-black uppercase border border-(--border-default) text-(--text-muted)">
                STATIC (NOT LEARNED)
              </span>
            </div>
          </NeuCardHeader>
          <NeuCardContent>
            {loading ? (
              <p className="text-[10px] font-black uppercase text-(--text-muted) py-6">
                Loading pattern catalog...
              </p>
            ) : patterns.length === 0 ? (
              <p className="text-[10px] font-black uppercase text-(--text-muted) py-6">
                No pattern entries returned by backend.
              </p>
            ) : (
              <div className="space-y-2.5">
                {patterns.map((p, idx) => (
                  <div key={p.id || idx} className="p-3 border border-(--border-default) bg-(--surface-elevated)">
                    <p className="text-[10px] font-black text-(--text-primary) uppercase">
                      {p.name || p.id || `Pattern ${idx + 1}`}
                    </p>
                    {p.description && (
                      <p className="text-[10px] text-(--text-secondary) mt-1">{p.description}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </NeuCardContent>
        </NeuCard>
      </div>
    </div>
  )
}
