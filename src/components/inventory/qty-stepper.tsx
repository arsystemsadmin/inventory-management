"use client";

import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";

/** Quantity number input with − / + buttons. Empty stays empty (not zero). */
export function QtyStepper({
  id, value, onChange, onKeyDown, ariaLabel, className, inputClassName,
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  ariaLabel: string;
  className?: string;
  inputClassName?: string;
}) {
  const n = Number(value || 0);
  const btn = "press grid h-11 w-8 shrink-0 place-items-center text-primary disabled:text-brand-meta/40";
  return (
    <div className={cn("flex items-center overflow-hidden rounded-md border border-input bg-card", className)}>
      <button type="button" aria-label={`${ariaLabel} −`} disabled={n <= 0}
        onClick={() => onChange(String(Math.max(0, n - 1)))} className={btn}>
        <Minus className="size-4" strokeWidth={2.25} aria-hidden />
      </button>
      <input
        id={id} type="number" inputMode="numeric" pattern="[0-9]*" min={0}
        value={value} aria-label={ariaLabel}
        onFocus={(e) => e.target.select()}
        onKeyDown={onKeyDown}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 5))}
        className={cn(
          "h-11 w-10 min-w-0 bg-transparent text-center text-base font-semibold tabular-nums outline-none",
          "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
          inputClassName,
        )}
      />
      <button type="button" aria-label={`${ariaLabel} +`}
        onClick={() => onChange(String(n + 1))} className={btn}>
        <Plus className="size-4" strokeWidth={2.25} aria-hidden />
      </button>
    </div>
  );
}
