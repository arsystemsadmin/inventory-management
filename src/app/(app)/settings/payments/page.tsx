import { headers } from "next/headers";
import { assertLoaded, loadFailed, missingSchema } from "@/lib/load-error";
import { requireOwner } from "@/lib/auth";
import { isDemoMode } from "@/lib/mode";
import { createClient } from "@/lib/supabase/server";
import { simulatorEnabled } from "@/lib/payments/flags";
import { PaymentsSetupView, type Connection } from "@/components/payments/payments-setup-view";
import type { PaymentTerminal } from "@/lib/payments/types";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("payments.setupTitle")} · Binventory` };
}

/** Settings → Payment terminals (owners): providers, terminals, and the simulator on the test site. */
export default async function PaymentsSetupPage() {
  if (isDemoMode) return <PaymentsSetupView demo connections={[]} terminals={[]} stores={[]} simulator={false} webhookBase="" />;
  await requireOwner();
  const supabase = await createClient();
  const h = await headers();
  const [connectionsRes, terminalsRes, storesRes, simulator] = await Promise.all([
    supabase.from("payment_connections").select("id, provider, status, webhook_secret, created_at").neq("provider", "import").order("created_at"),
    supabase.from("payment_terminals").select("id, name, store_id, active, last_seen_at, connection_id, external_id").order("name"),
    supabase.from("stores").select("id, name, status").neq("status", "closed").order("name"),
    simulatorEnabled(),
  ]);
  assertLoaded("payments-setup", storesRes);
  for (const r of [connectionsRes, terminalsRes]) {
    if (r.error && !missingSchema(r.error)) loadFailed("payments-setup", r.error);
  }
  const notMigrated = missingSchema(connectionsRes.error);
  return (
    <PaymentsSetupView
      notMigrated={notMigrated}
      connections={((notMigrated ? [] : connectionsRes.data) ?? []) as Connection[]}
      terminals={((missingSchema(terminalsRes.error) ? [] : terminalsRes.data) ?? []) as PaymentTerminal[]}
      stores={storesRes.data ?? []}
      simulator={simulator}
      webhookBase={`https://${h.get("host") ?? ""}/api/payments`}
    />
  );
}
