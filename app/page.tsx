"use client"

import { DashboardTab } from "@/components/dashboard/dashboard-tab"
import { ForecastsTab } from "@/components/forecasts/forecasts-tab"
import { OptimizeTab } from "@/components/optimization/optimize-tab"
import { CommandCenter } from "@/components/dashboard/command-center"
import { PlantsTab } from "@/components/plants/plants-tab"
import { ScenariosPatternsTab } from "@/components/scenarios/scenarios-patterns-tab"
import { useNavigationStore } from "@/lib/store/navigation-store"

export default function HomePage() {
  const { activeTab, setActiveTab } = useNavigationStore()

  return (
    <main className="max-w-7xl mx-auto px-4 md:px-8 py-6">
      {activeTab === "command-center" && <CommandCenter />}
      {activeTab === "dashboard" && (
        <DashboardTab onNavigateToForecasts={() => setActiveTab("forecasts")} />
      )}
      {activeTab === "forecasts" && <ForecastsTab />}
      {activeTab === "plants" && <PlantsTab />}
      {activeTab === "scenarios" && <ScenariosPatternsTab />}
      {activeTab === "optimize" && <OptimizeTab />}
    </main>
  )
}
