"use client"

import * as React from "react"
import { forwardRef } from "react"
import { cn } from "@/lib/utils"
import { Loader2 } from "lucide-react"

export type NeuButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "terminal"
export type NeuButtonSize = "sm" | "md" | "lg" | "icon"

interface NeuButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: NeuButtonVariant
  size?: NeuButtonSize
  loading?: boolean
}

const sizeClasses: Record<NeuButtonSize, string> = {
  sm: "px-3 py-1.5 text-[9px] uppercase tracking-widest",
  md: "px-4 py-2 text-[10px] uppercase tracking-widest",
  lg: "px-8 py-4 text-[11px] uppercase tracking-[0.3em]",
  icon: "p-3",
}

const variantClasses: Record<NeuButtonVariant, string> = {
  primary: `
    bg-(--accent-primary) text-(--background)
    border border-(--accent-primary)
    shadow-[0_0_15px_var(--accent-primary)]/20
    hover:shadow-[0_0_25px_var(--accent-primary)]/40
  `,
  secondary: `
    bg-transparent text-(--text-primary)
    border border-(--border-default)
    hover:border-(--accent-primary) hover:text-(--accent-primary)
    hover:shadow-[inset_0_0_15px_var(--accent-primary)]/10
  `,
  ghost: `
    bg-transparent text-(--text-muted)
    border border-transparent
    hover:text-(--text-primary) hover:border-(--border-default)
  `,
  danger: `
    bg-transparent text-(--grid-critical)
    border border-(--grid-critical)
    hover:bg-(--grid-critical)/10 hover:shadow-[0_0_20px_var(--grid-critical)]/20
  `,
  terminal: `
    bg-(--background) text-(--accent-primary)
    border border-dashed border-(--accent-primary)/50
    hover:border-(--accent-primary) hover:bg-(--accent-primary)/10
  `
}

export const NeuButton = forwardRef<HTMLButtonElement, NeuButtonProps>(
  ({ 
    className, 
    variant = "primary", 
    size = "md", 
    loading = false, 
    disabled,
    children, 
    ...props 
  }, ref) => {
    const isDisabled = disabled || loading

    return (
      <button
        ref={ref}
        disabled={isDisabled}
        className={cn(
          "inline-flex items-center justify-center font-black transition-all duration-200",
          "focus:outline-none focus:border-(--accent-primary)",
          "disabled:opacity-30 disabled:cursor-not-allowed disabled:pointer-events-none",
          "rounded-none", // Strict industrial sharp corners
          sizeClasses[size],
          variantClasses[variant],
          className
        )}
        {...props}
      >
        {loading && (
          <Loader2 className="mr-3 h-3.5 w-3.5 animate-spin" />
        )}
        <span className="relative z-10 flex items-center gap-2">{children}</span>
      </button>
    )
  }
)

NeuButton.displayName = "NeuButton"

export const NeuIconButton = forwardRef<
  HTMLButtonElement,
  Omit<NeuButtonProps, "size"> & { size?: "sm" | "md" | "lg" }
>(({ size = "md", className, ...props }, ref) => {
  const iconSizes = {
    sm: "p-2",
    md: "p-3",
    lg: "p-4",
  }

  return (
    <NeuButton
      ref={ref}
      variant="secondary"
      className={cn(iconSizes[size], className)}
      {...props}
    />
  )
})

NeuIconButton.displayName = "NeuIconButton"
