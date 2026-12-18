"use client";
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Badge as AstryxBadge } from "@astryxdesign/core/Badge";
import { cn } from "@/lib/utils";

/**
 * Badge primitive, backed by Astryx Badge (Kitchen table tokens).
 * Existing variants map: default -> success (brand green), secondary ->
 * neutral, destructive -> error, outline -> neutral. Custom color classes
 * keep a flat native span.
 */
const badgeVariants = cva(
  "inline-flex items-center justify-center rounded-sm border px-2 py-0.5 text-xs font-medium w-fit whitespace-nowrap shrink-0 gap-1 [&>svg]:size-3.5",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        destructive: "border-transparent bg-destructive text-white",
        outline: "text-foreground",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

const ASTRYX_VARIANT = {
  default: "success",
  secondary: "neutral",
  destructive: "error",
  outline: "neutral",
} as const;

function Badge({ className, variant, children, ...props }: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  const v = variant ?? "default";
  if (className != null && /bg-|text-\[|border-/.test(className)) {
    return (
      <span data-slot="badge" className={cn(badgeVariants({ variant: v }), className)} {...props}>
        {children}
      </span>
    );
  }
  return (
    <span data-slot="badge" className={className} {...props}>
      <AstryxBadge variant={ASTRYX_VARIANT[v]} label={children} />
    </span>
  );
}

export { Badge, badgeVariants };
