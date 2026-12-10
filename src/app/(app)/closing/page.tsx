import { cookies } from "next/headers";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { ACTIVE_STORE_COOKIE } from "@/lib/active-store-cookie";
import { ClosingView } from "@/components/closing/closing-view";
import { LiveRefresh } from "@/components/live-refresh";
import { todayIn, type StoreClosing } from "@/lib/closing";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("nav.closing")} · Binventory` };
}

/** End of day: count the cash, check the totals, close the day. */
export default async function ClosingPage() {
  const t = await getT();
  if (isDemoMode) return <p className="py-10 text-center text-muted-foreground">{t("closing.notInDemo")}</p>;
  const profile = await requireProfile();
  const supabase = await createClient();
  const [{ data: biz }, { data: stores }, closingsRes, { data: people }] = await Promise.all([
    supabase.from("businesses").select("name, timezone").single(),
    supabase.from("stores").select("id, name, status").neq("status", "closed").order("name"),
    supabase.from("store_closings").select("*").order("day", { ascending: false }).limit(60),
    supabase.from("profiles").select("id, full_name"),
  ]);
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
        closings={(closingsRes.error ? [] : closingsRes.data ?? []) as StoreClosing[]}
        notMigrated={!!closingsRes.error}
        peopleNames={Object.fromEntries((people ?? []).map((p) => [p.id, p.full_name]))}
      />
      <LiveRefresh tables={["store_closings", "sales"]} />
    </>
  );
}
