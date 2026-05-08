"use client"

import { useStore } from "@/lib/store"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Slider } from "@/components/ui/slider"
import { Download, RotateCw, BarChart3 } from "lucide-react"

export function SidebarConfig() {
  const { carbonWeight, portfolioFilter, timeRange, setCarbonWeight, setPortfolioFilter, setTimeRange } = useStore()

  const handleExportPDF = () => {
    // In production, generate actual PDF
    const data = {
      timestamp: new Date().toISOString(),
      carbonWeight,
      portfolioFilter,
      timeRange,
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `swissflex-report-${new Date().toISOString().split("T")[0]}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleRefresh = () => {
    window.location.reload()
  }

  return (
    <div className="w-full md:w-64 glass-panel p-6 h-screen overflow-y-auto border-r border-(--border-default)">
      <div className="space-y-6">
        {/* Header */}
        <div>
          <h2 className="text-lg md:text-xl font-black text-(--accent-primary) headline mb-2">Powercast AI</h2>
          <p className="text-[10px] text-(--text-muted) uppercase tracking-widest font-mono">v1.2 // SR-TNEB NODE</p>
        </div>

        {/* Portfolio Selector */}
        <div className="space-y-2">
          <label className="block text-[10px] font-black text-(--text-muted) uppercase tracking-wider mb-2">Grid Region</label>
          <div className="space-y-1.5">
            {[
              { value: "full", label: "Southern Grid" },
              { value: "hydro-only", label: "Tamil Nadu" },
              { value: "pv-only", label: "SRLDC Pool" },
            ].map((option) => (
              <button
                key={option.value}
                onClick={() => setPortfolioFilter(option.value as "full" | "hydro-only" | "pv-only")}
                className={`w-full px-3 py-2 text-[11px] font-bold transition-all border border-(--border-default) ${
                  portfolioFilter === option.value
                    ? "bg-(--accent-primary) text-(--text-inverted) border-(--accent-primary)"
                    : "text-(--text-secondary) hover:border-(--accent-primary) hover:text-(--accent-primary)"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        {/* Time Range */}
        <div className="space-y-2">
          <label className="block text-[10px] font-black text-(--text-muted) uppercase tracking-wider mb-2">Inference Horizon</label>
          <div className="flex items-center gap-2 mb-3">
            <Slider
              value={[timeRange]}
              onValueChange={(val) => setTimeRange(val[0])}
              min={1}
              max={168}
              step={1}
              className="flex-1"
            />
            <span className="text-[9px] font-black uppercase tracking-[0.1em] font-bold text-(--accent-primary) whitespace-nowrap data-mono">{timeRange}h</span>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="space-y-2 pt-4 border-t border-(--border-default)">
          <button onClick={handleRefresh} className="w-full py-2 border border-(--border-default) text-[10px] font-black uppercase tracking-widest text-(--text-secondary) hover:border-(--accent-primary) hover:text-(--accent-primary) flex items-center justify-center gap-2">
            <RotateCw className="w-3 h-3" />
            <span>Reset Node</span>
          </button>
          <button onClick={handleExportPDF} className="w-full py-2 border border-(--border-default) text-[10px] font-black uppercase tracking-widest text-(--text-secondary) hover:border-(--accent-primary) hover:text-(--accent-primary) flex items-center justify-center gap-2">
            <Download className="w-3 h-3" />
            <span>Export Data</span>
          </button>
        </div>

        {/* Footer */}
        <div className="border-t border-(--border-default) pt-4 text-[9px] text-(--text-muted)">
          <div className="flex items-center gap-2 mb-2">
            <Activity className="w-3.5 h-3.5" />
            <span>POWERED BY GROQ L3</span>
          </div>
          <p className="font-mono">SECURE GRID LINK ACTIVE</p>
        </div>
      </div>
    </div>
  )
}
