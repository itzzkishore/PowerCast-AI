"use client"

import { 
  Power, 
  Pencil, 
  Trash2,
  Sun,
  Droplets,
  Atom,
  Flame,
  Wind,
  Zap,
  Activity
} from "lucide-react"
import { cn } from "@/lib/utils"
import type { PlantType, Generator } from "@/lib/types/plant"

interface GeneratorCardProps {
  generator: Generator
  onEdit: (generator: Generator) => void
  onDelete: (id: string) => void
  onToggleOnline: (id: string) => void
}

const TYPE_ICONS: Record<PlantType, typeof Sun> = {
  solar: Sun,
  hydro: Droplets,
  nuclear: Atom,
  thermal: Flame,
  wind: Wind,
}

const TYPE_COLORS: Record<PlantType, string> = {
  solar: "var(--accent-primary)",
  hydro: "var(--accent-primary)",
  nuclear: "var(--accent-secondary)",
  thermal: "var(--grid-warning)",
  wind: "var(--accent-primary)",
}

export function GeneratorCard({ 
  generator, 
  onEdit, 
  onDelete, 
  onToggleOnline 
}: GeneratorCardProps) {
  const Icon = generator.unitType ? TYPE_ICONS[generator.unitType] : Zap
  const color = generator.unitType ? TYPE_COLORS[generator.unitType] : "var(--accent-primary)"
  
  return (
    <div 
      className={cn(
        "group relative p-4 border border-(--border-default) transition-all overflow-hidden",
        "bg-(--surface-elevated) hover:bg-(--background)",
        "hover:border-(--accent-primary) hover:shadow-[0_0_20px_rgba(0,229,255,0.1)]",
        !generator.isOnline && "opacity-60"
      )}
    >
      <div className="flex items-center gap-4">
        {/* Status indicator bar */}
        <div 
          className={cn(
            "absolute left-0 top-0 bottom-0 w-1 transition-all",
            generator.isOnline ? "bg-(--accent-success) shadow-[0_0_10px_var(--accent-success)]" : "bg-(--grid-critical)"
          )}
        />

        {/* Icon / Status Matrix */}
        <div className="relative">
          <div 
            className="w-12 h-12 border border-(--border-default) flex items-center justify-center shrink-0 bg-(--background) group-hover:border-(--accent-primary) transition-all"
          >
            <Icon 
              className={cn("w-6 h-6 transition-all", generator.isOnline && "animate-pulse")}
              style={{ color: generator.isOnline ? color : "var(--text-muted)" }}
            />
          </div>
          {generator.isOnline && (
             <div className="absolute -top-1 -right-1 w-3 h-3 bg-(--accent-success) border-2 border-(--background) shadow-[0_0_5px_var(--accent-success)]" />
          )}
        </div>
        
        {/* Unit Telemetry */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <h4 className="text-[11px] font-black text-(--text-primary) truncate uppercase tracking-[0.1em]">
              {generator.name}
            </h4>
            <span className="text-[8px] font-mono text-(--text-muted) border border-(--border-default) px-1">
              ID_{generator.id.slice(0, 4).toUpperCase()}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
               <Activity className="w-3 h-3 text-(--text-muted)" />
               <span className="text-[13px] font-black text-(--text-primary) data-mono leading-none">{generator.capacity}</span>
               <span className="text-[8px] font-black text-(--text-muted) uppercase tracking-tighter">MW_RATED</span>
            </div>
            <div className="w-px h-3 bg-(--border-default)" />
            <span className={cn(
              "text-[8px] font-black uppercase tracking-widest px-2 py-0.5 border",
              generator.isOnline 
                ? "text-(--accent-success) border-(--accent-success)/30 bg-(--accent-success)/5" 
                : "text-(--grid-critical) border-(--grid-critical)/30 bg-(--grid-critical)/5"
            )}>
              {generator.isOnline ? "ACTIVE" : "STANDBY"}
            </span>
          </div>
        </div>
        
        {/* Control Interface */}
        <div className="flex items-center gap-1.5 translate-x-4 opacity-0 group-hover:translate-x-0 group-hover:opacity-100 transition-all">
          <button
            onClick={() => onToggleOnline(generator.id)}
            className={cn(
              "w-9 h-9 border flex items-center justify-center transition-all",
              generator.isOnline 
                ? "text-(--accent-success) border-(--accent-success)/20 hover:bg-(--accent-success) hover:text-(--text-inverted)" 
                : "text-(--text-muted) border-(--border-default) hover:text-(--accent-success) hover:border-(--accent-success)"
            )}
            title={generator.isOnline ? "TERMINATE_UNIT" : "BOOT_UNIT"}
          >
            <Power className="w-4 h-4" />
          </button>
          <button
            onClick={() => onEdit(generator)}
            className="w-9 h-9 border border-(--border-default) text-(--text-muted) hover:text-(--accent-primary) hover:border-(--accent-primary) flex items-center justify-center transition-all"
            title="RECONFIGURE"
          >
            <Pencil className="w-4 h-4" />
          </button>
          <button
            onClick={() => onDelete(generator.id)}
            className="w-9 h-9 border border-(--border-default) text-(--text-muted) hover:text-(--grid-critical) hover:border-(--grid-critical) flex items-center justify-center transition-all"
            title="DECOMMISSION"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>
      
      {/* Background Matrix Detail */}
      <div className="absolute right-0 bottom-0 opacity-[0.03] pointer-events-none select-none p-1 font-mono text-[6px] uppercase leading-none">
        UNIT_AUTH_SIG: {generator.id.slice(0, 8)}<br/>
        TELEMETRY_LINK_ESTABLISHED<br/>
        ENCRYPTION_AES_256
      </div>
    </div>
  )
}


