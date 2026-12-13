"use client";

import { useCallback } from "react";
import { useT } from "@/i18n/client";
import { useStoreType } from "@/lib/active-store";
import type { StoreType } from "@/lib/tags";

/** Words that change with what the store sells: jewelry sits on a stand or in a box, not on a rack. */
export function stockContext(type: StoreType | null | undefined) {
  return type === "jewelry" ? "jewelry" : undefined;
}

/**
 * Like useT, but strings with a jewelry version ("racks.title_jewelry":
 * "Stand photos") use it in jewelry stores. Other keys are unchanged.
 * Pass the store type when it isn't the active store's (e.g. the store picked
 * on an add screen).
 */
export function useStockT(type?: StoreType | null) {
  const t = useT();
  const active = useStoreType();
  const context = stockContext(type ?? active);
  return useCallback(
    (key: string, options?: Record<string, unknown>): string =>
      t(key as never, { ...options, ...(context ? { context } : {}) } as never) as unknown as string,
    [t, context],
  );
}
