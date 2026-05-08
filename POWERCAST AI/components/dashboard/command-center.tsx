"use client"

import { useState, useEffect, useMemo } from "react"
import { 
  Activity, 
  Zap, 
  TrendingUp, 
  AlertTriangle, 
  ShieldCheck, 
  Cpu, 
  Globe,
  ArrowRight,
  Terminal,
  Signal,
  Wifi,
  BarChart3,
  Clock
} from "lucide-react"
import { 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  AreaChart,
  Area
} from "recharts"
import { cn } from "@/lib/utils"

// --- Mock Data Generator for Telemetry ---
const generateGridPulse = () => {
  return Array.from({ length: 24 }, (_, i) => {
    const base = 12000 + Math.sin(i / 3) * 2000
    return {
      time: `${i}:00`,
      actual: Math.round(base + Math.random() * 500),
      predicted: Math.round(base + 300 + Math.random() * 400),
      stability: 95 + Math.random() * 4
    }
  })
}

export function CommandCenter() {
  const [pulseData, setPulseData] = useState(generateGridPulse())
  const [frequency, setFrequency] = useState(50.01)
  const [load, setLoad] = useState(14250)
  const [accuracy, setAccuracy] = useState(98.4)
  const [timestamp, setTimestamp] = useState("")

  // Simulation of live updates
  useEffect(() => {
    setTimestamp(new Date().toISOString())
    const interval = setInterval(() => {
      setFrequency(49.95 + Math.random() * 0.1)
      setLoad(prev => prev + (Math.random() - 0.5) * 50)
      setTimestamp(new Date().toISOString())
    }, 3000)
    return () => clearInterval(interval)
  }, [])

  return (
    <div className="space-y-6 animate-fade-in p-1">
      {/* SCADA Status Header */}
      <div className="flex items-center justify-between border-b border-(--border-default) pb-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 border border-(--accent-primary) flex items-center justify-center bg-(--accent-primary)/5 shadow-[0_0_15px_var(--accent-primary)]">
            <Signal className="w-6 h-6 text-(--accent-primary)" />
          </div>
          <div>
            <h1 className="text-[10px] font-black uppercase tracking-[0.2em] font-black text-(--text-primary) uppercase tracking-[0.3em] flex items-center gap-2">
              SCADA_CORE // <span className="text-(--accent-primary)">SYSTEM_NOMINAL</span>
            </h1>
            <div className="flex items-center gap-4 text-[9px] font-black text-(--text-muted) uppercase mt-1 tracking-widest">
              <span className="flex items-center gap-1.5">
                <div className="w-1.5 h-1.5 rounded-none-none bg-(--grid-nominal) animate-pulse" />
                LINK_STABLE
              </span>
              <span className="flex items-center gap-1.5"><Clock className="w-3 h-3" /> {timestamp ? timestamp.split('T')[1].split('.')[0] : '--:--:--'} UTC</span>
              <span className="flex items-center gap-1.5"><Globe className="w-3 h-3" /> REGION_SOUTH_TN</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <div className="glass-panel border border-(--border-default) px-5 py-2 flex flex-col items-end justify-center">
            <span className="text-[8px] font-black text-(--text-muted) uppercase tracking-widest">GRID_FREQUENCY</span>
            <span className={cn(
              "text-lg font-black data-mono tracking-tighter",
              frequency < 49.9 ? "text-(--grid-critical)" : "text-(--grid-nominal)"
            )}>
              {frequency.toFixed(3)} <span className="text-[10px] font-normal opacity-50">Hz</span>
            </span>
          </div>
          <div className="w-11 h-11 border border-(--border-default) flex items-center justify-center hover:border-(--accent-primary) hover:bg-(--accent-primary)/5 transition-all cursor-pointer">
            <Wifi className="w-5 h-5 text-(--accent-primary)" />
          </div>
        </div>
      </div>

      {/* Primary Telemetry Grid */}
      <div className="grid grid-cols-12 gap-6">
        
        {/* Intelligence Side-Bar */}
        <div className="col-span-3 space-y-6">
          <section className="glass-panel border border-(--border-default) p-5 space-y-5">
            <div className="flex items-center justify-between border-b border-(--border-default) pb-3">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-(--accent-primary)" />
                <h3 className="text-[9px] font-black text-(--text-primary) uppercase tracking-widest">Neural_Advisor</h3>
              </div>
              <span className="text-[8px] font-black text-(--text-muted)">KERN_V3</span>
            </div>
            
            <div className="space-y-4">
              <div className="bg-(--surface-elevated) p-4 border-l-2 border-(--accent-primary) relative overflow-hidden">
                <div className="absolute top-0 right-0 p-1 opacity-10">
                   <Activity className="w-12 h-12" />
                </div>
                <p className="text-[10px] font-black text-(--text-primary) leading-relaxed uppercase tracking-tighter">
                  Load surge detected at <span className="text-(--accent-primary)">19:30</span>. 
                  Synchronize 150MW peaking units from TNEB_RESERVE.
                </p>
              </div>
              <button className="w-full py-3 bg-(--accent-primary) text-(--text-inverted) text-[9px] font-black uppercase tracking-[0.2em] hover:shadow-[0_0_20px_var(--accent-primary)] transition-all flex items-center justify-center gap-3 group">
                SYNC_COMMAND <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
              </button>
            </div>
          </section>

          <section className="glass-panel border border-(--border-default) p-5 space-y-5">
             <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-(--accent-secondary)" />
                <h3 className="text-[9px] font-black text-(--text-primary) uppercase tracking-widest">Environment_Node_01</h3>
             </div>
             <div className="grid grid-cols-2 gap-4">
                <div className="p-3 border border-(--border-default) bg-(--surface-elevated)">
                  <span className="text-[8px] font-black text-(--text-muted) uppercase tracking-widest">TEMP</span>
                  <p className="text-[10px] font-black uppercase tracking-[0.2em] font-black text-(--text-primary) data-mono">34.2°C</p>
                </div>
                <div className="p-3 border border-(--border-default) bg-(--surface-elevated)">
                  <span className="text-[8px] font-black text-(--text-muted) uppercase tracking-widest">CLOUD</span>
                  <p className="text-[10px] font-black uppercase tracking-[0.2em] font-black text-(--text-primary) data-mono">12.5%</p>
                </div>
             </div>
             <div className="pt-2">
                <div className="flex justify-between text-[8px] font-black text-(--text-muted) uppercase mb-1.5">
                   <span>Solar_Yield_Potential</span>
                   <span>65%</span>
                </div>
                <div className="h-1 bg-(--border-default) overflow-hidden">
                  <div className="h-full bg-(--accent-primary) w-[65%]" />
                </div>
             </div>
          </section>

          <div className="glass-panel border border-(--border-default) p-4 font-mono text-[7px] text-(--text-muted) leading-tight uppercase">
             SYS_KERNEL_LOAD: 12.4%<br/>
             INFERENCE_LATENCY: 42ms<br/>
             ENCRYPTION: AES_XTS_256<br/>
             TELEMETRY_LINK: SECURE
          </div>
        </div>

        {/* Main Telemetry Visualization */}
        <div className="col-span-9 space-y-6">
          <section className="glass-panel border border-(--border-default) p-6 h-[480px] flex flex-col">
            <div className="flex items-center justify-between mb-8">
              <div className="flex items-center gap-8">
                <div>
                  <h2 className="text-[9px] font-black uppercase tracking-[0.1em] font-black text-(--text-primary) uppercase tracking-[0.2em]">Grid_Load_Telemetry (MW)</h2>
                  <p className="text-[9px] font-black text-(--text-muted) uppercase mt-1">Real-time Stream // XGBoost_Predictor</p>
                </div>
                <div className="flex items-center gap-6 border-l border-(--border-default) pl-8">
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-3 border border-(--accent-primary) bg-(--accent-primary)/20" />
                    <span className="text-[9px] font-black text-(--text-muted) uppercase tracking-widest">ACTUAL_LOAD</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-3 h-0.5 border-t border-dashed border-(--accent-secondary)" />
                    <span className="text-[9px] font-black text-(--text-muted) uppercase tracking-widest">PREDICTED_XGB</span>
                  </div>
                </div>
              </div>
              <div className="text-right">
                <div className="flex items-center justify-end gap-2 text-(--text-primary)">
                   <span className="text-3xl data-mono font-black data-mono tracking-tighter">
                     {load.toLocaleString()}
                   </span>
                   <span className="text-[9px] font-black uppercase tracking-[0.1em] font-black opacity-40">MW</span>
                </div>
                <div className="flex items-center justify-end gap-2 text-(--grid-nominal) text-[10px] font-black uppercase mt-1">
                   <TrendingUp className="w-3 h-3" /> +1.2%_DELTA
                </div>
              </div>
            </div>

            <div className="flex-1 min-h-0">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={pulseData}>
                  <defs>
                    <linearGradient id="colorActual" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--accent-primary)" stopOpacity={0.2}/>
                      <stop offset="95%" stopColor="var(--accent-primary)" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-default)" vertical={false} opacity={0.1} />
                  <XAxis 
                    dataKey="time" 
                    stroke="var(--text-muted)" 
                    fontSize={9} 
                    tickLine={false} 
                    axisLine={false}
                    tickFormatter={(val) => val.toUpperCase()}
                  />
                  <YAxis 
                    stroke="var(--text-muted)" 
                    fontSize={9} 
                    tickLine={false} 
                    axisLine={false} 
                    domain={['dataMin - 1000', 'dataMax + 1000']}
                    tickFormatter={(val) => `${(val/1000).toFixed(1)}k`}
                  />
                  <Tooltip 
                    contentStyle={{ 
                      backgroundColor: 'var(--background)', 
                      border: '1px solid var(--border-default)', 
                      borderRadius: '0px',
                      fontSize: '9px',
                      fontFamily: 'monospace',
                      fontWeight: '900'
                    }}
                    cursor={{ stroke: 'var(--accent-primary)', strokeWidth: 1 }}
                  />
                  <Area 
                    type="monotone" 
                    dataKey="actual" 
                    stroke="var(--accent-primary)" 
                    strokeWidth={2}
                    fillOpacity={1} 
                    fill="url(#colorActual)" 
                    animationDuration={1500}
                  />
                  <Area 
                    type="monotone" 
                    dataKey="predicted" 
                    stroke="var(--accent-secondary)" 
                    strokeWidth={1}
                    strokeDasharray="4 4"
                    fill="transparent"
                    animationDuration={2000}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* Precision Metrics Matrix */}
          <div className="grid grid-cols-3 gap-6">
            <div className="glass-panel border border-(--border-default) p-5">
              <div className="flex items-center justify-between mb-4">
                 <h3 className="text-[9px] font-black text-(--text-muted) uppercase tracking-widest">Model_Confidence</h3>
                 <BarChart3 className="w-3.5 h-3.5 text-(--grid-nominal)" />
              </div>
              <div className="flex items-end justify-between mb-2">
                <span className="text-xl data-mono font-black text-(--grid-nominal) data-mono">{accuracy}%</span>
                <span className="text-[8px] font-black text-(--text-muted) uppercase mb-1">OPTIMAL</span>
              </div>
              <div className="h-1 bg-(--border-default) overflow-hidden">
                <div className="h-full bg-(--grid-nominal) w-[98%] shadow-[0_0_10px_var(--accent-success)]" />
              </div>
            </div>

            <div className="glass-panel border border-(--border-default) p-5">
              <div className="flex items-center justify-between mb-4">
                 <h3 className="text-[9px] font-black text-(--text-muted) uppercase tracking-widest">Active_Curtailment</h3>
                 <Zap className="w-3.5 h-3.5 text-(--accent-primary)" />
              </div>
              <div className="flex items-end justify-between mb-2">
                <span className="text-xl data-mono font-black text-(--text-primary) data-mono">0.00</span>
                <span className="text-[8px] font-black text-(--text-muted) uppercase mb-1">MW_TOTAL</span>
              </div>
              <div className="h-1 bg-(--border-default) overflow-hidden">
                <div className="h-full bg-(--accent-primary) w-[0%] shadow-[0_0_10px_var(--accent-primary)]" />
              </div>
            </div>

            <div className="glass-panel border border-(--border-default) p-5 border-l-4 border-l-(--grid-warning)">
              <div className="flex items-center justify-between mb-4">
                 <h3 className="text-[9px] font-black text-(--grid-warning) uppercase tracking-widest">System_Imbalance</h3>
                 <AlertTriangle className="w-3.5 h-3.5 text-(--grid-warning)" />
              </div>
              <div className="flex items-end justify-between mb-2">
                <span className="text-xl data-mono font-black text-(--grid-warning) data-mono">+142.1</span>
                <span className="text-[8px] font-black text-(--text-muted) uppercase mb-1">MW_SURPLUS</span>
              </div>
              <div className="h-1 bg-(--border-default) overflow-hidden">
                <div className="h-full bg-(--grid-warning) w-[25%] shadow-[0_0_10px_var(--grid-warning)]" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
