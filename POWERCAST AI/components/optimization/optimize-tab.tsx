"use client"

import { useState, useMemo, useEffect } from "react"
import { 
  Sparkles, TrendingUp, ArrowRight, Lightbulb, CheckCircle, X, Zap, Clock, Target, DollarSign,
  Sun, Droplets, Atom, Flame, Wind, AlertCircle, Power, Wrench, Calendar, Activity, ShieldCheck
} from "lucide-react"
import { cn } from "@/lib/utils"
import { toast } from "react-hot-toast"
import { usePlantSessionStore } from "@/lib/store/plant-session-store"
import type { PlantType } from "@/lib/types/plant"

type SuggestionType = "dispatch" | "maintenance" | "cost" | "efficiency"

interface PlantSuggestion {
  id: string
  title: string
  description: string
  type: SuggestionType
  priority: "high" | "medium" | "low"
  impact: string
  plantTypes: PlantType[]
}

const PLANT_ICONS: Record<PlantType, typeof Sun> = {
  solar: Sun, hydro: Droplets, nuclear: Atom, thermal: Flame, wind: Wind,
}

const PLANT_SUGGESTIONS: PlantSuggestion[] = [
  { id: "solar-1", title: "INVERTER_LOAD_SHEDDING", description: "Trigger standby protocol for irradiance < 200 W/m²", type: "efficiency", priority: "high", impact: "+15% MTBF", plantTypes: ["solar"] },
  { id: "solar-2", title: "WINTER_TILT_ADJUSTMENT", description: "Optimize panel vector (+12°) for seasonal sun trajectory", type: "dispatch", priority: "medium", impact: "+8% CAPTURE", plantTypes: ["solar"] },
  { id: "hydro-1", title: "PEAK_LOAD_RESERVOIR_SYNC", description: "Synchronize spillway release with TNEB peak (18:00-21:00)", type: "dispatch", priority: "high", impact: "+12% REV_OPT", plantTypes: ["hydro"] },
  { id: "hydro-2", title: "TURBINE_DEGRADATION_ALARM", description: "Efficiency drop detected (2.3%). Maintenance requested.", type: "maintenance", priority: "medium", impact: "RESTORE_NOMINAL", plantTypes: ["hydro"] },
  { id: "wind-1", title: "TURBULENCE_PITCH_CONTROL", description: "Engage structural stress reduction protocol", type: "efficiency", priority: "high", impact: "-18% STRESS", plantTypes: ["wind"] },
  { id: "thermal-1", title: "SOLAR_PEAK_CURTAILMENT", description: "Ramp down unit during peak photovoltaic injection", type: "dispatch", priority: "high", impact: "FUEL_SAVE_32%", plantTypes: ["thermal"] },
]

export function OptimizeTab() {
  const [hydrated, setHydrated] = useState(false)
  const [appliedIds, setAppliedIds] = useState<Set<string>>(new Set())
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set())

  const store = usePlantSessionStore()

  useEffect(() => {
    usePlantSessionStore.persist.rehydrate()
    setHydrated(true)
  }, [])

  const { forecastInitialized, plantType, plantName, capacity, generators, forecastData } = store

  const PlantIcon = plantType ? PLANT_ICONS[plantType] : Zap

  const generatorRecommendations = useMemo(() => {
    if (!forecastData || forecastData.length === 0 || !generators || generators.length === 0) return []

    const avgLoad = forecastData.reduce((sum, d) => sum + d.output_mw, 0) / forecastData.length

    return generators.map(gen => {
      const minLoadThreshold = (capacity * (gen.minTurndown / 100))
      const shouldBeOnline = avgLoad >= minLoadThreshold

      return {
        generator: gen,
        currentStatus: gen.isOnline,
        recommendedStatus: shouldBeOnline,
        reason: shouldBeOnline ? "NOMINAL_LOAD" : "MIN_TURNDOWN_VIOLATION",
        loadPercent: (avgLoad / capacity) * 100
      }
    })
  }, [forecastData, generators, capacity])

  const totalOnlineCapacity = generators?.filter(g => g.isOnline).reduce((sum, g) => sum + g.capacity, 0) || 0
  const totalRecommendedCapacity = generatorRecommendations.filter(r => r.recommendedStatus).reduce((sum, r) => sum + r.generator.capacity, 0)

  const maintenanceWindows = useMemo(() => {
    if (!forecastData || forecastData.length === 0 || !capacity) return []

    const windows = []
    const lowLoadThreshold = capacity * 0.3
    const minWindowDuration = 16 

    let windowStart = null
    let windowSum = 0

    for (let i = 0; i < forecastData.length; i++) {
      const point = forecastData[i]
      const isLowLoad = point.output_mw < lowLoadThreshold

      if (isLowLoad) {
        if (windowStart === null) {
          windowStart = i
          windowSum = point.output_mw
        } else {
          windowSum += point.output_mw
        }
      } else {
        if (windowStart !== null) {
          const windowLength = i - windowStart
          if (windowLength >= minWindowDuration) {
            const startPoint = forecastData[windowStart]
            const endPoint = forecastData[i - 1]
            const avgLoad = windowSum / windowLength
            
            windows.push({
              startTime: startPoint.timestamp,
              endTime: endPoint.timestamp,
              duration: windowLength / 4,
              avgLoad: Math.round(avgLoad),
              loadPercent: Math.round((avgLoad / capacity) * 100)
            })
          }
        }
        windowStart = null
        windowSum = 0
      }
    }

    return windows.sort((a, b) => b.duration - a.duration).slice(0, 3)
  }, [forecastData, capacity])

  const formatWindowTime = (timestamp: string) => {
    try {
      const date = new Date(timestamp)
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    } catch {
      return timestamp
    }
  }

  const plantSuggestions = useMemo(() => {
    if (!plantType) return []
    return PLANT_SUGGESTIONS.filter(s => 
      s.plantTypes.includes(plantType) && !appliedIds.has(s.id) && !dismissedIds.has(s.id)
    )
  }, [plantType, appliedIds, dismissedIds])

  const handleApply = (id: string) => {
    setAppliedIds(prev => new Set([...prev, id]))
    toast.success("SYSTEM_OPTIMIZATION_DEPLOYED")
  }

  const handleDismiss = (id: string) => {
    setDismissedIds(prev => new Set([...prev, id]))
  }

  if (!hydrated) return null

  if (!forecastInitialized || !plantType) {
    return (
      <div className="h-[70vh] flex flex-col items-center justify-center text-center">
        <div className="w-16 h-16 border border-(--border-default) flex items-center justify-center mb-6">
          <Activity className="w-8 h-8 text-(--text-muted)" />
        </div>
        <h2 className="text-[9px] font-black uppercase tracking-[0.1em] font-black text-(--text-primary) uppercase tracking-widest mb-2">SYSTEM_IDLE</h2>
        <p className="text-[10px] text-(--text-muted) max-w-sm uppercase font-black tracking-widest">
          Awaiting telemetry injection to begin optimization analysis.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-fade-in p-1">
      {/* Tab Header */}
      <div className="flex items-center justify-between border-b border-(--border-default) pb-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 border border-(--accent-primary) flex items-center justify-center">
            <ShieldCheck className="w-6 h-6 text-(--accent-primary)" />
          </div>
          <div>
            <h2 className="text-[10px] font-black uppercase tracking-[0.2em] font-black text-(--text-primary) uppercase tracking-widest">SYSTEM_OPTIMIZATION</h2>
            <p className="text-[10px] text-(--text-muted) font-black uppercase mt-0.5 tracking-tighter">
              {plantName} // NODE_TYPE: {plantType.toUpperCase()}
            </p>
          </div>
        </div>
        <div className="flex gap-4">
          <div className="px-3 py-1.5 border border-(--border-default) bg-(--surface-elevated)">
            <span className="text-[9px] font-black text-(--text-muted) uppercase block tracking-widest">POTENTIAL_SAVINGS</span>
            <span className="text-[9px] font-black uppercase tracking-[0.1em] font-black text-(--grid-nominal) data-mono uppercase">28,420.00 CHF/mo</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Generator Dispatch Table */}
        <div className="glass-panel border border-(--border-default) p-6">
          <div className="flex items-center gap-3 mb-6">
            <Zap className="w-4 h-4 text-(--grid-warning)" />
            <h3 className="text-[10px] font-black text-(--text-primary) uppercase tracking-widest">Generator Dispatch Logic</h3>
          </div>
          
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-(--border-default)">
                  <th className="py-3 text-[9px] font-black text-(--text-muted) uppercase tracking-widest">Identifier</th>
                  <th className="py-3 text-[9px] font-black text-(--text-muted) uppercase tracking-widest text-center">Current</th>
                  <th className="py-3 text-[9px] font-black text-(--text-muted) uppercase tracking-widest text-center">Target</th>
                  <th className="py-3 text-[9px] font-black text-(--text-muted) uppercase tracking-widest text-right">Protocol</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-(--border-default)">
                {generatorRecommendations.map((rec) => (
                  <tr key={rec.generator.id} className="hover:bg-(--surface-elevated) transition-colors group">
                    <td className="py-4">
                      <span className="text-[10px] font-black text-(--text-primary) tracking-tighter">{rec.generator.name}</span>
                      <span className="block text-[8px] text-(--text-muted) font-black">{rec.generator.capacity} MW RATING</span>
                    </td>
                    <td className="py-4 text-center">
                      <div className={cn(
                        "inline-block px-2 py-0.5 text-[8px] font-black tracking-widest",
                        rec.currentStatus ? "bg-(--grid-nominal)/10 text-(--grid-nominal)" : "bg-(--text-muted)/10 text-(--text-muted)"
                      )}>
                        {rec.currentStatus ? "ONLINE" : "OFFLINE"}
                      </div>
                    </td>
                    <td className="py-4 text-center">
                      <div className={cn(
                        "inline-block px-2 py-0.5 text-[8px] font-black tracking-widest border",
                        rec.recommendedStatus ? "border-(--grid-nominal) text-(--grid-nominal)" : "border-(--grid-critical) text-(--grid-critical)"
                      )}>
                        {rec.recommendedStatus ? "ONLINE" : "TERMINATE"}
                      </div>
                    </td>
                    <td className="py-4 text-right">
                      <span className="text-[9px] font-black text-(--text-muted) uppercase tracking-tighter">{rec.reason}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          
          <div className="mt-6 pt-4 border-t border-(--border-default) flex justify-between">
            <div className="text-[9px] font-black text-(--text-muted) uppercase tracking-widest">
              Total Load Utilization: <span className="text-(--text-primary)">{(totalOnlineCapacity / capacity * 100).toFixed(1)}%</span>
            </div>
            <div className="text-[9px] font-black text-(--text-muted) uppercase tracking-widest">
              Efficiency Gap: <span className={cn(totalOnlineCapacity === totalRecommendedCapacity ? "text-(--grid-nominal)" : "text-(--grid-warning)")}>
                {Math.abs(totalOnlineCapacity - totalRecommendedCapacity)} MW
              </span>
            </div>
          </div>
        </div>

        {/* Maintenance Windows */}
        <div className="glass-panel border border-(--border-default) p-6">
          <div className="flex items-center gap-3 mb-6">
            <Wrench className="w-4 h-4 text-(--accent-primary)" />
            <h3 className="text-[10px] font-black text-(--text-primary) uppercase tracking-widest">Strategic Maintenance Windows</h3>
          </div>
          
          <div className="space-y-4">
            {maintenanceWindows.map((window, idx) => (
              <div key={idx} className="border border-(--border-default) bg-(--surface-elevated) p-4 flex items-center justify-between hover:border-(--accent-primary) transition-all">
                <div className="flex items-center gap-4">
                  <div className="w-10 h-10 border border-(--border-default) flex items-center justify-center">
                    <Calendar className="w-4 h-4 text-(--text-muted)" />
                  </div>
                  <div>
                    <p className="text-[10px] font-black text-(--text-primary) uppercase tracking-widest">
                      {formatWindowTime(window.startTime)} - {formatWindowTime(window.endTime)}
                    </p>
                    <p className="text-[8px] text-(--text-muted) font-black uppercase mt-1">
                      ESTIMATED_DURATION: {window.duration} HOURS
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-[10px] font-black text-(--grid-nominal) data-mono tracking-widest">{window.loadPercent}% LOAD</p>
                  <p className="text-[8px] text-(--text-muted) font-black uppercase mt-1">IDEAL_WINDOW</p>
                </div>
              </div>
            ))}
            
            {maintenanceWindows.length === 0 && (
              <div className="text-center py-12 border border-dashed border-(--border-default)">
                <AlertCircle className="w-8 h-8 mx-auto text-(--text-muted) opacity-20 mb-2" />
                <p className="text-[9px] font-black text-(--text-muted) uppercase tracking-widest">No Low-Load Windows Detected</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Suggestion Stream */}
      <div className="space-y-4">
        <h3 className="text-[10px] font-black text-(--text-muted) uppercase tracking-[0.2em] px-1">Optimization_Stream</h3>
        
        {plantSuggestions.length === 0 ? (
          <div className="glass-panel border border-(--border-default) p-12 text-center">
            <ShieldCheck className="w-12 h-12 mx-auto mb-4 text-(--grid-nominal) opacity-50" />
            <p className="text-[10px] font-black text-(--text-primary) uppercase tracking-widest">All Systems Optimal</p>
            <p className="text-[8px] text-(--text-muted) uppercase font-black mt-2">Continuous grid monitor active.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3">
            {plantSuggestions.map((s) => (
              <div key={s.id} className="glass-panel border border-(--border-default) p-5 hover:border-(--accent-primary) transition-all group">
                <div className="flex items-center justify-between gap-6">
                  <div className="flex items-center gap-5 flex-1">
                    <div className={cn(
                      "w-1 h-10 shrink-0 shadow-[0_0_10px_currentColor]",
                      s.priority === "high" ? "bg-(--grid-critical)" : "bg-(--grid-warning)"
                    )} />
                    <div>
                      <h4 className="text-[10px] font-black text-(--text-primary) uppercase tracking-widest">{s.title}</h4>
                      <p className="text-[9px] text-(--text-muted) font-black uppercase mt-1 tracking-tighter">{s.description}</p>
                    </div>
                    <div className="ml-auto px-3 py-1 bg-(--grid-nominal)/10 text-(--grid-nominal) text-[9px] font-black uppercase border border-(--grid-nominal)/30 tracking-widest">
                      {s.impact}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button 
                      onClick={() => handleApply(s.id)}
                      className="px-6 py-2 bg-(--accent-primary) text-(--text-inverted) text-[10px] font-black uppercase tracking-widest hover:shadow-[0_0_15px_var(--accent-primary)] transition-all"
                    >
                      DEPLOY
                    </button>
                    <button 
                      onClick={() => handleDismiss(s.id)}
                      className="w-10 h-10 flex items-center justify-center border border-(--border-default) text-(--text-muted) hover:border-(--grid-critical) hover:text-(--grid-critical) transition-all"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Verification Summary */}
      {appliedIds.size > 0 && (
        <div className="flex items-center gap-3 px-4 py-3 border border-(--grid-nominal)/30 bg-(--grid-nominal)/5">
          <Activity className="w-4 h-4 text-(--grid-nominal)" />
          <span className="text-[9px] font-black text-(--grid-nominal) uppercase tracking-widest">
            {appliedIds.size} ACTIVE OPTIMIZATION PROTOCOLS RUNNING
          </span>
        </div>
      )}
    </div>
  )
}
