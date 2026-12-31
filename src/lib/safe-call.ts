"use client";

import { unstable_rethrow } from "next/navigation";
import { reportClientError } from "@/app/actions/report";
import { tClient } from "@/i18n/client";
import { markOwnMutation } from "@/lib/refresh-discipline";
import { invalidateCatalog } from "@/lib/catalog-cache";

// Mutations that change catalog rows or stock: the client catalog cache
// merges returned rows immediately and background-refreshes next visit.
const CATALOG_MUTATIONS = new Set([
  "createItem", "createItems", "createItemsBatch", "createPiece",
  "saveItemEdit", "saveProductEdit", "addStock", "removeStock",
  "removeItem", "restoreItem", "sellItem", "sellCart",
  "copyInventory", "addFromCatalog", "clockIn", "clockOut",
  "decideApproval", "voidSale", "exchangeSale", "refundSale",
]);

/** Message for a request that failed before a proper answer came back. */
export function connectionErrorMessage(): string {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return tClient(offline ? "errors.offline" : "errors.server");
}

/** Records a browser-side failure in the developer error log (best effort, never throws). */
export function reportQuietly(action: string, err: unknown) {
  try {
    void reportClientError({
      action,
      message: err instanceof Error ? err.message : String(err),
      path: typeof window !== "undefined" ? window.location.pathname : undefined,
      details: { kind: "client-call", online: typeof navigator !== "undefined" ? navigator.onLine : null },
    }).catch(() => undefined);
  } catch { /* logging must never break the app */ }
}

type AnyAction = (...args: never[]) => Promise<unknown>;

// Read-only actions: their success must not suppress a realtime refresh.
const READ_ONLY = new Set([
  "listStores", "listStoreItems", "listCatalog", "getSaleChangeData",
  "getPaymentOptions", "listTerminals", "getReceiptSettings", "receiptsEnabled",
  "getDaySummary", "getTagOptions", "testMorning", "login", "reportClientError",
]);

/**
 * Client budget for one action call. Past this the user gets a truthful
 * "may have saved, check first" message instead of a spinner forever
 * (F-14); the call itself may still land, and retrying the idempotent
 * journeys (sell, add stock, add pieces, Quick setup) reuses the same
 * client request/row id, so the retry cannot duplicate the write.
 */
const ACTION_TIMEOUT_MS = 25_000;
const TIMED_OUT = Symbol("timed-out");

/**
 * Wraps a server/demo action so it can never throw into the UI: network
 * failures, timeouts, crashed or garbled server responses all become a
 * normal `{ ok: false, error }` result with a message in the user's
 * language. Failure copy never claims "nothing was changed" when the
 * write may have committed before the answer was lost.
 */
export function safeAction<F extends AnyAction>(name: string, fn: F): F {
  return (async (...args: Parameters<F>) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        fn(...args),
        new Promise<typeof TIMED_OUT>((resolve) => {
          timer = setTimeout(() => resolve(TIMED_OUT), ACTION_TIMEOUT_MS);
        }),
      ]);
      if (result === TIMED_OUT) {
        reportQuietly(`${name}:timeout`, new Error(`No answer within ${ACTION_TIMEOUT_MS}ms`));
        return {
          ok: false,
          error: tClient(READ_ONLY.has(name) ? "errors.timeout" : "errors.mayHaveSaved"),
        };
      }
      if (result == null || typeof result !== "object") {
        reportQuietly(`${name}:bad-response`, new Error(`Unexpected response: ${String(result)}`));
        return {
          ok: false,
          error: tClient(READ_ONLY.has(name) ? "errors.server" : "errors.mayHaveSaved"),
        };
      }
      const r = result as { ok?: unknown; error?: unknown; message?: unknown };
      // Never an empty toast: fill a missing error/message plainly.
      if (r.ok === false && (typeof r.error !== "string" || !r.error.trim())) {
        r.error = tClient("errors.generic");
      }
      if (r.ok === true && "message" in r && (typeof r.message !== "string" || !r.message.trim())) {
        r.message = tClient("common.saved");
      }
      // Own write landed and its response already updates the screen:
      // the realtime echo of it must not re-render the route again.
      if (!READ_ONLY.has(name) && r.ok !== false) {
        markOwnMutation();
        if (CATALOG_MUTATIONS.has(name)) invalidateCatalog();
      }
      return result;
    } catch (e) {
      unstable_rethrow(e); // let Next.js redirects (e.g. after sign-in) through
      reportQuietly(name, e);
      return { ok: false, error: connectionErrorMessage() };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }) as F;
}

export function safeActions<T extends Record<string, AnyAction>>(actions: T): T {
  return Object.fromEntries(Object.entries(actions).map(([k, fn]) => [k, safeAction(k, fn)])) as T;
}
