"use client"

import { Brain, MapPin, Clock, Database, Sparkles, RefreshCw, Cpu, Activity, ShieldCheck } from "lucide-react"
import { useModelStore, formatLastTrained, MODEL_STATUS_MESSAGES } from "@/lib/store/model-store"
import { cn } from "@/lib/utils"

interface SystemIntelligenceStatusProps {
    className?: string
    compact?: boolean
}

export function SystemIntelligenceStatus({ className, compact = false }: SystemIntelligenceStatusProps) {
    const { activeRegion, modelStatus, dataQuality } = useModelStore()

    if (compact) {
        return (
            <div className={cn("flex items-center gap-4 px-3 py-1.5 border border-(--border-default) bg-(--surface-elevated)", className)}>
                <div className="flex items-center gap-2">
                    <Cpu className={cn(
                        "w-3 h-3",
                        modelStatus === 'loaded' ? "text-(--accent-success)" : "text-(--text-muted)"
                    )} />
                    <span className="text-[9px] font-black uppercase tracking-widest text-(--text-primary)">
                        {activeRegion?.name ?? 'NULL_NODE'}
                    </span>
                </div>
                <div className="w-px h-3 bg-(--border-default)" />
                <div className="flex items-center gap-2">
                    <ShieldCheck className={cn(
                        "w-3 h-3",
                        dataQuality.status === 'clean' ? "text-(--accent-success)" : "text-(--accent-warning)"
                    )} />
                    <span className="text-[9px] font-black text-(--text-primary) data-mono">
                        {dataQuality.completeness.toFixed(0)}%_INTEGRITY
                    </span>
                </div>
            </div>
        )
    }

    return (
        <div className={cn("glass-panel border border-(--border-default) p-6", className)}>
            <div className="flex items-center justify-between mb-6">
                <div className="flex items-center gap-3">
                    <Brain className="w-5 h-5 text-(--accent-primary)" />
                    <h3 className="text-[10px] font-black text-(--text-primary) uppercase tracking-widest">INTEL_CORE_DIAGNOSTICS</h3>
                </div>
                <div className="flex items-center gap-2">
                    <div className={cn(
                        "px-2 py-0.5 text-[8px] font-black uppercase tracking-widest border",
                        modelStatus === 'loaded' ? "border-(--accent-success) text-(--accent-success)" : "border-(--accent-warning) text-(--accent-warning)"
                    )}>
                        {modelStatus.toUpperCase()}
                    </div>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                {/* Active Model */}
                <div className="border border-(--border-default) bg-(--surface-elevated) p-4 hover:border-(--accent-primary) transition-all group">
                    <div className="flex items-center gap-2 mb-3">
                        <Cpu className={cn(
                            "w-3.5 h-3.5",
                            modelStatus === 'loaded' ? "text-(--accent-success)" : "text-(--text-muted)"
                        )} />
                        <span className="text-[8px] font-black text-(--text-muted) uppercase tracking-widest">NEURAL_MODEL</span>
                    </div>
                    <p className="text-[10px] font-black text-(--text-primary) uppercase truncate tracking-widest">
                        {activeRegion?.name ?? "AWAITING_SELECTION"}
                    </p>
                    {activeRegion?.lastTrained && (
                        <p className="text-[8px] text-(--text-muted) font-black uppercase mt-1 tracking-widest">
                            SYNC: {formatLastTrained(activeRegion.lastTrained)}
                        </p>
                    )}
                </div>

                {/* Region & Timezone */}
                <div className="border border-(--border-default) bg-(--surface-elevated) p-4 hover:border-(--accent-primary) transition-all">
                    <div className="flex items-center gap-2 mb-3">
                        <MapPin className="w-3.5 h-3.5 text-(--text-muted)" />
                        <span className="text-[8px] font-black text-(--text-muted) uppercase tracking-widest">DEPLOY_REGION</span>
                    </div>
                    <p className="text-[10px] font-black text-(--text-primary) uppercase tracking-widest">
                        {activeRegion?.code ?? 'N/A'}
                    </p>
                    <div className="flex items-center gap-1.5 mt-1">
                        <Clock className="w-3 h-3 text-(--text-muted)" />
                        <span className="text-[8px] font-black text-(--text-muted) uppercase">
                            {activeRegion?.timezone ?? 'UTC'}
                        </span>
                    </div>
                </div>

                {/* Data Quality */}
                <div className="border border-(--border-default) bg-(--surface-elevated) p-4 hover:border-(--accent-primary) transition-all">
                    <div className="flex items-center gap-2 mb-3">
                        <Database className={cn(
                            "w-3.5 h-3.5",
                            dataQuality.status === 'clean' ? "text-(--accent-success)" : "text-(--accent-warning)"
                        )} />
                        <span className="text-[8px] font-black text-(--text-muted) uppercase tracking-widest">TELEMETRY_HEALTH</span>
                    </div>
                    <p className={cn(
                        "text-[10px] font-black uppercase tracking-widest",
                        dataQuality.status === 'clean' ? "text-(--accent-success)" : "text-(--accent-warning)"
                    )}>
                        {dataQuality.status === 'unknown' ? 'IDLE' :
                            dataQuality.status === 'clean' ? 'VERIFIED' : 'GAPPED'}
                    </p>
                    {dataQuality.status !== 'unknown' && (
                        <p className="text-[8px] text-(--text-muted) font-black data-mono mt-1">
                            {dataQuality.completeness.toFixed(1)}%_INTEGRITY
                        </p>
                    )}
                </div>

                {/* Pipeline Status */}
                <div className="border border-(--border-default) bg-(--surface-elevated) p-4 hover:border-(--accent-primary) transition-all">
                    <div className="flex items-center gap-2 mb-3">
                        <RefreshCw className={cn(
                            "w-3.5 h-3.5",
                            modelStatus === 'loading' ? "text-(--accent-warning) animate-spin" : "text-(--text-muted)"
                        )} />
                        <span className="text-[8px] font-black text-(--text-muted) uppercase tracking-widest">PIPELINE_LINK</span>
                    </div>
                    <div className="flex items-center gap-2">
                         <div className={cn(
                             "w-1.5 h-1.5",
                             modelStatus === 'loaded' ? "bg-(--accent-success) shadow-[0_0_5px_var(--accent-success)]" : "bg-(--text-muted)"
                         )} />
                        <p className={cn(
                            "text-[10px] font-black uppercase tracking-widest",
                            modelStatus === 'loaded' ? "text-(--accent-success)" : "text-(--text-muted)"
                        )}>
                            {modelStatus === 'idle' ? 'STANDBY' :
                                modelStatus === 'loading' ? 'CHECKING' :
                                    modelStatus === 'loaded' ? 'ACTIVE' :
                                        modelStatus === 'invalid' ? 'INVALID' :
                                            modelStatus === 'unavailable' ? 'OFFLINE' : 'NO_MODEL'}
                        </p>
                    </div>
                    <p className="text-[8px] text-(--text-muted) font-black uppercase mt-1 tracking-widest">
                        {MODEL_STATUS_MESSAGES[modelStatus].split('.')[0]}
                    </p>
                </div>
            </div>
        </div>
    )
}

