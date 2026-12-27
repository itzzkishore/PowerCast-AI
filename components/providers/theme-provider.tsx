"use client"

import * as React from "react"

export type Theme = "slate"
export type ResolvedTheme = "dark"

interface ThemeContextType {
  theme: Theme
  resolvedTheme: ResolvedTheme
  setTheme: (theme: Theme) => void
}

const ThemeContext = React.createContext<ThemeContextType | undefined>(undefined)

/**
 * Single balanced mid-tone slate engineering theme (no light/dark switcher).
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  React.useEffect(() => {
    const root = document.documentElement
    root.classList.remove("light")
    root.classList.add("dark")
    const metaTheme = document.querySelector('meta[name="theme-color"]')
    if (metaTheme) {
      metaTheme.setAttribute("content", "#1c2331")
    }
  }, [])

  const value = React.useMemo<ThemeContextType>(
    () => ({
      theme: "slate",
      resolvedTheme: "dark",
      setTheme: () => {},
    }),
    []
  )

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme() {
  const context = React.useContext(ThemeContext)
  if (!context) {
    return {
      theme: "slate" as Theme,
      resolvedTheme: "dark" as ResolvedTheme,
      setTheme: () => {},
    }
  }
  return context
}
