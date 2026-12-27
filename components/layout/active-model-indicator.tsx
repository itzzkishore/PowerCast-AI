"use client"

/**
 * Active Model Indicator - Top Status Bar Component
 * 
 * Displays: "Using Model: {{region_name}} (Last Trained: {{date}})"
 * Shows model status with visual indicators (green=loaded, amber=loading, blue=new)
 * Always visible in header status bar
 */

import { useMemo, useEffect, useState } from "react"
import { Brain, Loader2, Sparkles, AlertCircle, ShieldCheck } from "lucide-react"
import { useModelStore, formatLastTrained, MODEL_STATUS_MESSAGES, type ModelStatus } from "@/lib/store/model-store"
import { cn } from "@/lib/utils"
import { api } from "@/lib/api/client"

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
    'invalid': {
        icon: AlertCircle,
        color: 'text-(--accent-danger)',
        bgColor: 'bg-(--accent-danger)/10',
    },
    'unavailable': {
        icon: AlertCircle,
        color: 'text-(--accent-warning)',
        bgColor: 'bg-(--accent-warning)/10',
    },
}

export function ActiveModelIndicator({ className, compact = false }: ActiveModelIndicatorProps) {
    const { activeRegion, modelStatus, setActiveRegion, setModelStatus, detectRegionFromCode } = useModelStore()
    const [hydrated, setHydrated] = useState(false)

    useEffect(() => {
        if (hydrated) return;
        
        api.forecasts.regions().then((res: any) => {
            if (res.regions && res.regions.length > 0) {
                const regions = res.regions as any[];
                let targetRegion =
                    regions.find((r) => r.region_code === "SOUTH_TN_TNEB") ?? regions[0];
                
                // Try to preserve current region if it exists in backend
                const currentCode = useModelStore.getState().activeRegion?.code;
                if (currentCode) {
                    const found = regions.find(r => r.region_code === currentCode);
                    if (found) targetRegion = found;
                }

                setActiveRegion({
                    code: targetRegion.region_code,
                    name: detectRegionFromCode(targetRegion.region_code).name,
                    timezone: targetRegion.timezone,
                    lastTrained: targetRegion.trained_at,
                    modelVersion: null
                });
                setModelStatus(
                    targetRegion.status === 'loaded' || targetRegion.status === 'available'
                        ? 'loaded'
                        : targetRegion.status === 'invalid'
                            ? 'invalid'
                            : 'idle'
                );
            } else {
                setModelStatus('idle');
            }
        }).catch(err => {
            console.error("Failed to hydrate model status:", err);
            setModelStatus('unavailable');
        }).finally(() => {
            setHydrated(true);
        });
    }, [hydrated, setActiveRegion, setModelStatus, detectRegionFromCode]);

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
                "flex items-center gap-2 px-3 py-1 border border-(--border-default) transition-all whitespace-nowrap shrink-0",
                config.bgColor,
                className
            )}
        >
            <Icon
                className={cn(
                    "w-3 h-3 shrink-0",
                    config.color,
                    config.animate && "animate-spin"
                )}
            />
            <span
                className={cn(
                    "text-[10px] font-black uppercase tracking-widest whitespace-nowrap",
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
