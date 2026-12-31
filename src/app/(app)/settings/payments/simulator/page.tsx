import { notFound } from "next/navigation";
import { assertLoaded } from "@/lib/load-error";
import { requireOwner } from "@/lib/auth";
import { isDemoMode } from "@/lib/mode";
import { createClient } from "@/lib/supabase/server";
import { simulatorEnabled } from "@/lib/payments/flags";
import { TerminalSimulator } from "@/components/payments/terminal-simulator";

export const metadata = { title: "Terminal simulator · Binventory", robots: { index: false, follow: false } };

/** A fake card terminal for the test site (PAYMENTS_SIMULATOR=1 only). */
export default async function SimulatorPage({ searchParams }: { searchParams: Promise<{ terminal?: string }> }) {
  if (isDemoMode || !(await simulatorEnabled())) notFound();
  await requireOwner();
  const supabase = await createClient();
  const terminalsRes = await supabase.from("payment_terminals")
    .select("id, name, external_id, connection:payment_connections!inner(provider)").eq("connection.provider", "simulator").order("name");
  assertLoaded("simulator", terminalsRes);
  const terminals = (terminalsRes.data ?? []).map((x) => ({ id: x.id as string, name: x.name as string, externalId: x.external_id as string }));
  const sp = await searchParams;
  return <TerminalSimulator terminals={terminals} initial={terminals.some((x) => x.id === sp.terminal) ? sp.terminal! : terminals[0]?.id ?? ""} />;
}
