"use client"

import { create } from "zustand"

export type TabId = "command-center" | "dashboard" | "forecasts" | "plants" | "scenarios" | "optimize"

interface NavigationStore {
  activeTab: TabId
  setActiveTab: (tab: TabId) => void
}

export const useNavigationStore = create<NavigationStore>((set) => ({
  activeTab: "command-center",
  setActiveTab: (tab) => set({ activeTab: tab }),
}))
