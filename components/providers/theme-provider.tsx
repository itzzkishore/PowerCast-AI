"use client"

import * as React from "react"

export type Theme = "light" | "dark" | "system"
export type ResolvedTheme = "light" | "dark"

interface ThemeContextType {
  theme: Theme
  resolvedTheme: ResolvedTheme
  setTheme: (theme: Theme) => void
}

const ThemeContext = React.createContext<ThemeContextType | undefined>(undefined)

const STORAGE_KEY = "powercast-theme"

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = React.useState<Theme>("system")
  const [resolvedTheme, setResolvedTheme] = React.useState<ResolvedTheme>("light")
  const [mounted, setMounted] = React.useState(false)

  // Get system preference
  const getSystemTheme = React.useCallback((): ResolvedTheme => {
    if (typeof window === "undefined") return "light"
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
  }, [])

  // Apply theme to document
  const applyTheme = React.useCallback((newTheme: Theme) => {
    if (typeof window === "undefined") return
    const root = document.documentElement
    
    // Block transitions during theme switch
    root.classList.add("theme-transitioning")
    
    // Remove existing theme classes
    root.classList.remove("light", "dark")
    
    // Determine resolved theme
    const resolved: ResolvedTheme = newTheme === "system" ? getSystemTheme() : newTheme
    
    // Apply new theme class
    root.classList.add(resolved)
    setResolvedTheme(resolved)
    
    // Update meta theme-color for mobile browsers
    const metaTheme = document.querySelector('meta[name="theme-color"]')
    if (metaTheme) {
      metaTheme.setAttribute("content", resolved === "dark" ? "#1a1d24" : "#e4ebf5")
    }
    
    // Re-enable transitions after 2 frames
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        root.classList.remove("theme-transitioning")
      })
    })
  }, [getSystemTheme])

  // Set theme and persist
  const setTheme = React.useCallback((newTheme: Theme) => {
    setThemeState(newTheme)
    if (typeof window !== "undefined") {
      localStorage.setItem(STORAGE_KEY, newTheme)
      applyTheme(newTheme)
    }
  }, [applyTheme])

  // Initialize theme on mount
  React.useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY) as Theme | null
    const initial = stored || "system"
    setThemeState(initial)
    applyTheme(initial)
    setMounted(true)
  }, [applyTheme])

  // Listen for system theme changes
  React.useEffect(() => {
    if (theme !== "system") return

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)")
    const handleChange = () => applyTheme("system")

    mediaQuery.addEventListener("change", handleChange)
    return () => mediaQuery.removeEventListener("change", handleChange)
  }, [theme, applyTheme])

  // Prevent hydration mismatch by hiding content until mounted
  if (!mounted) {
    return (
      <div style={{ visibility: "hidden", height: "100vh" }}>
        {children}
      </div>
    )
  }

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme() {
  const context = React.useContext(ThemeContext)
  if (!context) {
    // Return safe defaults during SSR or when outside provider
    return {
      theme: "system" as Theme,
      resolvedTheme: "light" as ResolvedTheme,
      setTheme: () => {},
    }
  }
  return context
}
