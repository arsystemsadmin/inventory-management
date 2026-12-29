"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { useRefresh } from "@/lib/nav-progress";
import type { StoreType } from "@/lib/tags";
import { resolveActiveStore, selectionType } from "@/lib/store-type-resolve";

import { ACTIVE_STORE_COOKIE } from "@/lib/active-store-cookie";

export type ActiveStoreOption = {
  id: string; name: string; status: string;
  /** Out of setup (inventory locked). */ live?: boolean;
  /** What the store sells; decides its screens (migration 28; falls back to the business default). */
  type?: StoreType;
};

export { asStoreType, resolveActiveStore, storeTypeOf, selectionType } from "@/lib/store-type-resolve";
type Ctx = {
  /** "" means all stores. */
  activeStoreId: string;
  stores: ActiveStoreOption[];
  defaultStoreId: string | null;
  setActiveStore: (id: string) => void;
};

const ActiveStoreContext = createContext<Ctx>({ activeStoreId: "", stores: [], defaultStoreId: null, setActiveStore: () => {} });
export const useActiveStore = () => useContext(ActiveStoreContext);

/**
 * The one store a screen works in. The top-nav dropdown is the only store
 * selector: screens derive their store from it and follow it silently.
 * "All stores" (""), a closed store, or a store this screen cannot use
 * falls back to `fallbackId` when usable, else the first candidate
 * (callers pass only editable/open stores, in display order).
 */
export function resolveWorkingStoreId(
  activeStoreId: string,
  candidates: readonly { id: string }[],
  fallbackId?: string,
): string {
  if (candidates.some((c) => c.id === activeStoreId)) return activeStoreId;
  if (fallbackId && candidates.some((c) => c.id === fallbackId)) return fallbackId;
  return candidates[0]?.id ?? "";
}

export function useWorkingStoreId(candidates: readonly { id: string }[], fallbackId?: string): string {
  const { activeStoreId } = useActiveStore();
  return resolveWorkingStoreId(activeStoreId, candidates, fallbackId);
}

export function readActiveStoreCookie(): string | undefined {
  if (typeof document === "undefined") return undefined;
  const m = document.cookie.match(new RegExp(`(?:^|; )${ACTIVE_STORE_COOKIE}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : undefined;
}

export function ActiveStoreProvider({
  stores, defaultStoreId, initialCookie, children,
}: {
  stores: ActiveStoreOption[];
  defaultStoreId: string | null;
  /** Server layouts pass the cookie; client-only (demo) layouts read it here. */
  initialCookie?: string;
  children: React.ReactNode;
}) {
  const [refresh] = useRefresh();
  const [cookie, setCookie] = useState<string | undefined>(() => initialCookie ?? readActiveStoreCookie());
  const activeStoreId = resolveActiveStore(cookie, defaultStoreId, stores.map((s) => s.id));

  const setActiveStore = useCallback((id: string) => {
    const value = id || "all";
    document.cookie = `${ACTIVE_STORE_COOKIE}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`;
    setCookie(value);
    // Server-rendered pages (e.g. sales) read the cookie too.
    refresh();
  }, [refresh]);

  const value = useMemo(() => ({ activeStoreId, stores, defaultStoreId, setActiveStore }), [activeStoreId, stores, defaultStoreId, setActiveStore]);
  return <ActiveStoreContext.Provider value={value}>{children}</ActiveStoreContext.Provider>;
}

/**
 * What the store you're working in sells: decides which screens, tabs and
 * add flow you get. With "All stores" selected, the open stores' shared type
 * (or the standard retail screens when they differ).
 */
export function useStoreType(): StoreType {
  const { activeStoreId, stores } = useActiveStore();
  return selectionType(stores, activeStoreId);
}
