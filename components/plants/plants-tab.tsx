"use client"

import { useState, useCallback, useEffect } from "react"
import { NeuCard, NeuCardHeader, NeuCardTitle, NeuCardContent } from "@/components/ui/neu-card"
import { NeuButton } from "@/components/ui/neu-button"
import {
  Plus,
  Sun,
  Droplets,
  Atom,
  Flame,
  Wind,
  MapPin,
  Activity,
  Edit,
  Trash2,
  Power,
  RefreshCw,
  AlertCircle,
  AlertTriangle,
  X,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { api } from "@/lib/api/client"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "react-hot-toast"

interface BackendPlant {
  id: string
  name: string
  type: "solar" | "hydro" | "nuclear" | "thermal" | "wind"
  capacity_mw: number
  current_output_mw: number
  status: "online" | "offline" | "maintenance"
  location?: string | null
  efficiency_pct?: number | null
}

const PLANT_ICONS: Record<string, typeof Sun> = {
  solar: Sun,
  hydro: Droplets,
  nuclear: Atom,
  thermal: Flame,
  wind: Wind,
}

const PLANT_COLORS: Record<string, { primary: string; bg: string }> = {
  solar: { primary: "var(--plant-solar)", bg: "var(--plant-solar-bg)" },
  hydro: { primary: "var(--plant-hydro)", bg: "var(--plant-hydro-bg)" },
  nuclear: { primary: "var(--plant-nuclear)", bg: "var(--plant-nuclear-bg)" },
  thermal: { primary: "var(--plant-thermal)", bg: "var(--plant-thermal-bg)" },
  wind: { primary: "var(--plant-wind)", bg: "var(--plant-wind-bg)" },
}

const FILTER_OPTIONS = ["all", "solar", "hydro", "nuclear", "thermal", "wind"] as const

const EMPTY_FORM = {
  name: "",
  type: "solar" as BackendPlant["type"],
  capacity_mw: 500,
  current_output_mw: 0,
  location: "",
  status: "online" as BackendPlant["status"],
}

export function PlantsTab() {
  const [plants, setPlants] = useState<BackendPlant[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filterType, setFilterType] = useState<string>("all")
  const [selectedPlant, setSelectedPlant] = useState<string | null>(null)
  const [isMockMode, setIsMockMode] = useState<boolean | null>(null)

  // Add / Edit dialog state
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [saving, setSaving] = useState(false)

  const loadPlants = useCallback(async () => {
    setIsLoading(true)
    setError(null)
    try {
      const [plantsRes, healthRes] = await Promise.all([
        api.plants.list() as Promise<{ plants: BackendPlant[]; total: number }>,
        fetch("/api/forecast")
          .then((r) => r.json())
          .catch(() => null),
      ])
      setPlants(plantsRes.plants || [])
      if (healthRes?.health?.database_connected === false) {
        setIsMockMode(true)
      } else if (healthRes?.health?.database_connected === null) {
        setIsMockMode(false)
      } else {
        setIsMockMode(null)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load plants from backend.")
      setPlants([])
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    loadPlants()
  }, [loadPlants])

  const openAdd = () => {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setFormOpen(true)
  }

  const openEdit = (plant: BackendPlant) => {
    setEditingId(plant.id)
    setForm({
      name: plant.name,
      type: plant.type,
      capacity_mw: plant.capacity_mw,
      current_output_mw: plant.current_output_mw,
      location: plant.location || "",
      status: plant.status,
    })
    setFormOpen(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.name.trim() || form.capacity_mw <= 0) {
      toast.error("Plant name and capacity > 0 are required")
      return
    }
    setSaving(true)
    try {
      if (editingId) {
        await api.plants.update(editingId, form)
        toast.success("Plant updated")
      } else {
        await api.plants.create(form)
        toast.success("Plant created")
      }
      setFormOpen(false)
      setEditingId(null)
      await loadPlants()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save plant")
    } finally {
      setSaving(false)
    }
  }

  const handleToggleStatus = async (plant: BackendPlant) => {
    const nextStatus: BackendPlant["status"] = plant.status === "online" ? "offline" : "online"
    try {
      await api.plants.update(plant.id, { status: nextStatus })
      toast.success(`${plant.name} marked ${nextStatus}`)
      await loadPlants()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update status")
    }
  }

  const handleDelete = async (plant: BackendPlant) => {
    try {
      await api.plants.delete(plant.id)
      toast.success(`Deleted ${plant.name}`)
      setSelectedPlant(null)
      await loadPlants()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete plant")
    }
  }

  const filteredPlants =
    filterType === "all" ? plants : plants.filter((p) => p.type === filterType)
  const totalOutput = plants.reduce((sum, p) => sum + (p.current_output_mw || 0), 0)
  const totalCapacity = plants.reduce((sum, p) => sum + (p.capacity_mw || 0), 0)
  const onlinePlants = plants.filter((p) => p.status === "online").length

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl data-mono font-bold text-(--text-primary) mb-1">
            Power Plants
          </h2>
          <p className="text-[10px] font-black uppercase tracking-widest text-(--text-muted)">
            Backend asset registry CRUD — no live plant telemetry connected
          </p>
        </div>
        <div className="flex items-center gap-2">
          <NeuButton variant="ghost" size="sm" onClick={loadPlants} aria-label="Refresh plants">
            <RefreshCw className={cn("w-4 h-4", isLoading && "animate-spin")} />
          </NeuButton>
          <NeuButton variant="primary" size="md" onClick={openAdd}>
            <Plus className="w-4 h-4 mr-2" />
            Add Plant
          </NeuButton>
        </div>
      </div>

      {/* Honest Data Source Notice */}
      {isMockMode === true && (
        <div className="p-3 border border-(--accent-warning) bg-(--accent-warning)/10 flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
          <AlertTriangle className="w-4 h-4 text-(--accent-warning) shrink-0" />
          <span>
            IN-MEMORY MOCK DATABASE ACTIVE — Changes persist only until the backend restarts (Supabase not configured).
          </span>
        </div>
      )}

      {error && (
        <div className="p-4 border border-(--accent-danger) bg-(--accent-danger)/10 flex items-center gap-2 text-[10px] font-black text-(--text-primary)">
          <AlertCircle className="w-4 h-4 text-(--accent-danger) shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Inline Add / Edit Form */}
      {formOpen && (
        <NeuCard variant="raised" padding="lg">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-[11px] font-black uppercase tracking-widest text-(--text-primary)">
              {editingId ? "Edit Plant" : "Add New Plant"}
            </h3>
            <button onClick={() => setFormOpen(false)} aria-label="Close plant form">
              <X className="w-4 h-4 text-(--text-muted)" />
            </button>
          </div>
          <form onSubmit={handleSave} className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              type="text"
              required
              placeholder="Plant name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="px-3 py-2 bg-(--surface-elevated) border border-(--border-default) text-[11px] text-(--text-primary)"
            />
            <select
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value as BackendPlant["type"] })}
              aria-label="Plant type"
              className="px-3 py-2 bg-(--surface-elevated) border border-(--border-default) text-[11px] text-(--text-primary)"
            >
              <option value="solar">Solar</option>
              <option value="wind">Wind</option>
              <option value="hydro">Hydro</option>
              <option value="thermal">Thermal</option>
              <option value="nuclear">Nuclear</option>
            </select>
            <input
              type="text"
              placeholder="Location (optional)"
              value={form.location}
              onChange={(e) => setForm({ ...form, location: e.target.value })}
              className="px-3 py-2 bg-(--surface-elevated) border border-(--border-default) text-[11px] text-(--text-primary)"
            />
            <input
              type="number"
              min={1}
              required
              placeholder="Capacity MW"
              value={form.capacity_mw}
              onChange={(e) => setForm({ ...form, capacity_mw: Number(e.target.value) })}
              className="px-3 py-2 bg-(--surface-elevated) border border-(--border-default) text-[11px] text-(--text-primary)"
            />
            <input
              type="number"
              min={0}
              placeholder="Recorded output MW"
              value={form.current_output_mw}
              onChange={(e) => setForm({ ...form, current_output_mw: Number(e.target.value) })}
              className="px-3 py-2 bg-(--surface-elevated) border border-(--border-default) text-[11px] text-(--text-primary)"
            />
            <select
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value as BackendPlant["status"] })}
              aria-label="Plant status"
              className="px-3 py-2 bg-(--surface-elevated) border border-(--border-default) text-[11px] text-(--text-primary)"
            >
              <option value="online">Online</option>
              <option value="offline">Offline</option>
              <option value="maintenance">Maintenance</option>
            </select>
            <div className="md:col-span-3 flex justify-end gap-2 mt-1">
              <NeuButton variant="ghost" size="sm" type="button" onClick={() => setFormOpen(false)}>
                Cancel
              </NeuButton>
              <NeuButton variant="primary" size="sm" type="submit" loading={saving} disabled={saving}>
                {editingId ? "Save Changes" : "Create Plant"}
              </NeuButton>
            </div>
          </form>
        </NeuCard>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => (
            <NeuCard key={i} variant="raised" padding="lg">
              <Skeleton className="h-8 w-2/3 mb-4" />
              <Skeleton className="h-20 w-full" />
            </NeuCard>
          ))}
        </div>
      ) : (
        <>
          {/* Summary Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <NeuCard variant="flat" padding="md">
              <div className="text-center">
                <p className="text-xl data-mono font-bold text-(--text-primary)">{plants.length}</p>
                <p className="text-[10px] font-black uppercase tracking-widest text-(--text-muted)">
                  Total Plants
                </p>
              </div>
            </NeuCard>
            <NeuCard variant="flat" padding="md">
              <div className="text-center">
                <p className="text-xl data-mono font-bold text-(--accent-success)">{onlinePlants}</p>
                <p className="text-[10px] font-black uppercase tracking-widest text-(--text-muted)">
                  Marked Online
                </p>
              </div>
            </NeuCard>
            <NeuCard variant="flat" padding="md">
              <div className="text-center">
                <p className="text-xl data-mono font-bold text-(--accent-primary)">
                  {Math.round(totalOutput).toLocaleString()}
                </p>
                <p className="text-[10px] font-black uppercase tracking-widest text-(--text-muted)">
                  Stored MW (Not Live)
                </p>
              </div>
            </NeuCard>
            <NeuCard variant="flat" padding="md">
              <div className="text-center">
                <p className="text-xl data-mono font-bold text-(--text-primary)">
                  {totalCapacity > 0 ? ((totalOutput / totalCapacity) * 100).toFixed(1) : 0}%
                </p>
                <p className="text-[10px] font-black uppercase tracking-widest text-(--text-muted)">
                  Utilization
                </p>
              </div>
            </NeuCard>
          </div>

          {/* Filter Tabs */}
          <div className="flex items-center gap-2 overflow-x-auto pb-2">
            {FILTER_OPTIONS.map((filter) => (
              <button
                key={filter}
                onClick={() => setFilterType(filter)}
                className={cn(
                  "px-3 py-1.5 rounded-none text-[10px] font-black uppercase tracking-widest whitespace-nowrap transition-all",
                  filterType === filter
                    ? "neu-pressed text-(--accent-primary)"
                    : "glass-panel border border-(--border-default) text-(--text-secondary) hover:text-(--text-primary)"
                )}
              >
                {filter}
              </button>
            ))}
          </div>

          {filteredPlants.length === 0 ? (
            <NeuCard variant="raised" padding="lg">
              <div className="text-center py-12">
                <Activity className="w-12 h-12 mx-auto mb-3 text-(--text-muted) opacity-50" />
                <p className="text-[10px] font-black uppercase tracking-widest text-(--text-muted)">
                  No plants found
                </p>
              </div>
            </NeuCard>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredPlants.map((plant) => {
                const Icon = PLANT_ICONS[plant.type] || Sun
                const colors = PLANT_COLORS[plant.type] || {
                  primary: "var(--accent-primary)",
                  bg: "var(--accent-bg)",
                }
                const utilization =
                  plant.capacity_mw > 0
                    ? Math.min(100, Math.round((plant.current_output_mw / plant.capacity_mw) * 100))
                    : 0

                return (
                  <NeuCard
                    key={plant.id}
                    variant="raised"
                    padding="lg"
                    className="group cursor-pointer"
                    onClick={() => setSelectedPlant(selectedPlant === plant.id ? null : plant.id)}
                  >
                    <NeuCardHeader>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="p-3 rounded-none" style={{ backgroundColor: colors.bg }}>
                            <Icon className="w-5 h-5" style={{ color: colors.primary }} />
                          </div>
                          <div className="min-w-0">
                            <NeuCardTitle className="text-sm truncate">{plant.name}</NeuCardTitle>
                            <div className="flex items-center gap-1 text-[9px] font-black uppercase tracking-widest text-(--text-muted) mt-1">
                              <MapPin className="w-3 h-3 shrink-0" />
                              <span className="truncate">{plant.location || "No location"}</span>
                            </div>
                          </div>
                        </div>
                        <span
                          className={cn(
                            "px-2 py-1 text-[9px] font-black uppercase tracking-widest shrink-0",
                            plant.status === "online"
                              ? "bg-(--accent-success)/10 text-(--accent-success)"
                              : plant.status === "maintenance"
                                ? "bg-(--accent-warning)/10 text-(--accent-warning)"
                                : "bg-(--accent-danger)/10 text-(--accent-danger)"
                          )}
                        >
                          {plant.status}
                        </span>
                      </div>
                    </NeuCardHeader>

                    <NeuCardContent>
                      <div className="space-y-3 mt-4">
                        <div>
                          <div className="flex justify-between text-[10px] font-black uppercase tracking-widest mb-1.5">
                            <span className="text-(--text-muted)">Stored Output</span>
                            <span className="text-(--text-primary)">
                              {Math.round(plant.current_output_mw)} / {plant.capacity_mw} MW
                            </span>
                          </div>
                          <div className="h-2 bg-(--surface-elevated) border border-(--border-default) overflow-hidden">
                            <div
                              className="h-full transition-all"
                              style={{ width: `${utilization}%`, backgroundColor: colors.primary }}
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-(--border-subtle) text-[10px] font-black uppercase tracking-widest">
                          <span className="text-(--text-muted)">
                            Efficiency: {plant.efficiency_pct != null ? `${plant.efficiency_pct}%` : "N/A"}
                          </span>
                          <span style={{ color: colors.primary }}>{utilization}%</span>
                        </div>

                        {selectedPlant === plant.id && (
                          <div
                            className="flex items-center gap-2 pt-3 border-t border-(--border-subtle)"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <NeuButton
                              variant="secondary"
                              size="sm"
                              className="flex-1"
                              onClick={() => openEdit(plant)}
                            >
                              <Edit className="w-3 h-3 mr-1" /> Edit
                            </NeuButton>
                            <NeuButton
                              variant="secondary"
                              size="sm"
                              onClick={() => handleToggleStatus(plant)}
                              aria-label={`Toggle status for ${plant.name}`}
                            >
                              <Power className="w-3 h-3 mr-1" />
                              {plant.status === "online" ? "Offline" : "Online"}
                            </NeuButton>
                            <NeuButton
                              variant="ghost"
                              size="sm"
                              onClick={() => handleDelete(plant)}
                              aria-label={`Delete ${plant.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5 text-(--accent-danger)" />
                            </NeuButton>
                          </div>
                        )}
                      </div>
                    </NeuCardContent>
                  </NeuCard>
                )
              })}
            </div>
          )}
        </>
      )}
    </div>
  )
}
