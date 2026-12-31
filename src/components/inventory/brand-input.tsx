"use client";

import { normalizeIdentity } from "@/lib/normalize";

import { useId } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Brand field with the store's brands offered as you type, so "Levi's" is
 * typed once and picked after that. Up to 8 quick picks are shown as chips.
 */
export function BrandInput({ id, value, onChange, brands, placeholder, className, chips = true }: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  brands: string[];
  placeholder?: string;
  className?: string;
  chips?: boolean;
}) {
  const listId = useId();
  const quick = brands.slice(0, 8);
  return (
    <div className={cn("grid gap-1.5", className)}>
      <Input id={id} value={value} maxLength={60} dir="auto" list={listId} autoComplete="off"
        onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      <datalist id={listId}>{brands.map((b) => <option key={b} value={b} />)}</datalist>
      {chips && quick.length > 0 && (
        <div className="flex flex-wrap gap-1.5" data-testid="brand-chips">
          {quick.map((b) => {
            const on = normalizeIdentity(value) === normalizeIdentity(b);
            return (
              <button key={b} type="button" aria-pressed={on} onClick={() => onChange(on ? "" : b)}
                className={cn("min-h-11 rounded-md border px-3 text-sm font-medium",
                  on ? "border-brand-olive/50 bg-brand-yellow text-brand-deep" : "bg-card hover:bg-muted")}>
                <bdi>{b}</bdi>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
