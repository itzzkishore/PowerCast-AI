"use client"

/**
 * Active Model Indicator - Top Status Bar Component
 * 
 * Displays: "Using Model: {{region_name}} (Last Trained: {{date}})"
 * Shows model status with visual indicators (green=loaded, amber=loading, blue=new)
 * Always visible in header status bar
 */

import { useMemo } from "react"
import { Brain, Loader2, Sparkles, AlertCircle, ShieldCheck } from "lucide-react"
import { useModelStore, formatLastTrained, MODEL_STATUS_MESSAGES, type ModelStatus } from "@/lib/store/model-store"
import { cn } from "@/lib/utils"

interface ActiveModelIndicatorProps {
    className?: string
    compact?: boolean
}

const STATUS_CONFIG: Record<ModelStatus, {
    icon: typeof Brain
    color: string
    bgColor: string
    animate?: boolean
}> = {
    'idle': {
        icon: Brain,
        color: 'text-(--text-muted)',
        bgColor: 'bg-(--surface-elevated)',
    },
    'loading': {
        icon: Loader2,
        color: 'text-(--grid-warning)',
        bgColor: 'bg-(--grid-warning)/10',
        animate: true,
    },
    'loaded': {
        icon: ShieldCheck,
        color: 'text-(--grid-nominal)',
        bgColor: 'bg-(--grid-nominal)/10',
    },
    'not_found': {
        icon: Sparkles,
        color: 'text-(--accent-primary)',
        bgColor: 'bg-(--accent-primary)/10',
    },
}

export function ActiveModelIndicator({ className, compact = false }: ActiveModelIndicatorProps) {
    const { activeRegion, modelStatus } = useModelStore()

    const config = STATUS_CONFIG[modelStatus]
    const Icon = config.icon

    const displayText = useMemo(() => {
        if (modelStatus === 'idle' || !activeRegion) {
            return MODEL_STATUS_MESSAGES['idle']
        }

        if (modelStatus === 'loading') {
            return MODEL_STATUS_MESSAGES['loading']
        }

        if (modelStatus === 'not_found') {
            return `NEW NODE: ${activeRegion.name.toUpperCase()}`
        }

        // Model loaded
        const lastTrained = formatLastTrained(activeRegion.lastTrained)
        if (compact) {
            return activeRegion.name.toUpperCase()
        }
        return `NODE: ${activeRegion.name.toUpperCase()} [${lastTrained.toUpperCase()}]`
    }, [activeRegion, modelStatus, compact])

    return (
        <div
            className={cn(
                "flex items-center gap-2 px-3 py-1 border border-(--border-default) transition-all",
                config.bgColor,
                className
            )}
        >
            <Icon
                className={cn(
                    "w-3 h-3",
                    config.color,
                    config.animate && "animate-spin"
                )}
            />
            <span
                className={cn(
                    "text-[10px] font-black uppercase tracking-widest",
                    modelStatus === 'loaded' ? "text-(--text-primary)" : config.color
                )}
            >
                {displayText}
            </span>

            {/* Status dot indicator */}
            {modelStatus === 'loaded' && (
                <span className="relative flex h-1.5 w-1.5">
                    <span className="animate-ping absolute inline-flex h-full w-full bg-(--grid-nominal) opacity-75"></span>
                    <span className="relative inline-flex h-1.5 w-1.5 bg-(--grid-nominal)"></span>
                </span>
            )}
        </div>
    )
}
