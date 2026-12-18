import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Native <select>: best UX on phones (OS picker), in a flat shell that
 * matches the 48px fields (6px radius, green focus ring, chevron at the
 * inline end). The wrapper carries the caller's layout classes so widths
 * like w-auto / sm:w-48 keep working.
 */
function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <span className={cn("relative inline-grid w-full", className)}>
      <select
        data-slot="native-select"
        className={cn(
          "h-12 w-full appearance-none rounded-md border border-input bg-card ps-3 pe-10 transition-colors outline-none disabled:cursor-not-allowed disabled:opacity-50",
          "focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40",
          "aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20",
          className,
        )}
        {...props}
      />
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute end-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground"
        strokeWidth={1.5}
      />
    </span>
  );
}

export { NativeSelect };
