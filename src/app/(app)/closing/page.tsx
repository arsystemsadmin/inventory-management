import { cookies } from "next/headers";
import { assertLoaded, loadFailed, missingSchema } from "@/lib/load-error";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { ACTIVE_STORE_COOKIE } from "@/lib/active-store-cookie";
import { ClosingView } from "@/components/closing/closing-view";
import { LiveRefresh } from "@/components/live-refresh";
import { todayIn, type StoreClosing } from "@/lib/closing";
import { getT } from "@/i18n/server";
import { DemoUnavailable } from "@/components/demo-unavailable";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("nav.closing")} · Binventory` };
}

/** End of day: count the cash, check the totals, close the day. */
export default async function ClosingPage() {
  if (isDemoMode) return <DemoUnavailable k="closing.notInDemo" />;
  const profile = await requireProfile();
  const supabase = await createClient();
  const [bizRes, storesRes, closingsRes, peopleRes] = await Promise.all([
    supabase.from("businesses").select("name, timezone").single(),
    supabase.from("stores").select("id, name, status").neq("status", "closed").order("name"),
    supabase.from("store_closings").select("*").order("day", { ascending: false }).limit(60),
    supabase.from("profiles").select("id, full_name"),
  ]);
  assertLoaded("closing", bizRes, storesRes, peopleRes);
  if (closingsRes.error && !missingSchema(closingsRes.error)) loadFailed("closing", closingsRes.error);
  const biz = bizRes.data; const stores = storesRes.data; const people = peopleRes.data;
  const cookieStore = (await cookies()).get(ACTIVE_STORE_COOKIE)?.value;
  const list = stores ?? [];
  const store = list.find((s) => s.id === cookieStore)?.id ?? list[0]?.id ?? "";
  return (
    <>
      <ClosingView
        stores={list.map((s) => ({ id: s.id, name: s.name }))}
        initialStore={store}
        today={todayIn(biz?.timezone ?? "Asia/Jerusalem")}
        isOwner={profile.role === "owner"}
        businessName={biz?.name ?? ""}
        closings={((missingSchema(closingsRes.error) ? [] : closingsRes.data) ?? []) as StoreClosing[]}
        notMigrated={missingSchema(closingsRes.error)}
        peopleNames={Object.fromEntries((people ?? []).map((p) => [p.id, p.full_name]))}
      />
      <LiveRefresh tables={["store_closings", "sales"]} />
    </>
  );
}
