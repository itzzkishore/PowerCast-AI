"use client"

import { useState, useEffect, useRef } from "react"
import { Zap, Menu, X, User, LogOut, LayoutDashboard, TrendingUp, Sparkles, ShieldCheck, Factory, Layers } from "lucide-react"
import { ThemeToggle } from "@/components/ui/theme-toggle"
import { useAuth } from "@/lib/hooks/use-auth"
import { useNavigationStore, type TabId } from "@/lib/store/navigation-store"
import { cn } from "@/lib/utils"
import { ActiveModelIndicator } from "@/components/layout/active-model-indicator"

const TABS: { id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "command-center", label: "Command", icon: ShieldCheck },
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "forecasts", label: "Forecasts", icon: TrendingUp },
  { id: "plants", label: "Plants", icon: Factory },
  { id: "scenarios", label: "Scenarios", icon: Layers },
  { id: "optimize", label: "Optimize", icon: Sparkles },
]

export function Header() {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false)
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false)
  const profileMenuRef = useRef<HTMLDivElement>(null)
  const { user, isDemoMode, isAuthenticated, signOut } = useAuth()
  const { activeTab, setActiveTab } = useNavigationStore()

  useEffect(() => {
    if (!isProfileMenuOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsProfileMenuOpen(false)
    }
    const handleClickOutside = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setIsProfileMenuOpen(false)
      }
    }
    document.addEventListener("keydown", handleKeyDown)
    document.addEventListener("mousedown", handleClickOutside)
    return () => {
      document.removeEventListener("keydown", handleKeyDown)
      document.removeEventListener("mousedown", handleClickOutside)
    }
  }, [isProfileMenuOpen])

  const handleLogout = async () => {
    await signOut()
    setIsProfileMenuOpen(false)
  }

  return (
    <>
      {/* Industrial Header Bar */}
      <header className="fixed top-0 left-0 right-0 z-50 h-16 bg-(--background)/80 backdrop-blur-md border-b border-(--border-default)">
        <div className="max-w-7xl mx-auto h-full px-4 md:px-6 flex items-center justify-between gap-4">

          {/* Logo + Name */}
          <div className="flex items-center gap-3 shrink-0">
            <div className="w-8 h-8 flex items-center justify-center bg-(--accent-primary) shadow-[0_0_15px_rgba(0,229,255,0.3)]">
              <Zap className="w-5 h-5 text-(--text-inverted)" />
            </div>
            <span className="text-[10px] font-black uppercase tracking-widest text-(--text-primary) headline hidden sm:block whitespace-nowrap">
              POWERCAST <span className="text-(--accent-primary)">AI</span>
            </span>
          </div>

          {/* Center: Industrial Tab Navigation - Desktop */}
          <div className="hidden md:flex items-center h-full">
            <nav className="flex items-center h-full gap-1">
              {TABS.map((tab) => {
                const Icon = tab.icon
                const isActive = activeTab === tab.id
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      "h-full flex items-center gap-2 px-3 border-b-2 transition-all duration-200 text-[10px] font-black uppercase tracking-widest whitespace-nowrap",
                      isActive
                        ? "border-(--accent-primary) text-(--accent-primary) bg-(--accent-primary)/5"
                        : "border-transparent text-(--text-muted) hover:text-(--text-primary) hover:bg-(--surface-elevated)"
                    )}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{tab.label}</span>
                  </button>
                )
              })}
            </nav>
          </div>

          {/* Right: Controls */}
          <div className="flex items-center gap-3 shrink-0">
            {/* Active Model Indicator - Desktop */}
            <div className="hidden 2xl:block shrink-0">
              <ActiveModelIndicator />
            </div>

            {/* Theme Toggle - Desktop */}
            <div className="hidden md:block">
              <ThemeToggle />
            </div>

            {/* User Profile - Desktop */}
            <div ref={profileMenuRef} className="relative hidden md:block">
              <button
                onClick={() => setIsProfileMenuOpen(!isProfileMenuOpen)}
                aria-label="Open operator profile menu"
                aria-expanded={isProfileMenuOpen}
                className="flex items-center gap-2 px-3 py-1.5 border border-(--border-default) hover:border-(--accent-primary) transition-all"
              >
                <div className="w-6 h-6 bg-(--accent-secondary) flex items-center justify-center">
                  <User className="w-3.5 h-3.5 text-(--text-inverted)" />
                </div>
                <span className="text-[10px] font-black text-(--text-primary) uppercase tracking-widest hidden lg:inline">
                  {user?.email?.split('@')[0] || "Operator"}
                </span>
              </button>

              {/* Dropdown Menu */}
              {isProfileMenuOpen && (
                <div className="absolute right-0 top-full mt-1 w-56 p-2 bg-(--surface) border border-(--border-default) shadow-2xl z-50 animate-fade-in">
                  <div className="p-3 mb-2 bg-(--background)">
                    <p className="text-[10px] font-black text-(--accent-primary) uppercase tracking-widest mb-1">Grid Operator</p>
                    <p className="text-[9px] font-black uppercase tracking-widest text-(--text-primary) truncate font-mono">{user?.email}</p>
                  </div>

                  <p className="px-3 py-1.5 text-[9px] font-bold uppercase tracking-widest text-(--text-muted)">
                    {isDemoMode
                      ? "Demo Session Mode (Local Dev)"
                      : isAuthenticated
                        ? "Authenticated Session"
                        : "Signed Out"}
                  </p>

                  <div className="my-1 border-t border-(--border-default)" />

                  {isAuthenticated || isDemoMode ? (
                    <button
                      onClick={handleLogout}
                      className="w-full flex items-center gap-3 px-3 py-2 text-[10px] font-bold uppercase tracking-widest text-(--grid-critical) hover:bg-(--grid-critical)/10 transition-colors"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Deactivate Session
                    </button>
                  ) : (
                    <a
                      href="/login"
                      onClick={() => setIsProfileMenuOpen(false)}
                      className="w-full flex items-center gap-3 px-3 py-2 text-[10px] font-bold uppercase tracking-widest text-(--accent-primary) hover:bg-(--accent-primary)/10 transition-colors"
                    >
                      <User className="w-3.5 h-3.5" />
                      Sign In
                    </a>
                  )}
                </div>
              )}
            </div>

            {/* Mobile Menu Button */}
            <button
              onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
              className="md:hidden p-2 border border-(--border-default) text-(--text-secondary)"
              aria-label="Toggle menu"
            >
              {isMobileMenuOpen ? (
                <X className="w-5 h-5" />
              ) : (
                <Menu className="w-5 h-5" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Menu Overlay */}
      {isMobileMenuOpen && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 z-40 bg-black/20 backdrop-blur-sm md:hidden"
            onClick={() => setIsMobileMenuOpen(false)}
          />

          {/* Menu Panel - Floating Pill Card */}
          <div className="fixed top-20 left-4 right-4 z-50 p-4 rounded-none bg-(--surface)/95 backdrop-blur-xl border border-(--border-subtle) shadow-xl shadow-black/10 md:hidden animate-fade-in">
            {/* Mobile Tab Navigation */}
            <div className="mb-4">
              <p className="text-[9px] font-black uppercase tracking-widest text-(--text-muted) mb-2 px-1">
                Navigation
              </p>
              <div className="flex flex-col gap-1">
                {TABS.map((tab) => {
                  const Icon = tab.icon
                  const isActive = activeTab === tab.id
                  return (
                    <button
                      key={tab.id}
                      onClick={() => {
                        setActiveTab(tab.id)
                        setIsMobileMenuOpen(false)
                      }}
                      className={cn(
                        "flex items-center gap-3 px-4 py-3 rounded-none text-[10px] font-black uppercase tracking-widest font-medium transition-all",
                        isActive
                          ? "bg-(--accent-primary) text-white shadow-md shadow-(--accent-primary)/25"
                          : "bg-(--background)/50 text-(--text-secondary) hover:text-(--text-primary) hover:bg-(--background)"
                      )}
                    >
                      <Icon className="w-5 h-5" />
                      <span>{tab.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Theme Section */}
            <div className="py-3 border-t border-(--border-subtle)">
              <div className="flex items-center justify-between px-1">
                <p className="text-[9px] font-black uppercase tracking-widest text-(--text-muted)">
                  Theme
                </p>
                <ThemeToggle />
              </div>
            </div>

            {/* Mobile User Section */}
            <div className="pt-3 border-t border-(--border-subtle)">
              <div className="p-3 rounded-none bg-(--background)/50 mb-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-none bg-linear-to-br from-(--accent-secondary) to-(--accent-primary) flex items-center justify-center">
                    <User className="w-5 h-5 text-white" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[10px] font-black uppercase tracking-widest text-(--text-primary) truncate">
                      {user?.user_metadata?.name || user?.email?.split('@')[0] || "User"}
                    </p>
                    <p className="text-[9px] font-black uppercase tracking-widest text-(--text-muted) truncate">
                      {user?.email}
                    </p>
                  </div>
                </div>
              </div>

              <button
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-none bg-red-500/10 text-[10px] font-black uppercase tracking-widest text-(--grid-critical) hover:bg-red-500/20 transition-colors"
              >
                <LogOut className="w-4 h-4" />
                Sign Out
              </button>
            </div>
          </div>
        </>
      )}
    </>
  )
}
