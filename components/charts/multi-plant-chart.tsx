"use client"

import { useMemo } from "react"
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from "recharts"
import type { PlantType } from "@/lib/types/plant"
import { PLANT_COLORS } from "@/lib/types/plant"
import type { ForecastDataPoint } from "@/lib/utils/mock-data"

interface MultiPlantChartProps {
  data: Record<PlantType, ForecastDataPoint[]>
  visiblePlants: PlantType[]
  height?: number
  showLegend?: boolean
}

interface TooltipPayloadEntry {
  name?: string
  color?: string
  value?: number
}

interface CustomTooltipProps {
  active?: boolean
  payload?: TooltipPayloadEntry[]
  label?: string
}

// Custom tooltip
function CustomTooltip({ active, payload, label }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null

  return (
    <div className="neu-raised p-3 rounded-none bg-(--surface) min-w-[160px]">
      <p className="text-[9px] font-black uppercase tracking-widest text-(--text-muted) mb-2">{label}</p>
      <div className="space-y-1.5">
        {payload.map((entry) => (
          <div key={entry.name ?? "series"} className="flex justify-between gap-4 items-center">
            <div className="flex items-center gap-2">
              <span
                className="w-2 h-2 rounded-none"
                style={{ backgroundColor: entry.color }}
              />
              <span className="text-[9px] font-black uppercase tracking-widest text-(--text-secondary) capitalize">
                {entry.name}
              </span>
            </div>
            <span className="text-[10px] font-black uppercase tracking-widest text-(--text-primary)">
              {entry.value?.toFixed(0)} MW
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

interface LegendPayloadEntry {
  value?: string
  color?: string
}

interface CustomLegendProps {
  payload?: LegendPayloadEntry[]
  onClick?: (value: string) => void
}

// Custom legend
function CustomLegend({ payload, onClick }: CustomLegendProps) {
  if (!payload || payload.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2 justify-center mt-4">
      {payload.map((entry) => {
        const key = entry.value ?? ""
        return (
          <button
            key={key}
            onClick={() => onClick?.(key)}
            className="flex items-center gap-1.5 px-2 py-1 rounded-none text-[9px] font-black uppercase tracking-widest transition-all hover:scale-105"
            style={{ color: entry.color }}
          >
            <span
              className="w-2.5 h-2.5 rounded-none"
              style={{ backgroundColor: entry.color }}
            />
            <span className="capitalize">{key}</span>
          </button>
        )
      })}
    </div>
  )
}

type MultiPlantChartRow = {
  time: string
} & Partial<Record<PlantType, number>>

export function MultiPlantChart({
  data,
  visiblePlants,
  height = 350,
  showLegend = true,
}: MultiPlantChartProps) {
  // Merge all plant data by timestamp
  const chartData = useMemo(() => {
    const timestampMap = new Map<string, MultiPlantChartRow>()

    for (const plantType of visiblePlants) {
      const plantData = data[plantType]
      if (!plantData) continue

      for (const point of plantData) {
        const existing: MultiPlantChartRow = timestampMap.get(point.time) ?? { time: point.time }
        existing[plantType] = point.value
        timestampMap.set(point.time, existing)
      }
    }

    return Array.from(timestampMap.values())
  }, [data, visiblePlants])

  return (
    <div className="w-full">
      <ResponsiveContainer width="100%" height={height}>
        <AreaChart
          data={chartData}
          margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
        >
          <defs>
            {visiblePlants.map((plantType) => (
              <linearGradient
                key={plantType}
                id={`gradient-${plantType}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="5%"
                  stopColor={PLANT_COLORS[plantType].primary}
                  stopOpacity={0.3}
                />
                <stop
                  offset="95%"
                  stopColor={PLANT_COLORS[plantType].primary}
                  stopOpacity={0}
                />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="var(--chart-grid)"
            vertical={false}
          />
          <XAxis
            dataKey="time"
            tick={{ fontSize: 11, fill: "var(--chart-axis)" }}
            tickLine={false}
            axisLine={{ stroke: "var(--chart-grid)" }}
            interval="preserveStartEnd"
          />
          <YAxis
            tick={{ fontSize: 11, fill: "var(--chart-axis)" }}
            tickLine={false}
            axisLine={false}
            tickFormatter={(value) => `${value}`}
            width={50}
            label={{
              value: "MW",
              angle: -90,
              position: "insideLeft",
              style: { fontSize: 11, fill: "var(--chart-axis)" },
            }}
          />
          <Tooltip content={<CustomTooltip />} />
          {showLegend && <Legend content={<CustomLegend />} />}

          {visiblePlants.map((plantType) => (
            <Area
              key={plantType}
              type="monotone"
              dataKey={plantType}
              name={plantType}
              stroke={PLANT_COLORS[plantType].primary}
              strokeWidth={2}
              fill={`url(#gradient-${plantType})`}
              fillOpacity={1}
              dot={false}
              activeDot={{
                r: 5,
                fill: PLANT_COLORS[plantType].primary,
                stroke: "var(--surface)",
                strokeWidth: 2,
              }}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
