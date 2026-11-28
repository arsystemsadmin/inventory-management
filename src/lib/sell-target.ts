"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { Item } from "@/lib/types";

/**
 * What the floating Sell button should sell. A product or color page sets it
 * while it's open, so the button sells that product (same as the page's own
 * Sell button); everywhere else it's empty and the button opens quick sale.
 */
export type SellTarget = { item: Item; variants: Item[] };

let target: SellTarget | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function useSellTarget() {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => target,
    () => null,
  );
}

/** Register this page's sell target while mounted (null = nothing sellable right now). */
export function useProvideSellTarget(next: SellTarget | null) {
  const key = next ? `${next.item.id}|${next.variants.map((v) => `${v.id}:${v.quantity}`).join(",")}` : "";
  useEffect(() => {
    target = next;
    emit();
    return () => { target = null; emit(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-register only when the sellable set changes
  }, [key]);
}
