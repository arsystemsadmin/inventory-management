"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useRefresh } from "@/lib/nav-progress";
import { cartLines, clearCart } from "@/lib/cart";
import { tClient } from "@/i18n/client";
import { isDemoMode } from "@/lib/mode";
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
  const router = useRouter();
  const [cookie, setCookie] = useState<string | undefined>(() => initialCookie ?? readActiveStoreCookie());
  const activeStoreId = resolveActiveStore(cookie, defaultStoreId, stores.map((s) => s.id));

  const setActiveStore = useCallback((id: string) => {
    const value = id || "all";
    document.cookie = `${ACTIVE_STORE_COOKIE}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`;
    setCookie(value);

    // BIN-22: a cart belongs to one store. Switching away from that store
    // clears it with a plain message naming the store, instead of silently
    // checking out the old store's items under the new store's header.
    const lines = cartLines();
    if (lines.length && lines.some((l) => l.item.store_id !== id)) {
      const cartStore = stores.find((s) => s.id === lines[0].item.store_id);
      clearCart();
      toast.info(tClient("cart.clearedStoreSwitch", { store: cartStore?.name ?? "" }));
    }

    // Client-only switch (BIN-03): screens derive their store from data
    // already loaded, so no refresh. Two exceptions fetch only the page:
    if (isDemoMode) return; // demo data is local and reactive: nothing to fetch
    const path = window.location.pathname;
    if (path === "/sales" || path === "/sales/restock" || path === "/reports") {
      // These pages filter rows by store on the server. A ?store= replace
      // refetches just this page segment, not the whole layout.
      const url = new URL(window.location.href);
      url.searchParams.set("store", id);
      router.replace(`${url.pathname}${url.search}`, { scroll: false });
    } else if (selectionType(stores, activeStoreId) !== selectionType(stores, resolveActiveStore(value, defaultStoreId, stores.map((s) => s.id)))) {
      // The new store sells a different kind of thing, so module screens
      // (rack vs standard inventory, reports) genuinely change server-side.
      refresh();
    }
  }, [refresh, router, stores, activeStoreId, defaultStoreId]);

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
