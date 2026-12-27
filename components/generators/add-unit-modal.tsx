"use client"

import { useState, useEffect } from "react"
import { 
  X, 
  ChevronRight, 
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  Sun,
  Droplets,
  Atom,
  Flame,
  Wind,
  Zap,
  Activity,
  Cpu
} from "lucide-react"
import { cn } from "@/lib/utils"
import type { PlantType, Generator } from "@/lib/types/plant"
import { GENERATOR_DEFAULTS } from "@/lib/types/plant"

interface AddUnitModalProps {
  isOpen: boolean
  onClose: () => void
  onAdd: (generator: Generator) => void
  existingGenerators: Generator[]
  plantCapacity: number
  editGenerator?: Generator | null
}

const UNIT_TYPES: { value: PlantType; label: string; icon: typeof Sun; color: string }[] = [
  { value: "thermal", label: "THERMAL", icon: Flame, color: "#FF3D00" },
  { value: "hydro", label: "HYDRO", icon: Droplets, color: "#2979FF" },
  { value: "solar", label: "SOLAR", icon: Sun, color: "#FFD600" },
  { value: "wind", label: "WIND", icon: Wind, color: "#00E5FF" },
  { value: "nuclear", label: "NUCLEAR", icon: Atom, color: "#00E676" },
]

export function AddUnitModal({ 
  isOpen, 
  onClose, 
  onAdd, 
  existingGenerators, 
  plantCapacity,
  editGenerator 
}: AddUnitModalProps) {
  const [step, setStep] = useState(1)
  const [showAdvanced, setShowAdvanced] = useState(false)
  
  const [name, setName] = useState("")
  const [capacity, setCapacity] = useState<number>(0)
  const [unitType, setUnitType] = useState<PlantType | null>(null)
  const [minTurndown, setMinTurndown] = useState(30)
  const [rampRate, setRampRate] = useState(10)

  useEffect(() => {
    if (isOpen && !editGenerator) {
      const index = existingGenerators.length + 1
      setName(`UNIT_${String.fromCharCode(64 + index)}`)
      
      const usedCapacity = existingGenerators.reduce((sum, g) => sum + g.capacity, 0)
      const remaining = Math.max(0, plantCapacity - usedCapacity)
      setCapacity(remaining > 0 ? remaining : Math.round(plantCapacity / index))
      
      setUnitType(null)
      setMinTurndown(30)
      setRampRate(10)
      setStep(1)
      setShowAdvanced(false)
    } else if (editGenerator) {
      setName(editGenerator.name)
      setCapacity(editGenerator.capacity)
      setUnitType(editGenerator.unitType || null)
      setMinTurndown(editGenerator.minTurndown)
      setRampRate(editGenerator.rampRate)
      setStep(1)
    }
  }, [isOpen, editGenerator, existingGenerators, plantCapacity])

  useEffect(() => {
    if (unitType && !editGenerator) {
      const defaults = GENERATOR_DEFAULTS[unitType]
      setMinTurndown(defaults.minTurndown ?? 30)
      setRampRate(defaults.rampRate ?? 10)
    }
  }, [unitType, editGenerator])

  const handleSubmit = () => {
    const generator: Generator = {
      id: editGenerator?.id || `gen-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      name: name.trim() || `UNIT_${String.fromCharCode(65 + existingGenerators.length)}`,
      capacity,
      minTurndown,
      rampRate,
      isOnline: editGenerator?.isOnline ?? true,
      unitType: unitType || undefined,
    }
    onAdd(generator)
    onClose()
  }

  const canProceedStep1 = name.trim() && capacity > 0
  const canProceedStep2 = unitType !== null
  const isEditMode = !!editGenerator

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      {/* Backdrop */}
      <div 
        className="absolute inset-0 bg-black/60 backdrop-blur-md animate-fade-in"
        onClick={onClose}
      />
      
      {/* Modal Container */}
      <div className="relative z-10 w-full max-w-md mx-4 glass-panel border border-(--border-default) p-8 animate-scale-in">
        {/* Header */}
        <div className="flex items-center justify-between mb-8 border-b border-(--border-default) pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 border border-(--accent-primary) flex items-center justify-center">
              <Cpu className="w-5 h-5 text-(--accent-primary)" />
            </div>
            <div>
              <h3 className="text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
                {isEditMode ? "NODE_EDIT" : "NODE_DEPLOY"}
              </h3>
              <p className="text-[10px] text-(--text-muted) font-black uppercase mt-0.5">
                PHASE 0{step} / 03
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 border border-(--border-default) flex items-center justify-center text-(--text-muted) hover:border-(--grid-critical) hover:text-(--grid-critical) transition-all"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step Indicator */}
        <div className="flex items-center gap-1 mb-8">
          {[1, 2, 3].map((s) => (
            <div
              key={s}
              className={cn(
                "flex-1 h-1 transition-all duration-500",
                s <= step 
                  ? "bg-(--accent-primary)" 
                  : "bg-(--surface-elevated)"
              )}
            />
          ))}
        </div>

        {/* Content Area */}
        <div className="min-h-[240px]">
          {/* Step 1: Unit Basics */}
          {step === 1 && (
            <div className="space-y-6 animate-fade-in">
              <div className="space-y-2">
                <label className="text-[10px] font-black text-(--text-muted) uppercase tracking-widest">
                  Unit Identifier
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="UNIT_X"
                  className="w-full bg-(--background) border border-(--border-default) px-4 py-3 text-sm font-black uppercase tracking-widest text-(--text-primary) focus:border-(--accent-primary) outline-none"
                  autoFocus
                />
              </div>
              <div className="space-y-2">
                <label className="text-[10px] font-black text-(--text-muted) uppercase tracking-widest">
                  Rated Capacity (MW)
                </label>
                <input
                  type="number"
                  value={capacity || ""}
                  onChange={(e) => setCapacity(Number(e.target.value))}
                  placeholder="000.00"
                  className="w-full bg-(--background) border border-(--border-default) px-4 py-3 text-sm font-black uppercase tracking-widest text-(--text-primary) data-mono focus:border-(--accent-primary) outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
              </div>
            </div>
          )}

          {/* Step 2: Unit Type */}
          {step === 2 && (
            <div className="space-y-4 animate-fade-in">
              <label className="text-[10px] font-black text-(--text-muted) uppercase tracking-widest block mb-2">
                Generation Profile Selection
              </label>
              <div className="grid grid-cols-1 gap-2">
                {UNIT_TYPES.map((type) => {
                  const Icon = type.icon
                  const isSelected = unitType === type.value
                  const color = type.color
                  return (
                    <button
                      key={type.value}
                      onClick={() => setUnitType(type.value)}
                      className={cn(
                        "flex items-center gap-4 px-4 py-3 border transition-all",
                        !isSelected && "border-(--border-default) hover:border-(--text-muted)"
                      )}
                      style={isSelected ? { borderColor: color, backgroundColor: `${color}15` } : undefined}
                    >
                      <div className={cn(
                        "w-8 h-8 flex items-center justify-center border",
                        !isSelected && "border-(--border-default) text-(--text-muted)"
                      )}
                      style={isSelected ? { borderColor: color, color: color } : undefined}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <span className={cn(
                        "text-[10px] font-black tracking-widest",
                        !isSelected && "text-(--text-primary)"
                      )}
                      style={isSelected ? { color: color } : undefined}
                      >
                        {type.label}
                      </span>
                      {isSelected && (
                        <div 
                          className="ml-auto w-2 h-2" 
                          style={{ backgroundColor: color, boxShadow: `0 0 8px ${color}` }}
                        />
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* Step 3: Advanced Settings */}
          {step === 3 && (
            <div className="space-y-6 animate-fade-in">
              {/* Summary Block */}
              <div className="p-4 border border-(--border-default) bg-(--surface-elevated) space-y-2">
                <div className="flex justify-between items-center text-[10px] font-black uppercase tracking-widest">
                  <span className="text-(--text-muted)">IDENTIFIER</span>
                  <span className="text-(--text-primary)">{name}</span>
                </div>
                <div className="flex justify-between items-center text-[10px] font-black uppercase tracking-widest">
                  <span className="text-(--text-muted)">CAPACITY</span>
                  <span className="text-(--text-primary) data-mono">{capacity} MW</span>
                </div>
                <div className="flex justify-between items-center text-[10px] font-black uppercase tracking-widest">
                  <span className="text-(--text-muted)">PROFILE</span>
                  <span className="text-(--accent-primary)">{unitType}</span>
                </div>
              </div>

              {/* Advanced Settings Toggle */}
              <button
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="flex items-center justify-between w-full px-4 py-3 border border-(--border-default) hover:border-(--accent-primary) transition-all"
              >
                <span className="text-[10px] font-black text-(--text-muted) uppercase tracking-widest">
                  Operational Parameters
                </span>
                {showAdvanced ? (
                  <ChevronUp className="w-4 h-4 text-(--text-muted)" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-(--text-muted)" />
                )}
              </button>

              {/* Advanced Settings Content */}
              <div className={cn(
                "space-y-4 transition-all duration-300 overflow-hidden",
                showAdvanced ? "max-h-[200px] opacity-100" : "max-h-0 opacity-0"
              )}>
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-(--text-muted) uppercase tracking-widest">
                    Min Turndown (%)
                  </label>
                  <input
                    type="number"
                    value={minTurndown}
                    onChange={(e) => setMinTurndown(Number(e.target.value))}
                    className="w-full bg-(--background) border border-(--border-default) px-3 py-1.5 text-sm font-black uppercase tracking-widest text-(--text-primary) data-mono outline-none focus:border-(--accent-primary) [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] font-black text-(--text-muted) uppercase tracking-widest">
                    Ramp Rate (MW/min)
                  </label>
                  <input
                    type="number"
                    value={rampRate}
                    onChange={(e) => setRampRate(Number(e.target.value))}
                    className="w-full bg-(--background) border border-(--border-default) px-3 py-1.5 text-sm font-black uppercase tracking-widest text-(--text-primary) data-mono outline-none focus:border-(--accent-primary) [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Navigation Buttons */}
        <div className="flex items-center gap-4 mt-8 pt-4 border-t border-(--border-default)">
          {step > 1 && (
            <button
              onClick={() => setStep(step - 1)}
              className="flex-1 px-4 py-3 border border-(--border-default) text-[10px] font-black uppercase tracking-widest hover:border-(--text-primary) transition-all flex items-center justify-center gap-2"
            >
              <ChevronLeft className="w-4 h-4" /> BACK
            </button>
          )}
          
          {step < 3 ? (
            <button
              onClick={() => setStep(step + 1)}
              disabled={step === 1 ? !canProceedStep1 : !canProceedStep2}
              className={cn(
                "flex-1 px-4 py-3 text-[10px] font-black uppercase tracking-widest transition-all flex items-center justify-center gap-2",
                (step === 1 ? canProceedStep1 : canProceedStep2)
                  ? "bg-(--accent-primary) text-(--text-inverted)"
                  : "bg-(--surface-elevated) text-(--text-muted) cursor-not-allowed"
              )}
            >
              NEXT <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              onClick={handleSubmit}
              className="flex-1 px-4 py-3 bg-(--accent-primary) text-(--text-inverted) text-[10px] font-black uppercase tracking-widest hover:shadow-[0_0_15px_var(--accent-primary)] transition-all flex items-center justify-center gap-2"
            >
              <Activity className="w-4 h-4" /> {isEditMode ? "UPDATE_NODE" : "COMMISSION_NODE"}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

