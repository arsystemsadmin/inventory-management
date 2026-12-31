"use client";

import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";

export type StorePick = { on: boolean; qty: string };
export type StorePicks = Record<string, StorePick>;
export type PickStore = { id: string; name: string };

/** Default picks: only the active store, locked on. */
export function defaultStorePicks(stores: PickStore[], activeStoreId: string): StorePicks {
  return Object.fromEntries(stores.map((s) => [s.id, { on: s.id === activeStoreId, qty: "" }]));
}

/** Picked store ids, active store always first and always included. */
export function pickedStoreIds(stores: PickStore[], picks: StorePicks, activeStoreId: string): string[] {
  const ids = stores.filter((s) => s.id !== activeStoreId && picks[s.id]?.on).map((s) => s.id);
  return [activeStoreId, ...ids].filter(Boolean);
}

/** "+2 stores" summary for a collapsed More row; "" when only the active store. */
export function extraStoresLabel(
  plusLabel: (count: number) => string,
  stores: PickStore[], picks: StorePicks, activeStoreId: string,
): string {
  const extra = stores.filter((s) => s.id !== activeStoreId && picks[s.id]?.on);
  if (!extra.length) return "";
  return extra.length <= 2
    ? extra.map((s) => s.name).join(" · ")
    : plusLabel(extra.length);
}

/**
 * Which stores an item is added to (REQ-2). The active store is checked
 * and disabled — it cannot be unselected. Other stores are optional.
 * Quantity per store is optional: empty inherits the card quantities
 * (or, for pieces, a catalog listing at 0). Compact, RTL-safe rows.
 */
export function StorePicker({
  stores, activeStoreId, picks, onChange, qtyMode = "override", employeeNote = false, activeQty = true,
}: {
  stores: PickStore[];
  activeStoreId: string;
  picks: StorePicks;
  onChange: (picks: StorePicks) => void;
  /** override: optional qty per store. zero: picked stores list at 0 (pieces). */
  qtyMode?: "override" | "zero";
  /** Employee: only member stores are listed; say so plainly. */
  employeeNote?: boolean;
  /** Show a qty override on the active store too (Add inventory). Quick setup: card qty is the active qty. */
  activeQty?: boolean;
}) {
  const t = useT();
  if (stores.length < 2) return null;
  const set = (id: string, patch: Partial<StorePick>) =>
    onChange({ ...picks, [id]: { ...(picks[id] ?? { on: id === activeStoreId, qty: "" }), ...patch } });
  return (
    <div className="grid" data-testid="store-picker">
      <p className="pb-1 text-xs font-bold uppercase tracking-wide text-brand-meta">
        {t("stores.addToStores")}
      </p>
      <ul className="divide-y divide-[#f0ede1]">
        {stores.map((st) => {
          const active = st.id === activeStoreId;
          const pick = active ? { on: true, qty: picks[st.id]?.qty ?? "" } : picks[st.id] ?? { on: false, qty: "" };
          return (
            <li key={st.id} className="flex min-h-11 items-center gap-2.5 py-1">
              <input
                type="checkbox"
                checked={pick.on}
                disabled={active}
                aria-label={active ? `${st.name} (${t("stores.alwaysIncluded")})` : st.name}
                className="size-6 shrink-0 accent-brand-green-deep disabled:opacity-70"
                onChange={(e) => set(st.id, { on: e.target.checked })}
              />
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                <bdi className="min-w-0 truncate text-[0.9375rem] font-medium">{st.name}</bdi>
                {active && (
                  <span className="shrink-0 rounded-full bg-brand-mint px-2 py-0.5 text-[0.6875rem] font-bold text-brand-green-deep">
                    {t("stores.currentStore")}
                  </span>
                )}
              </span>
              {pick.on && qtyMode === "override" && (activeQty || !active) ? (
                <span className="flex shrink-0 items-center gap-1" dir="ltr">
                  <input
                    inputMode="numeric" pattern="[0-9]*" value={pick.qty}
                    placeholder={t("stores.qtySameAsCard")}
                    aria-label={`${st.name} ${t("stores.addToStoresQty")}`}
                    className="h-11 w-20 rounded-[0.625rem] bg-[#f6f5f0] px-2 text-center font-bold tabular-nums outline-none placeholder:text-xs placeholder:font-medium placeholder:text-brand-meta focus-visible:ring-2 focus-visible:ring-ring/40"
                    onChange={(e) => set(st.id, { qty: e.target.value.replace(/[^0-9]/g, "").slice(0, 6) })}
                  />
                </span>
              ) : pick.on && qtyMode === "zero" && !active ? (
                <span className="shrink-0 text-xs text-brand-meta">{t("stores.qtyZeroListing")}</span>
              ) : !pick.on ? (
                <span className="shrink-0 text-[0.8125rem] text-brand-meta">{t("stores.notAdded")}</span>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className={cn("pt-1 text-xs text-brand-meta")}>
        {qtyMode === "zero" ? t("pieces.otherStoresNote") : t("stores.addToStoresNote")}
        {employeeNote ? ` ${t("stores.onlyYourStores")}` : ""}
      </p>
    </div>
  );
}
