import "server-only";
import { assertLoaded } from "@/lib/load-error";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { ACTIVE_STORE_COOKIE } from "@/lib/active-store-cookie";
import { asStoreType, resolveActiveStore, selectionType } from "@/lib/store-type-resolve";
import { storeModule } from "@/lib/store-modules";
import type { Profile } from "@/lib/types";

/**
 * The store this person is working in and its kind, worked out the same way
 * as in the browser, so a page can load what that kind of store's screen
 * needs. storeId "" = all stores.
 */
export async function activeStoreContext(profile: Pick<Profile, "default_store_id">) {
  const supabase = await createClient();
  const [storesRes, bizRes, jar] = await Promise.all([
    // "*": store_type only exists after migration 28.
    supabase.from("stores").select("*").order("name"),
    supabase.from("businesses").select("*").single(),
    cookies(),
  ]);
  assertLoaded("store-type", storesRes, bizRes);
  const stores = storesRes.data; const biz = bizRes.data;
  const fallback = asStoreType((biz as { store_type?: string } | null)?.store_type);
  const typed = (stores ?? []).map((s) => ({
    id: s.id as string, status: s.status as string, type: asStoreType((s as { store_type?: string }).store_type, fallback),
  }));
  const storeId = resolveActiveStore(jar.get(ACTIVE_STORE_COOKIE)?.value, profile.default_store_id, typed.map((s) => s.id));
  const type = selectionType(typed, storeId);
  return { storeId, type, module: storeModule(type), stores: typed };
}
