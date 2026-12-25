"use client";
import * as React from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Flat checkbox (native input, accessible). Kept native instead of Astryx
 * CheckboxInput: call sites wrap it in their own <label> rows with rich
 * content (store names, two-line notes) and use uncontrolled
 * defaultChecked/name form submission, which CheckboxInput's built-in
 * string label and controlled value would break. The box matches the
 * Kitchen table tokens (4px radius, green fill); call-site label rows
 * provide the 44px tap target.
 */
function Checkbox({
  className, checked, onCheckedChange, ...props
}: Omit<React.ComponentProps<"input">, "type" | "onChange"> & { onCheckedChange?: (checked: boolean) => void }) {
  return (
    <span className={cn("relative inline-flex size-5 shrink-0 has-[:disabled]:opacity-50", className)}>
      <input
        type="checkbox"
        checked={checked}
        onChange={onCheckedChange ? (e) => onCheckedChange(e.target.checked) : undefined}
        className="peer size-5 appearance-none rounded-sm border border-input bg-card transition-colors checked:border-primary checked:bg-primary focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none disabled:cursor-not-allowed"
        {...props}
      />
      <Check className="pointer-events-none absolute inset-0 m-auto size-3.5 text-primary-foreground opacity-0 peer-checked:opacity-100" strokeWidth={2} />
    </span>
  );
}

export { Checkbox };
