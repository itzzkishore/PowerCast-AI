"use client"

import { cn } from "@/lib/utils"
import { 
  LayoutDashboard, 
  TrendingUp, 
  Sparkles,
  ShieldCheck,
  Activity,
  Terminal,
  Factory,
  Layers
} from "lucide-react"

export type TabId = "command-center" | "dashboard" | "forecasts" | "plants" | "scenarios" | "optimize"

interface TabNavigationProps {
  activeTab: TabId
  onTabChange: (tab: TabId) => void
}

const TABS: { id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "command-center", label: "COMMAND_CORE", icon: ShieldCheck },
  { id: "dashboard", label: "ASSET_MATRIX", icon: LayoutDashboard },
  { id: "forecasts", label: "INFERENCE_LIVE", icon: TrendingUp },
  { id: "plants", label: "PLANTS", icon: Factory },
  { id: "scenarios", label: "SCENARIOS", icon: Layers },
  { id: "optimize", label: "GRID_ADVISOR", icon: Sparkles },
]

export function TabNavigation({ activeTab, onTabChange }: TabNavigationProps) {
  return (
    <nav className="sticky top-16 z-40 bg-(--background) border-b border-(--border-default)">
      <div className="max-w-7xl mx-auto px-4 md:px-8">
        <div className="flex items-center gap-0 overflow-x-auto scrollbar-hide">
          {TABS.map((tab) => {
            const Icon = tab.icon
            const isActive = activeTab === tab.id
            
            return (
              <button
                key={tab.id}
                onClick={() => onTabChange(tab.id)}
                className={cn(
                  "relative flex items-center gap-2.5 px-6 py-4 text-[10px] font-black uppercase tracking-widest whitespace-nowrap transition-all group",
                  isActive
                    ? "text-(--accent-primary) bg-(--surface-elevated)"
                    : "text-(--text-muted) hover:text-(--text-primary) hover:bg-(--surface-elevated)/50"
                )}
              >
                <Icon className={cn("w-3.5 h-3.5 transition-transform", isActive && "scale-110")} />
                <span>{tab.label}</span>
                
                {/* Active Indicator Line */}
                {isActive && (
                   <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-(--accent-primary) shadow-[0_0_10px_var(--accent-primary)]" />
                )}
              </button>
            )
          })}
          
          <div className="ml-auto flex items-center gap-4 border-l border-(--border-default) pl-6 text-[9px] font-black text-(--text-muted) uppercase tracking-widest">
             <div className="flex items-center gap-2">
                <Terminal className="w-3 h-3" /> 
                <span className="opacity-60">LOCAL_UI</span>
             </div>
             <div className="flex items-center gap-2">
                <Activity className="w-3 h-3 text-(--accent-warning)" />
                <span className="text-(--accent-warning)">NO_LIVE_SCADA</span>
             </div>
          </div>
        </div>
      </div>
    </nav>
  )
}

export function MobileBottomNav({ activeTab, onTabChange }: TabNavigationProps) {
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 bg-(--surface-glass) backdrop-blur-xl border-t border-(--border-default) px-2 py-2 md:hidden safe-area-pb">
      <div className="flex items-center justify-around">
        {TABS.map((tab) => {
          const Icon = tab.icon
          const isActive = activeTab === tab.id
          
          return (
            <button
              key={tab.id}
              onClick={() => onTabChange(tab.id)}
              className={cn(
                "flex flex-col items-center gap-1 px-3 py-1.5 transition-all",
                isActive
                  ? "text-(--accent-primary)"
                  : "text-(--text-muted)"
              )}
            >
              <Icon className="w-4 h-4" />
              <span className="text-[8px] font-black uppercase tracking-widest">{tab.label.split('_')[0]}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}

