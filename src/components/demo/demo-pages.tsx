"use client";

import { normalizeIdentity } from "@/lib/normalize";

import { brandList } from "@/lib/brands";
import { AddPiecesView } from "@/components/inventory/add-pieces-view";
import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { InventoryView } from "@/components/inventory/inventory-view";
import { EmployeesTable } from "@/components/employees/employees-table";
import { ApprovalsView } from "@/components/views/approvals-view";
import { ClockView } from "@/components/views/clock-view";
import { DashboardView, type DashboardSummary } from "@/components/views/dashboard-view";
import { PayrollView, type PayrollRow } from "@/components/views/payroll-view";
import { isYmd } from "@/lib/dates";
import { SalesView } from "@/components/views/sales-view";
import { SellView } from "@/components/views/sell-view";
import { SoldRestockView } from "@/components/views/sold-restock-view";
import { dayWindow, inWindows, lastShiftWindows, type SoldPeriod, type SoldWindow } from "@/lib/sold-restock";
import { parseSalesRange, salesRangeStart } from "@/lib/sales-range";
import { summarizeSales, summaryBucket } from "@/lib/sales-summary";
import { StoreDetailView } from "@/components/views/store-detail-view";
import { StoresView } from "@/components/views/stores-view";
import { QuickSetupView } from "@/components/inventory/quick-setup-view";
import { SettingsView } from "@/components/views/settings-view";
import { ColorDetailView, ProductDetailView, type DetailProps } from "@/components/views/product-detail-views";
import { Button } from "@/components/ui/button";
import { LogOut } from "lucide-react";
import { useT } from "@/i18n/client";
import {
  isOwner, periodStart, shiftPay, visibleApprovals, visibleItems, visiblePay, visiblePeople, visibleSales, visibleShifts, visibleStores,
} from "@/lib/demo/logic";
import type { DemoState, DemoUser } from "@/lib/demo/store";
import type { ShiftWithPay } from "@/lib/time";
import { STOCK_STATUSES, type StockStatus } from "@/lib/types";
import { isPiecesStore, type StoreType } from "@/lib/tags";
import { DemoLoading, demoSignOut, useDemoSession } from "./demo-shell";
import { RackView, type SoldInfo } from "@/components/modules/pieces/rack-view";
import { storeModule } from "@/lib/store-modules";
import { useActiveStore, useStoreType } from "@/lib/active-store";
import { RackReport, type ReportPeriod } from "@/components/modules/pieces/rack-report";
import { RacksView } from "@/components/modules/racks/racks-view";
import { NewRackPhoto } from "@/components/modules/racks/new-rack-photo";
import type { RackPhoto } from "@/lib/rack-photos";

// ------------------------------------------------------------- helpers ---

function salesSummary(s: DemoState, u: DemoUser, now: number): DashboardSummary[] {
  const day = periodStart("day", new Date(now)).toISOString();
  const week = periodStart("week", new Date(now)).toISOString();
  const sales = visibleSales(s, u).filter((x) => !x.voided_at && x.created_at >= week);
  return visibleStores(s, u).sort((a, b) => a.name.localeCompare(b.name)).map((st) => {
    const mine = sales.filter((x) => x.store_id === st.id);
    const today = mine.filter((x) => x.created_at >= day);
    return {
      store_id: st.id, store_name: st.name, store_status: st.status,
      today_cents: today.reduce((n, x) => n + x.total_cents, 0), today_units: today.reduce((n, x) => n + x.quantity, 0),
      week_cents: mine.reduce((n, x) => n + x.total_cents, 0), week_units: mine.reduce((n, x) => n + x.quantity, 0),
    };
  });
}

function withPay(s: DemoState, u: DemoUser, now: number): ShiftWithPay[] {
  return visibleShifts(s, u).map((t) => ({ ...t, ...shiftPay(t, now) }));
}

const names = (s: DemoState, u: DemoUser) => Object.fromEntries(visiblePeople(s, u).map((p) => [p.id, p.full_name]));
const inventoryStores = (s: DemoState, u: DemoUser) =>
  visibleStores(s, u).sort((a, b) => a.name.localeCompare(b.name))
    .map(({ id, business_id, name, inventory_locked_at, status }) => ({ id, business_id, name, inventory_locked_at, status }));
const localYmd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const ymdToLocal = (ymd: string) => { const [y, m, d] = ymd.split("-").map(Number); return new Date(y, m - 1, d); };

function OwnerOnly({ children }: { children: React.ReactNode }) {
  const { user } = useDemoSession();
  const router = useRouter();
  const ok = isOwner(user);
  useEffect(() => { if (!ok) router.replace("/stores"); }, [ok, router]);
  return ok ? <>{children}</> : <DemoLoading />;
}

// --------------------------------------------------------------- pages ---

export function DemoHome() {
  const { user } = useDemoSession();
  const router = useRouter();
  useEffect(() => { router.replace(isOwner(user) ? "/dashboard" : "/stores"); }, [user, router]);
  return <DemoLoading />;
}

export function DemoStoresPage() {
  const { state, user, now } = useDemoSession();
  const alerts: Record<string, number> = {};
  const pieces = piecesStoreIds(state, user);
  visibleItems(state, user).filter((i) => !i.archived && i.stock_status !== "OK" && !pieces.has(i.store_id))
    .forEach((i) => { alerts[i.store_id] = (alerts[i.store_id] ?? 0) + 1; });
  return <StoresView stores={visibleStores(state, user)} summary={salesSummary(state, user, now)} alertCounts={alerts} isOwner={isOwner(user)} />;
}

export function DemoStorePage({ id }: { id: string }) {
  const t = useT();
  const { state, user, now } = useDemoSession();
  const store = visibleStores(state, user).find((s) => s.id === id);
  if (!store) {
    return (
      <div className="grid gap-2 py-10 text-center">
        <h1 className="text-xl font-semibold">{t("stores.notFound")}</h1>
        <Link href="/stores" className="text-sm underline">{t("stores.backToStores")}</Link>
      </div>
    );
  }
  const owner = isOwner(user);
  return (
    <StoreDetailView
      store={store}
      items={visibleItems(state, user).filter((i) => i.store_id === id)}
      stores={inventoryStores(state, user).filter((s) => s.id === id)}
      today={salesSummary(state, user, now).find((s) => s.store_id === id)}
      recent={visibleSales(state, user).filter((s) => s.store_id === id).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 8)}
      role={user.role}
      employees={owner ? state.users.filter((p) => p.business_id === user.business_id && p.role === "employee")
        .sort((a, b) => a.full_name.localeCompare(b.full_name)).map(({ id, full_name, active }) => ({ id, full_name, active })) : []}
      memberIds={owner ? state.members.filter((m) => m.store_id === id).map((m) => m.profile_id) : []}
    />
  );
}

export function DemoInventoryPage({ status }: { status?: string }) {
  const { state, user } = useDemoSession();
  const initial = status === "ALERTS" || STOCK_STATUSES.includes(status as StockStatus) ? (status as StockStatus | "ALERTS") : undefined;
  const mod = storeModule(useStoreType());
  if (mod.stock === "rack") {
    const sold: SoldInfo = {};
    for (const s of [...state.sales].filter((x) => !x.voided_at).sort((a, b) => a.created_at.localeCompare(b.created_at))) {
      sold[s.item_id] = { at: s.created_at, cents: s.total_cents };
    }
    return <RackView items={visibleItems(state, user)} stores={inventoryStores(state, user)} role={user.role} sold={sold} />;
  }
  return (
    <InventoryView items={visibleItems(state, user)} stores={inventoryStores(state, user)} role={user.role} initialStatus={initial} />
  );
}

export function DemoSellPage() {
  const { state, user } = useDemoSession();
  return <SellView items={visibleItems(state, user)} stores={inventoryStores(state, user)} />;
}

export function DemoSalesPage({ store: linkedStore, range: rangeParam, from, to }: { store?: string; range?: string; from?: string; to?: string }) {
  const { state, user, now } = useDemoSession();
  const { activeStoreId } = useActiveStore();
  // Employees follow the top-nav store; only owners use the store filter.
  const store = isOwner(user) ? linkedStore : activeStoreId || undefined;
  const range = parseSalesRange(rangeParam);
  const ymdOk = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const fromOk = ymdOk(from) && ymdOk(to) && from! <= to! ? from : undefined;
  const toOk = fromOk ? to : undefined;
  const since = fromOk ? new Date(`${fromOk}T00:00:00`).toISOString() : salesRangeStart(range, new Date(now)).toISOString();
  const until = toOk ? new Date(new Date(`${toOk}T00:00:00`).getTime() + 86400000).toISOString() : undefined;
  const sales = visibleSales(state, user)
    .filter((s) => s.created_at >= since && (!until || s.created_at < until) && (!store || s.store_id === store))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const pending = visibleApprovals(state, user).filter((r) => r.kind === "void_sale" && r.status === "pending").map((r) => r.sale_id!);
  return (
    <SalesView sales={sales} stores={inventoryStores(state, user)} peopleNames={names(state, user)}
      summary={summarizeSales(sales, summaryBucket(new Date(since), until ? new Date(until) : new Date(now)))}
      pendingVoidIds={pending} isOwner={isOwner(user)} range={range} from={fromOk} to={toOk} store={store} asOf={new Date(now).toISOString()} />
  );
}

export function DemoApprovalsPage() {
  const { state, user } = useDemoSession();
  const reqs = visibleApprovals(state, user);
  return (
    <ApprovalsView
      reqs={reqs}
      items={state.items.filter((i) => reqs.some((r) => r.item_id === i.id))}
      sales={state.sales.filter((s) => reqs.some((r) => r.sale_id === s.id))}
      storeNames={Object.fromEntries(state.stores.filter((s) => s.business_id === user.business_id).map((s) => [s.id, s.name]))}
      peopleNames={Object.fromEntries(state.users.filter((p) => p.business_id === user.business_id).map((p) => [p.id, p.full_name]))}
      isOwner={isOwner(user)}
    />
  );
}

export function DemoClockPage({ month: asked }: { month?: string | null }) {
  const { state, user, now } = useDemoSession();
  const currentMonth = localYmd(new Date(now)).slice(0, 7);
  const month = asked && asked <= currentMonth ? asked : null;
  const week = periodStart("week", new Date(now)).toISOString();
  const all = withPay(state, user, now).filter((t) => t.profile_id === user.id);
  const shifts = month
    ? all.filter((t) => localYmd(new Date(t.clock_in)).startsWith(month))
    : all.filter((t) => t.is_open || t.clock_in >= week);
  const stores = inventoryStores(state, user);
  return (
    <ClockView
      shifts={shifts}
      openShift={all.find((t) => t.is_open) ?? null}
      rateCents={visiblePay(state, user).find((p) => p.profile_id === user.id)?.hourly_rate_cents ?? null}
      stores={stores.filter((s) => s.status !== "closed").map(({ id, name }) => ({ id, name }))}
      storeNames={stores.map(({ id, name }) => ({ id, name }))}
      asOf={new Date(now).toISOString()}
      month={month} currentMonth={currentMonth}
      receipt={{ business: state.businesses.find((b) => b.id === user.business_id)?.name ?? "", employee: user.full_name, email: user.email }}
      sales={visibleSales(state, user)}
    />
  );
}

export function DemoEmployeesPage() {
  return <OwnerOnly><EmployeesInner /></OwnerOnly>;
}
function EmployeesInner() {
  const { state, user } = useDemoSession();
  const employees = state.users
    .filter((p) => p.business_id === user.business_id && p.role === "employee")
    .sort((a, b) => Number(b.active) - Number(a.active) || a.full_name.localeCompare(b.full_name))
    .map((p) => ({
      id: p.id, full_name: p.full_name, email: p.email, active: p.active,
      rate_cents: state.pay.find((x) => x.profile_id === p.id)?.hourly_rate_cents ?? null,
      store_ids: state.members.filter((m) => m.profile_id === p.id).map((m) => m.store_id),
    }));
  const clockedIn = Object.fromEntries(visibleShifts(state, user).filter((t) => !t.clock_out).map((t) => [t.profile_id, t.store_id]));
  return <EmployeesTable employees={employees} stores={inventoryStores(state, user).map(({ id, name }) => ({ id, name }))} clockedIn={clockedIn} />;
}

export function DemoDashboardPage() {
  return <OwnerOnly><DashboardInner /></OwnerOnly>;
}
/** Stores of one-of-a-kind pieces: a sold piece there isn't a stock alert. */
function piecesStoreIds(state: DemoState, user: DemoUser) {
  const biz = state.businesses.find((b) => b.id === user.business_id)?.store_type ?? "catalog";
  return new Set(state.stores.filter((st) => st.business_id === user.business_id
    && isPiecesStore((st.store_type ?? biz) as StoreType)).map((st) => st.id));
}

function DashboardInner() {
  const { state, user, now } = useDemoSession();
  const week = periodStart("week", new Date(now)).toISOString();
  const shifts = withPay(state, user, now);
  return (
    <DashboardView
      summary={salesSummary(state, user, now)}
      alerts={visibleItems(state, user).filter((i) => !i.archived && i.stock_status !== "OK" && !piecesStoreIds(state, user).has(i.store_id))}
      openShifts={shifts.filter((t) => t.is_open)}
      weekPayrollCents={shifts.filter((t) => t.clock_in >= week).reduce((n, t) => n + t.amount_cents, 0)}
      pendingApprovals={visibleApprovals(state, user).filter((r) => r.status === "pending").length}
      recent={visibleSales(state, user).filter((s) => !s.voided_at).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 10)}
      peopleNames={names(state, user)}
      asOf={new Date(now).toISOString()}
    />
  );
}

export function DemoPayrollPage({ from: fromParam, to: toParam }: { from?: string; to?: string }) {
  return <OwnerOnly><PayrollInner fromParam={fromParam} toParam={toParam} /></OwnerOnly>;
}
function PayrollInner({ fromParam, toParam }: { fromParam?: string; toParam?: string }) {
  const { state, user, now } = useDemoSession();
  const from = isYmd(fromParam) ? fromParam! : localYmd(periodStart("week", new Date(now)));
  const to = isYmd(toParam) && toParam! >= from ? toParam! : localYmd(new Date(now));
  const start = ymdToLocal(from).toISOString();
  const endDate = ymdToLocal(to); endDate.setDate(endDate.getDate() + 1);
  const end = endDate.toISOString();
  const entries = withPay(state, user, now).filter((t) => t.clock_in >= start && t.clock_in < end)
    .sort((a, b) => b.clock_in.localeCompare(a.clock_in));
  const people = state.users.filter((p) => p.business_id === user.business_id).sort((a, b) => a.full_name.localeCompare(b.full_name));
  const rate = (id: string) => state.pay.find((x) => x.profile_id === id)?.hourly_rate_cents ?? null;
  const rows: PayrollRow[] = people.map((p) => {
    const mine = entries.filter((t) => t.profile_id === p.id);
    return {
      profile_id: p.id, full_name: p.full_name, active: p.active, current_rate_cents: rate(p.id),
      shifts: mine.length, open_shifts: mine.filter((t) => t.is_open).length,
      worked_minutes: mine.reduce((n, t) => n + t.worked_minutes, 0), amount_cents: mine.reduce((n, t) => n + t.amount_cents, 0),
    };
  });
  return (
    <PayrollView
      from={from} to={to} rows={rows} entries={entries} asOf={new Date(now).toISOString()}
      people={people.filter((p) => p.role === "employee").map((p) => ({ id: p.id, full_name: p.full_name, rate_cents: rate(p.id) }))}
      stores={inventoryStores(state, user).map(({ id, name }) => ({ id, name }))}
      business={state.businesses.find((b) => b.id === user.business_id)?.name ?? ""}
    />
  );
}

export function DemoSettingsPage() {
  const t = useT();
  const { state, user } = useDemoSession();
  const router = useRouter();
  const business = state.businesses.find((b) => b.id === user.business_id);
  return (
    <SettingsView
      profile={user}
      businessName={business?.name ?? ""}
      signOut={
        <Button variant="outline" size="lg" onClick={() => demoSignOut((href) => router.replace(href))}>
          <LogOut /> {t("common.signOut")}
        </Button>
      }
    />
  );
}

/** Same data the server loader returns, from browser storage. */
function useDemoDetail(id: string): Omit<DetailProps, "role"> | null {
  const { state, user } = useDemoSession();
  const items = visibleItems(state, user);
  const anchor = items.find((i) => i.id === id);
  if (!anchor) return null;
  const key = normalizeIdentity(anchor.name);
  const siblings = items.filter((i) => i.store_id === anchor.store_id && normalizeIdentity(i.name) === key);
  const ids = new Set(siblings.map((i) => i.id));
  return {
    anchor,
    siblings,
    store: inventoryStores(state, user).find((s) => s.id === anchor.store_id) ?? null,
    stores: inventoryStores(state, user),
    sales: visibleSales(state, user).filter((s) => ids.has(s.item_id)).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 500),
    movements: state.movements.filter((m) => ids.has(m.item_id)).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 300),
    peopleNames: names(state, user),
  };
}

function DemoNotFound() {
  const t = useT();
  return (
    <div className="grid gap-3 py-10 text-center text-sm text-muted-foreground">
      <p>{t("variation.notFound")}</p>
      <Link href="/inventory" className="underline">{t("nav.inventory")}</Link>
    </div>
  );
}

export function DemoProductPage({ id }: { id: string }) {
  const { user } = useDemoSession();
  const d = useDemoDetail(id);
  return d ? <ProductDetailView {...d} role={user.role} /> : <DemoNotFound />;
}

export function DemoColorPage({ id }: { id: string }) {
  const { user } = useDemoSession();
  const d = useDemoDetail(id);
  return d ? <ColorDetailView {...d} role={user.role} /> : <DemoNotFound />;
}

export function DemoAddPiecesPage() {
  const { state, user } = useDemoSession();
  const items = visibleItems(state, user);
  const categories = Array.from(new Set(items.map((i) => i.category).filter(Boolean) as string[])).sort();
  const stores = inventoryStores(state, user).filter((s) => s.status !== "closed");
  return <AddPiecesView stores={stores.map((s) => ({ id: s.id, name: s.name, business_id: s.business_id }))} categories={categories} brands={brandList(items)} items={items} isOwner={isOwner(user)} />;
}

export function DemoQuickSetupPage({ initialCode }: { initialCode?: string }) {
  const { state, user } = useDemoSession();
  const items = visibleItems(state, user);
  const categories = Array.from(new Set(items.map((i) => i.category).filter(Boolean) as string[])).sort();
  return <QuickSetupView stores={inventoryStores(state, user)} categories={categories} items={items} initialCode={initialCode} isOwner={isOwner(user)} />;
}

export function DemoReportsPage({ period }: { period: ReportPeriod }) {
  return <OwnerOnly><ReportsInner period={period} /></OwnerOnly>;
}
function ReportsInner({ period }: { period: ReportPeriod }) {
  const { state, user, now } = useDemoSession();
  const { activeStoreId } = useActiveStore();
  const since = new Date(now - period * 86_400_000).toISOString();
  const items = visibleItems(state, user).filter((i) => !i.archived && (!activeStoreId || i.store_id === activeStoreId));
  const sales = visibleSales(state, user)
    .filter((s) => !s.voided_at && s.created_at >= since && (!activeStoreId || s.store_id === activeStoreId))
    .map(({ item_id, created_at, total_cents, quantity }) => ({ item_id, created_at, total_cents, quantity }));
  return <RackReport items={items} sales={sales} period={period} asOf={new Date(now).toISOString()} />;
}

function demoRackPhotos(state: DemoState, user: DemoUser): RackPhoto[] {
  const storeIds = new Set(inventoryStores(state, user).map((s) => s.id));
  return (state.rackPhotos ?? []).filter((p) => storeIds.has(p.store_id))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function DemoRacksPage({ initialId }: { initialId?: string }) {
  const { state, user } = useDemoSession();
  return <RacksView photos={demoRackPhotos(state, user)} items={visibleItems(state, user)} role={user.role} userId={user.id} initialId={initialId} />;
}

export function DemoNewRackPage({ add }: { add?: string }) {
  const { state, user } = useDemoSession();
  const items = visibleItems(state, user);
  const categories = Array.from(new Set(items.map((i) => i.category).filter(Boolean) as string[])).sort();
  const stores = inventoryStores(state, user).filter((s) => s.status !== "closed");
  const existing = add ? demoRackPhotos(state, user).find((p) => p.id === add) ?? null : null;
  return <NewRackPhoto key={existing?.id ?? "new"} stores={stores.map((s) => ({ id: s.id, name: s.name, business_id: s.business_id }))} categories={categories} brands={brandList(items)} existing={existing} />;
}

export function DemoSoldRestockPage({ store: linkedStore, period, from, to }: { store?: string; period: SoldPeriod; from?: string; to?: string }) {
  const { state, user, now } = useDemoSession();
  const { activeStoreId } = useActiveStore();
  const store = isOwner(user) ? linkedStore : activeStoreId || undefined;
  const at = new Date(now);
  const timeZone = state.businesses.find((b) => b.id === user.business_id)?.timezone || "Asia/Jerusalem";
  const stores = inventoryStores(state, user);
  const ids = new Set(store ? [store] : stores.map((s) => s.id));
  const windows: SoldWindow[] = period === "shift"
    ? lastShiftWindows(state.shifts.filter((e) => e.business_id === user.business_id && ids.has(e.store_id)), at)
    : period === "closed" ? []
    : [{ store_id: store ?? null, ...dayWindow(period, timeZone, at, from, to) }];
  const sales = visibleSales(state, user).filter((s) => ids.has(s.store_id) && inWindows(s, windows));
  const sold = new Set(sales.map((s) => s.item_id));
  return (
    <SoldRestockView sales={sales} items={visibleItems(state, user).filter((i) => sold.has(i.id))} stores={stores}
      store={store} period={period} windows={windows} timeZone={timeZone} from={from} to={to} isOwner={isOwner(user)} />
  );
}
