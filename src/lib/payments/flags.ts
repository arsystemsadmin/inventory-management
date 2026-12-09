import "server-only";
import { readServerEnv } from "@/lib/supabase/admin";

/** The terminal Simulator is only on where PAYMENTS_SIMULATOR=1 (the test site), never in production. */
export async function simulatorEnabled() {
  return (await readServerEnv("PAYMENTS_SIMULATOR")) === "1";
}
