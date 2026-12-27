"use client"

import { useState, useMemo, useEffect, useCallback } from "react"
import {
  Sparkles,
  CheckCircle,
  X,
  Zap,
  AlertCircle,
  AlertTriangle,
  Wrench,
  Calendar,
  Activity,
  ShieldCheck,
  RefreshCw,
  Trash2,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { toast } from "react-hot-toast"
import { usePlantSessionStore } from "@/lib/store/plant-session-store"
import { api } from "@/lib/api/client"

interface BackendSuggestion {
  id: string
  type: string
  priority: "high" | "medium" | "low"
  title: string
  description: string
  impact_metric?: string | null
  impact_value?: string | null
  status: "pending" | "applied" | "dismissed" | "active"
  metadata?: Record<string, unknown>
}

export function OptimizeTab() {
  const [hydrated, setHydrated] = useState(false)
  const [suggestions, setSuggestions] = useState<BackendSuggestion[]>([])
  const [loading, setLoading] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [apiError, setApiError] = useState<string | null>(null)
  const [sourceNote, setSourceNote] = useState<string | null>(null)

  const store = usePlantSessionStore()

  useEffect(() => {
    usePlantSessionStore.persist.rehydrate()
    setHydrated(true)
  }, [])

  const { forecastInitialized, plantType, plantName, capacity, generators, forecastData } = store

  const loadSuggestions = useCallback(async () => {
    setLoading(true)
    setApiError(null)
    try {
      const resp = (await api.optimization.list()) as { suggestions: BackendSuggestion[]; total: number }
      setSuggestions(resp.suggestions || [])
    } catch (err) {
      setApiError(err instanceof Error ? err.message : "Failed to load optimization suggestions.")
      setSuggestions([])
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadSuggestions()
  }, [loadSuggestions])

  const generatorRecommendations = useMemo(() => {
    if (!forecastData || forecastData.length === 0 || !generators || generators.length === 0) return []
    const avgLoad = forecastData.reduce((sum, d) => sum + d.output_mw, 0) / forecastData.length
    return generators.map((gen) => {
      const minLoadThreshold = capacity * (gen.minTurndown / 100)
      const shouldBeOnline = avgLoad >= minLoadThreshold
      return {
        generator: gen,
        currentStatus: gen.isOnline,
        recommendedStatus: shouldBeOnline,
        reason: shouldBeOnline ? "ABOVE_MIN_TURNDOWN" : "BELOW_MIN_TURNDOWN",
      }
    })
  }, [forecastData, generators, capacity])

  const maintenanceWindows = useMemo(() => {
    if (!forecastData || forecastData.length === 0 || !capacity) return []
    const windows = []
    const lowLoadThreshold = capacity * 0.3
    const minWindowDuration = 16
    let windowStart: number | null = null
    let windowSum = 0

    for (let i = 0; i < forecastData.length; i++) {
      const isLow = forecastData[i].output_mw < lowLoadThreshold
      if (isLow) {
        if (windowStart === null) {
          windowStart = i
          windowSum = forecastData[i].output_mw
        } else {
          windowSum += forecastData[i].output_mw
        }
      } else if (windowStart !== null) {
        const len = i - windowStart
        if (len >= minWindowDuration) {
          const avg = windowSum / len
          windows.push({
            startTime: forecastData[windowStart].timestamp,
            endTime: forecastData[i - 1].timestamp,
            duration: len / 4,
            loadPercent: Math.round((avg / capacity) * 100),
          })
        }
        windowStart = null
        windowSum = 0
      }
    }
    return windows.sort((a, b) => b.duration - a.duration).slice(0, 3)
  }, [forecastData, capacity])

  const handleGenerate = async () => {
    setGenerating(true)
    setApiError(null)
    try {
      const res = (await api.optimization.generate(6)) as {
        message?: string
        suggestions?: BackendSuggestion[]
        source?: string
      }
      setSourceNote(res.message || res.source || "Generated via backend optimization route.")
      await loadSuggestions()
      toast.success("Recommendations refreshed from backend")
    } catch (err) {
      setApiError(err instanceof Error ? err.message : "Failed to generate recommendations.")
    } finally {
      setGenerating(false)
    }
  }

  const handleApply = async (id: string) => {
    try {
      await api.optimization.apply(id)
      toast.success("Marked as applied (status record only — no equipment controlled)")
      await loadSuggestions()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to apply recommendation")
    }
  }

  const handleDismiss = async (id: string) => {
    try {
      await api.optimization.dismiss(id)
      toast.success("Suggestion dismissed")
      await loadSuggestions()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to dismiss suggestion")
    }
  }

  const handleDelete = async (id: string) => {
    try {
      await api.optimization.delete(id)
      await loadSuggestions()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete suggestion")
    }
  }

  const formatWindowTime = (timestamp: string) => {
    try {
      return new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    } catch {
      return timestamp
    }
  }

  if (!hydrated) return null

  return (
    <div className="space-y-6 animate-fade-in p-1">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-(--border-default) pb-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 border border-(--accent-primary) flex items-center justify-center">
            <ShieldCheck className="w-6 h-6 text-(--accent-primary)" />
          </div>
          <div>
            <h2 className="text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
              ADVISORY_OPTIMIZATION
            </h2>
            <p className="text-[9px] text-(--text-muted) font-black uppercase mt-0.5 tracking-widest">
              {forecastInitialized ? `${plantName} (${plantType?.toUpperCase()})` : "No active forecast session"}
            </p>
          </div>
        </div>
        <button
          onClick={handleGenerate}
          disabled={generating}
          className="px-4 py-2 bg-(--accent-primary) text-(--text-inverted) text-[10px] font-black uppercase tracking-widest flex items-center gap-2 disabled:opacity-50"
        >
          <Sparkles className="w-3.5 h-3.5" />
          {generating ? "GENERATING..." : "GENERATE VIA BACKEND"}
        </button>
      </div>

      {/* Honest Advisory Notice */}
      <div className="p-3 border border-(--accent-warning) bg-(--accent-warning)/10 flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
        <AlertTriangle className="w-4 h-4 text-(--accent-warning) shrink-0" />
        <span>
          ADVISORY ONLY — Applying a recommendation updates its status record in the backend. It does NOT dispatch or control real generators/SCADA. No constrained mathematical optimizer or savings guarantee is implemented.
        </span>
      </div>

      {sourceNote && (
        <div className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
          Last generation: {sourceNote}
        </div>
      )}

      {apiError && (
        <div className="p-3 border border-(--accent-danger) bg-(--accent-danger)/10 flex items-center gap-2 text-[10px] font-black text-(--text-primary)">
          <AlertCircle className="w-4 h-4 text-(--accent-danger) shrink-0" />
          <span>{apiError}</span>
        </div>
      )}

      {/* Calculated Heuristics (Only when session forecast exists) */}
      {forecastInitialized && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="glass-panel border border-(--border-default) p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-(--grid-warning)" />
                <h3 className="text-[10px] font-black text-(--text-primary) uppercase tracking-widest">
                  Heuristic Min-Turndown Check
                </h3>
              </div>
              <span className="text-[8px] font-black text-(--accent-primary) uppercase">CALCULATED</span>
            </div>
            {generatorRecommendations.length === 0 ? (
              <p className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
                Add generator units on the Dashboard tab to compute min-turndown checks.
              </p>
            ) : (
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-(--border-default)">
                    <th className="py-2 text-[9px] font-black text-(--text-muted) uppercase">Unit</th>
                    <th className="py-2 text-[9px] font-black text-(--text-muted) uppercase text-center">Current</th>
                    <th className="py-2 text-[9px] font-black text-(--text-muted) uppercase text-center">Advisory</th>
                    <th className="py-2 text-[9px] font-black text-(--text-muted) uppercase text-right">Rule</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-(--border-default)">
                  {generatorRecommendations.map((rec) => (
                    <tr key={rec.generator.id}>
                      <td className="py-3 text-[10px] font-black text-(--text-primary)">{rec.generator.name}</td>
                      <td className="py-3 text-center text-[9px] font-black">{rec.currentStatus ? "ONLINE" : "OFFLINE"}</td>
                      <td className="py-3 text-center text-[9px] font-black">{rec.recommendedStatus ? "ONLINE" : "OFFLINE"}</td>
                      <td className="py-3 text-right text-[8px] font-black text-(--text-muted)">{rec.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="glass-panel border border-(--border-default) p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Wrench className="w-4 h-4 text-(--accent-primary)" />
                <h3 className="text-[10px] font-black text-(--text-primary) uppercase tracking-widest">
                  Low-Load Windows (&lt; 30% Capacity)
                </h3>
              </div>
              <span className="text-[8px] font-black text-(--accent-primary) uppercase">CALCULATED</span>
            </div>
            <div className="space-y-3">
              {maintenanceWindows.map((w, idx) => (
                <div key={idx} className="border border-(--border-default) bg-(--surface-elevated) p-3 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <Calendar className="w-4 h-4 text-(--text-muted)" />
                    <span className="text-[10px] font-black text-(--text-primary)">
                      {formatWindowTime(w.startTime)} – {formatWindowTime(w.endTime)} ({w.duration}h)
                    </span>
                  </div>
                  <span className="text-[10px] font-black text-(--grid-nominal) data-mono">{w.loadPercent}%</span>
                </div>
              ))}
              {maintenanceWindows.length === 0 && (
                <p className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
                  No low-load windows detected in current forecast.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Backend Recommendations Stream */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-[10px] font-black text-(--text-muted) uppercase tracking-widest">
            Backend Recommendations (Groq LLM or Static Template Fallback)
          </h3>
          <button
            onClick={loadSuggestions}
            disabled={loading}
            className="p-1.5 border border-(--border-default) hover:border-(--accent-primary)"
            aria-label="Refresh recommendations"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} />
          </button>
        </div>

        {loading ? (
          <div className="p-8 text-center text-[10px] font-black uppercase tracking-widest text-(--text-muted)">
            Loading recommendations...
          </div>
        ) : suggestions.length === 0 ? (
          <div className="glass-panel border border-(--border-default) p-10 text-center">
            <Activity className="w-10 h-10 mx-auto mb-3 text-(--text-muted) opacity-40" />
            <p className="text-[10px] font-black text-(--text-primary) uppercase tracking-widest">
              No backend recommendations yet
            </p>
            <p className="text-[9px] text-(--text-muted) uppercase font-black mt-1">
              Click Generate via Backend to request Groq/template suggestions.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3">
            {suggestions.map((s) => {
              const sourceLabel = String(s.metadata?.source || s.metadata?.generated_by || "template_or_llm").toUpperCase()
              return (
                <div key={s.id} className="glass-panel border border-(--border-default) p-5">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-start gap-4 flex-1 min-w-0">
                      <div
                        className={cn(
                          "w-1 h-10 shrink-0",
                          s.priority === "high"
                            ? "bg-(--grid-critical)"
                            : s.priority === "medium"
                              ? "bg-(--grid-warning)"
                              : "bg-(--accent-primary)"
                        )}
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-[10px] font-black text-(--text-primary) uppercase tracking-widest">
                            {s.title}
                          </h4>
                          <span className="px-1.5 py-0.5 text-[7px] font-black uppercase border border-(--border-default) text-(--text-muted)">
                            {sourceLabel}
                          </span>
                          <span className="px-1.5 py-0.5 text-[7px] font-black uppercase border border-(--border-default) text-(--accent-primary)">
                            {s.status}
                          </span>
                        </div>
                        <p className="text-[10px] text-(--text-secondary) mt-1">{s.description}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {s.status !== "applied" && (
                        <button
                          onClick={() => handleApply(s.id)}
                          className="px-4 py-2 bg-(--accent-primary) text-(--text-inverted) text-[9px] font-black uppercase tracking-widest flex items-center gap-1"
                        >
                          <CheckCircle className="w-3 h-3" /> MARK APPLIED
                        </button>
                      )}
                      {s.status !== "dismissed" && (
                        <button
                          onClick={() => handleDismiss(s.id)}
                          aria-label={`Dismiss ${s.title}`}
                          className="p-2 border border-(--border-default) text-(--text-muted) hover:border-(--grid-warning)"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        onClick={() => handleDelete(s.id)}
                        aria-label={`Delete ${s.title}`}
                        className="p-2 border border-(--border-default) text-(--text-muted) hover:border-(--grid-critical)"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
