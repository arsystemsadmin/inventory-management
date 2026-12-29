import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { LiveRefresh } from "@/components/live-refresh";
import { DemoClockPage } from "@/components/demo/demo-pages";
import { ClockView, type ShiftSale } from "@/components/views/clock-view";
import { PAY_REFRESH_MS, type ShiftWithPay } from "@/lib/time";
import { isYm, nextYm } from "@/lib/dates";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("nav.clock")} · Binventory` };
}

export default async function ClockPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const sp = await searchParams;
  const asked = isYm(sp.month) ? sp.month! : null;
  if (isDemoMode) return <DemoClockPage month={asked} />;
  const profile = await requireProfile();
  const supabase = await createClient();
  const [{ data: weekStart }, { data: tz }] = await Promise.all([
    supabase.rpc("business_period_start", { p_period: "week" }),
    supabase.rpc("business_timezone"),
  ]);
  const zone = (tz as string) ?? "UTC";
  const currentMonth = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date()).slice(0, 7);
  const month = asked && asked <= currentMonth ? asked : null;

  const mine = () => supabase.from("time_entries_with_pay").select("*").eq("profile_id", profile.id);
  const [{ data: shifts }, { data: open }, { data: pay }, { data: stores }, { data: biz }] = await Promise.all([
    month
      // Month boundaries in the business timezone; Postgres resolves the zone name.
      ? mine().gte("clock_in", `${month}-01 00:00:00 ${zone}`).lt("clock_in", `${nextYm(month)}-01 00:00:00 ${zone}`)
          .order("clock_in", { ascending: false })
      : mine().or(`clock_out.is.null,clock_in.gte.${weekStart}`).order("clock_in", { ascending: false }),
    mine().is("clock_out", null).maybeSingle(),
    supabase.from("employee_pay").select("hourly_rate_cents").eq("profile_id", profile.id).maybeSingle(),
    supabase.from("stores").select("id, name, status").order("name"),
    supabase.from("businesses").select("name").eq("id", profile.business_id).maybeSingle(),
  ]);
  const shiftRows = (shifts ?? []) as ShiftWithPay[];
  const earliest = shiftRows.length
    ? shiftRows.reduce((a, x) => (x.clock_in < a ? x.clock_in : a), shiftRows[0].clock_in)
    : null;
  const { data: saleRows } = earliest
    ? await supabase.from("sales")
        .select("id, store_id, created_at, total_cents, payment_method, cash_cents, payment_other, cart_id, voided_at")
        .gte("created_at", earliest)
        .in("store_id", [...new Set(shiftRows.map((x) => x.store_id))])
        .order("created_at", { ascending: false }).limit(5000)
    : { data: [] };
  return (
    <>
      <ClockView
        sales={(saleRows ?? []) as ShiftSale[]}
        shifts={shiftRows} openShift={(open as ShiftWithPay | null) ?? null}
        rateCents={pay?.hourly_rate_cents ?? null}
        stores={(stores ?? []).filter((s) => s.status !== "closed").map(({ id, name }) => ({ id, name }))}
        storeNames={(stores ?? []).map(({ id, name }) => ({ id, name }))}
        asOf={new Date().toISOString()} month={month} currentMonth={currentMonth}
        receipt={{ business: biz?.name ?? "", employee: profile.full_name, email: profile.email, timeZone: zone }}
      />
      <LiveRefresh tables={["time_entries", "sales"]} intervalMs={PAY_REFRESH_MS} />
    </>
  );
}
