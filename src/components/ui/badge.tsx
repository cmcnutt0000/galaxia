import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/*
 * Two families. The semantic variants (success/info/warning/danger/…) stay
 * borderless - they are quiet status chips and a hard outline on every one
 * would clutter dense rows. The pastel variants carry the site's Badge.astro
 * treatment: pastel fill with a near-black outline.
 *
 * Deliberately NOT uppercase, unlike Badge.astro, per the no-all-caps rule.
 */
const badgeVariants = cva(
  "inline-flex items-center rounded-full border-[1.5px] font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      size: {
        xs: "px-1.5 py-0 text-[10px]",
        sm: "px-2.5 py-0.5 text-xs",
      },
      variant: {
        default:
          "border-transparent bg-primary text-primary-foreground hover:bg-primary/80",
        secondary:
          "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        destructive:
          "border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/80",
        outline: "text-foreground",
        success:
          "border-transparent bg-success-light text-success",
        info:
          "border-transparent bg-hblue-50 text-hblue-600",
        warning:
          "border-transparent bg-amber-50 text-amber-600",
        danger:
          "border-transparent bg-danger-light text-danger",
        notification:
          "border-transparent bg-hblue-100 text-hblue-700",
        muted:
          "border-transparent bg-neutral-100 text-neutral-500",
        pink: "border-border-strong bg-pastel-pink text-pastel-pink-fg",
        purple: "border-border-strong bg-pastel-purple text-pastel-purple-fg",
        blue: "border-border-strong bg-pastel-blue text-pastel-blue-fg",
        cyan: "border-border-strong bg-pastel-cyan text-pastel-cyan-fg",
        teal: "border-border-strong bg-pastel-teal text-pastel-teal-fg",
        green: "border-border-strong bg-pastel-green text-pastel-green-fg",
        yellow: "border-border-strong bg-pastel-yellow text-pastel-yellow-fg",
        orange: "border-border-strong bg-pastel-orange text-pastel-orange-fg",
        red: "border-border-strong bg-pastel-red text-pastel-red-fg",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "sm",
    },
  }
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, size, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant, size }), className)} {...props} />
  )
}

export { Badge, badgeVariants }
