"use client";

import { useState } from "react";
import { Minus, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { SizePhotoButton } from "./photo-field";
import { useT } from "@/i18n/client";

export type SizeRow = { size: string; qty: string; photo?: string | null };

const SIZES = ["XS", "S", "M", "L", "XL"];
const ORDER = SIZES;
const rank = (s: string) => { const i = ORDER.indexOf(s); return i === -1 ? ORDER.length : i; };

/**
 * Tap each size to add it (nothing is pre-selected), then set a quantity for
 * each. Selected sizes stay in order XS, S, M, L, XL, then any custom sizes.
 */
export function SizeQuantityPicker({
  rows, onChange, businessId, storeId, defaultPhoto,
}: {
  rows: SizeRow[]; onChange: (rows: SizeRow[]) => void; businessId?: string; storeId?: string;
  /** The product photo: what each size shows until it gets its own. */
  defaultPhoto?: string | null;
}) {
  const [custom, setCustom] = useState("");
  const t = useT();
  const selected = new Set(rows.map((r) => r.size.toLowerCase()));

  const sorted = (next: SizeRow[]) => [...next].sort((a, b) => rank(a.size) - rank(b.size));
  const toggle = (size: string) =>
    onChange(selected.has(size.toLowerCase())
      ? rows.filter((r) => r.size.toLowerCase() !== size.toLowerCase())
      : sorted([...rows, { size, qty: "1" }]));
  const addCustom = () => {
    const size = custom.trim().slice(0, 40);
    if (size && !selected.has(size.toLowerCase())) onChange(sorted([...rows, { size, qty: "1" }]));
    setCustom("");
  };
  const setQty = (size: string, qty: string) =>
    onChange(rows.map((r) => (r.size === size ? { ...r, qty: qty.replace(/\D/g, "").slice(0, 6) } : r)));
  const bump = (size: string, d: number) => {
    const r = rows.find((x) => x.size === size);
    setQty(size, String(Math.max(0, (parseInt(r?.qty || "0", 10) || 0) + d)));
  };
  const total = rows.reduce((n, r) => n + (parseInt(r.qty || "0", 10) || 0), 0);

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        {SIZES.map((sz) => (
          <button
            key={sz}
            type="button"
            aria-pressed={selected.has(sz.toLowerCase())}
            onClick={() => toggle(sz)}
            className={cn(
              "min-h-12 min-w-12 rounded-md border px-3 text-sm font-semibold transition-colors",
              selected.has(sz.toLowerCase()) ? "border-brand-olive/50 bg-brand-yellow text-brand-deep" : "bg-card hover:bg-muted",
            )}
          >
            {sz}
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <Input
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCustom(); } }}
          placeholder={t("picker.otherSize")}
          maxLength={40}
          aria-label={t("picker.customSize")}
          className="min-w-0 flex-1"
        />
        <Button type="button" variant="outline" onClick={addCustom}>{t("common.add")}</Button>
      </div>

      {rows.length > 0 && (
        <div className="rounded-lg border bg-card">
          <div className="flex items-center justify-between border-b px-3 py-2 text-xs text-muted-foreground">
            <span>{t("picker.header")}</span>
            <span className="tabular-nums">{t("picker.summary", { count: rows.length, total })}</span>
          </div>
          <ul className="divide-y">
            {rows.map((r) => (
              <li key={r.size} className="flex items-center gap-2 px-3 py-2">
                <SizePhotoButton
                  value={r.photo}
                  fallback={defaultPhoto}
                  label={t("picker.sizeLabel", { size: r.size })}
                  businessId={businessId}
                  storeId={storeId}
                  onChange={(photo) => onChange(rows.map((x) => (x.size === r.size ? { ...x, photo } : x)))}
                />
                <span className="min-w-0 flex-1 truncate font-medium">{r.size}</span>
                <Button type="button" variant="outline" size="icon-lg" aria-label={t("picker.fewer", { size: r.size })}
                  disabled={(parseInt(r.qty || "0", 10) || 0) <= 0} onClick={() => bump(r.size, -1)}>
                  <Minus className="size-5" strokeWidth={1.5} />
                </Button>
                <input
                  inputMode="numeric" pattern="[0-9]*"
                  aria-label={t("picker.quantityFor", { size: r.size })}
                  value={r.qty}
                  placeholder="0"
                  onChange={(e) => setQty(r.size, e.target.value)}
                  className="h-12 w-16 rounded-md border bg-card text-center text-lg font-semibold tabular-nums"
                />
                <Button type="button" variant="outline" size="icon-lg" aria-label={t("picker.more", { size: r.size })} onClick={() => bump(r.size, 1)}>
                  <Plus className="size-5" strokeWidth={1.5} />
                </Button>
                <Button type="button" variant="ghost" size="icon" aria-label={t("picker.remove", { size: r.size })} onClick={() => toggle(r.size)}>
                  <X className="size-5" strokeWidth={1.5} />
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
