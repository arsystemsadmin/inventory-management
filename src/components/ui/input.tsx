import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Flat 48px field. Kept native (not Astryx TextInput) because call sites
 * use input types TextInput doesn't cover (number, date, file-adjacent
 * patterns) and pair it with external labels; geometry and focus match
 * the Astryx tokens (6px radius, green ring).
 */
function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "flex h-12 w-full min-w-0 rounded-md border border-input bg-card px-3 py-1 transition-colors outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50",
        "focus-visible:border-ring focus-visible:ring-ring/40 focus-visible:ring-2",
        "aria-invalid:border-destructive aria-invalid:ring-destructive/20 aria-invalid:ring-2",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
