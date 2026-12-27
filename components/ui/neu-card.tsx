"use client"

import * as React from "react"
import { forwardRef } from "react"
import { cn } from "@/lib/utils"

export type NeuCardVariant = "raised" | "flat" | "inset" | "pressed" | "terminal"

interface NeuCardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: NeuCardVariant
  hover?: boolean
  padding?: "none" | "sm" | "md" | "lg"
}

const paddingClasses = {
  none: "",
  sm: "p-3",
  md: "p-6",
  lg: "p-8",
}

export const NeuCard = forwardRef<HTMLDivElement, NeuCardProps>(
  ({ className, variant = "raised", hover = true, padding = "md", children, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          "glass-panel border border-(--border-default) rounded-none",
          paddingClasses[padding],
          hover && "hover:border-(--accent-primary) transition-colors duration-200",
          variant === "inset" && "bg-(--surface-elevated)",
          variant === "terminal" && "bg-(--background) border-dashed border-(--border-default)",
          className
        )}
        {...props}
      >
        {children}
      </div>
    )
  }
)

NeuCard.displayName = "NeuCard"

export const NeuCardHeader = forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex flex-col space-y-2 pb-4 border-b border-(--border-default) mb-6", className)}
    {...props}
  />
))
NeuCardHeader.displayName = "NeuCardHeader"

export const NeuCardTitle = forwardRef<
  HTMLHeadingElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => (
  <h3
    ref={ref}
    className={cn(
      "text-[10px] font-black uppercase tracking-widest text-(--text-primary) flex items-center gap-2",
      className
    )}
    {...props}
  />
))
NeuCardTitle.displayName = "NeuCardTitle"

export const NeuCardDescription = forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    className={cn("text-[9px] font-black text-(--text-muted) uppercase tracking-widest", className)}
    {...props}
  />
))
NeuCardDescription.displayName = "NeuCardDescription"

export const NeuCardContent = forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div ref={ref} className={cn("", className)} {...props} />
))
NeuCardContent.displayName = "NeuCardContent"

export const NeuCardFooter = forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("flex items-center pt-4 border-t border-(--border-default) mt-6", className)}
    {...props}
  />
))
NeuCardFooter.displayName = "NeuCardFooter"
