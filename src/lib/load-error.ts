import { missingColumn } from "@/lib/catalog";

/**
 * A failed page load must surface as the friendly HE/EN error page with
 * retry — never as an empty list that looks like data loss (F-13).
 * Throwing lands in src/app/error.tsx; the message is log-only detail.
 */
export function loadFailed(what: string, error?: { code?: string; message?: string } | null): never {
  console.error(`load failed: ${what}`, error?.code ?? error?.message ?? "");
  throw new Error(`LOAD_FAILED:${what}`);
}

/** Pre-migration schema gaps (missing table/column/function) keep their
 *  designed "needs update" states; every other load error throws. */
export const missingSchema = (error: { code?: string } | null | undefined) =>
  error?.code === "42P01" || error?.code === "PGRST205" || error?.code === "PGRST202"
  || error?.code === "42883" || missingColumn(error);

/** Throw to the error boundary if any of these page-load results failed. */
export function assertLoaded(
  what: string,
  ...results: ({ error?: { code?: string; message?: string } | null } | null | undefined)[]
) {
  for (const r of results) if (r?.error) loadFailed(what, r.error);
}
