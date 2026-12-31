import { requireProfile } from "@/lib/auth";
import { assertLoaded } from "@/lib/load-error";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { LiveRefresh } from "@/components/live-refresh";
import { DemoClockPage } from "@/components/demo/demo-lazy";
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
  const [weekRes, tzRes] = await Promise.all([
    supabase.rpc("business_period_start", { p_period: "week" }),
    supabase.rpc("business_timezone"),
  ]);
  assertLoaded("clock", weekRes, tzRes);
  const weekStart = weekRes.data; const tz = tzRes.data;
  const zone = (tz as string) ?? "UTC";
  const currentMonth = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date()).slice(0, 7);
  const month = asked && asked <= currentMonth ? asked : null;

  // Slim columns only (BIN-14); opening_float_cents may not exist before
  // migration 36, so fall back to the core set on a missing-column error.
  const SHIFT_COLUMNS =
    "id, profile_id, store_id, clock_in, clock_out, hourly_rate_cents_snapshot, note, is_open, worked_minutes, amount_cents, opening_float_cents";
  const SHIFT_COLUMNS_CORE =
    "id, profile_id, store_id, clock_in, clock_out, hourly_rate_cents_snapshot, note, is_open, worked_minutes, amount_cents";
  const mine = (cols = SHIFT_COLUMNS) => supabase.from("time_entries_with_pay").select(cols).eq("profile_id", profile.id);
  const loadShifts = async () => {
    const run = (cols: string) => Promise.all([
      month
        // Month boundaries in the business timezone; Postgres resolves the zone name.
        ? mine(cols).gte("clock_in", `${month}-01 00:00:00 ${zone}`).lt("clock_in", `${nextYm(month)}-01 00:00:00 ${zone}`)
            .order("clock_in", { ascending: false }).limit(500)
        : mine(cols).or(`clock_out.is.null,clock_in.gte.${weekStart}`).order("clock_in", { ascending: false }).limit(500),
      mine(cols).is("clock_out", null).maybeSingle(),
    ]);
    const [shifts, open] = await run(SHIFT_COLUMNS);
    const missing = (e: { code?: string; message?: string } | null) =>
      !!e && (e.code === "42703" || e.code === "PGRST204" || /opening_float/.test(e.message ?? ""));
    if (missing(shifts.error) || missing(open.error)) return run(SHIFT_COLUMNS_CORE);
    return [shifts, open] as const;
  };
  const [[shiftsRes, openRes], payRes, storesRes, bizRes] = await Promise.all([
    loadShifts(),
    supabase.from("employee_pay").select("hourly_rate_cents").eq("profile_id", profile.id).maybeSingle(),
    supabase.from("stores").select("id, name, status").order("name"),
    supabase.from("businesses").select("name").eq("id", profile.business_id).maybeSingle(),
  ]);
  assertLoaded("clock", shiftsRes, openRes, payRes, storesRes, bizRes);
  const shifts = shiftsRes.data; const open = openRes.data; const pay = payRes.data;
  const stores = storesRes.data; const biz = bizRes.data;
  const shiftRows = (shifts ?? []) as unknown as ShiftWithPay[];
  const earliest = shiftRows.length
    ? shiftRows.reduce((a, x) => (x.clock_in < a ? x.clock_in : a), shiftRows[0].clock_in)
    : null;
  const salesRes = earliest
    ? await supabase.from("sales")
        .select("id, store_id, created_at, total_cents, payment_method, cash_cents, payment_other, cart_id, voided_at")
        .gte("created_at", earliest)
        .in("store_id", [...new Set(shiftRows.map((x) => x.store_id))])
        .order("created_at", { ascending: false }).limit(2000)
    : { data: [], error: null };
  assertLoaded("clock-sales", salesRes);
  const saleRows = salesRes.data;
  return (
    <>
      <ClockView
        sales={(saleRows ?? []) as ShiftSale[]}
        shifts={shiftRows} openShift={(open as unknown as ShiftWithPay | null) ?? null}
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
