"use client";

import { useEffect, useState } from "react";
import { useActions } from "@/lib/actions-context";
import type { PaymentTerminal } from "./types";

// Shared across sheets for this page view; refreshed whenever a sheet asks again.
let cache: PaymentTerminal[] | null = null;

/** Card terminals the user can charge on, optionally only those of one store. */
export function useTerminals(storeId?: string | null) {
  const actions = useActions();
  const [all, setAll] = useState<PaymentTerminal[]>(cache ?? []);
  useEffect(() => {
    let live = true;
    void actions.listTerminals().then((r) => { if (live && r.ok) { cache = r.data ?? []; setAll(cache); } });
    return () => { live = false; };
  }, [actions]);
  return storeId === undefined ? all : all.filter((t) => t.store_id === storeId);
}
