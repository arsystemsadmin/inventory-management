"use client";

import { createContext, useContext, useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { AppShellView } from "@/components/views/app-shell";
import { ActionsProvider } from "@/lib/actions-context";
import { demoActions } from "@/lib/demo/actions";
import { activeEmployees, currentUser, demoPlan, isOwner, openStores, visibleApprovals, visibleItems, visibleSales, visibleStores } from "@/lib/demo/logic";
import { QuickSell } from "@/components/quick-sell";
import { ActiveStoreProvider, asStoreType } from "@/lib/active-store";
import { PlanProvider } from "@/lib/plan-context";
import { setSessionUser, tick, useDemo, type DemoState, type DemoUser } from "@/lib/demo/store";
import { formatMoney, isolate, variantLabel } from "@/lib/format";
import { PAY_REFRESH_MS } from "@/lib/time";
import { clientLang, tClient, useT } from "@/i18n/client";
import { isPitchDemo } from "@/lib/demo/pitch";
import { PitchBar } from "./pitch-bar";

// Set while signing out, so the "no session -> login?next=" redirect doesn't race it.
let signingOut = false;

/** Sign out of the demo (used by Settings). Skips the "back to login?next=" redirect. */
export function demoSignOut(go: (href: string) => void) {
  signingOut = true;
  setSessionUser(null);
  go(isPitchDemo ? "/try" : "/login");
}

type DemoCtx = { state: DemoState; user: DemoUser; now: number };
const Ctx = createContext<DemoCtx | null>(null);
export function useDemoSession() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDemoSession outside DemoShell");
  return v;
}

export function DemoLoading() {
  const t = useT();
  return <div className="flex min-h-[50dvh] items-center justify-center text-sm text-muted-foreground">{t("common.loading")}</div>;
}

/** Owner gets a toast when someone else's sale lands (e.g. an employee in another tab). */
function SaleToasts({ state, user }: { state: DemoState; user: DemoUser }) {
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const sales = visibleSales(state, user);
    if (!seen.current) { seen.current = new Set(sales.map((s) => s.id)); return; }
    for (const s of sales) {
      if (seen.current.has(s.id)) continue;
      seen.current.add(s.id);
      if (user.role === "owner" && s.sold_by !== user.id) {
        const v = variantLabel(s.size, s.color, clientLang());
        toast.info(tClient("toasts.newSale", { label: `${s.quantity} × ${isolate(s.item_name)}${v ? ` (${v})` : ""}` }), { description: formatMoney(s.total_cents) });
      }
    }
  }, [state, user]);
  return null;
}

export function DemoShell({ children }: { children: React.ReactNode }) {
  const t = useT();
  const snap = useDemo();
  const router = useRouter();
  const pathname = usePathname();
  const user = snap ? currentUser(snap.state, snap.userId) : null;

  useEffect(() => {
    if (snap && !user && !signingOut) router.replace(isPitchDemo ? "/try" : `/login?next=${encodeURIComponent(pathname)}`);
  }, [snap, user, router, pathname]);

  useEffect(() => {
    const t = setInterval(tick, PAY_REFRESH_MS); // live pay figures
    return () => clearInterval(t);
  }, []);

  // First sign-in: an owner without a store sets one up before anything else.
  const needsOnboarding = !!snap && !!user && isOwner(user) && visibleStores(snap.state, user).length === 0;
  useEffect(() => {
    if (needsOnboarding) router.replace("/onboarding");
  }, [needsOnboarding, router]);

  if (user) signingOut = false;
  if (needsOnboarding) return <DemoLoading />;
  if (!snap || !user) return <DemoLoading />;
  const business = snap.state.businesses.find((b) => b.id === user.business_id);
  const pending = visibleApprovals(snap.state, user).filter((r) => r.status === "pending").length;

  return (
    <ActionsProvider value={demoActions}>
      <Ctx.Provider value={{ state: snap.state, user, now: snap.now }}>
        <PlanProvider
          planId={business?.plan === "test" ? "test" : demoPlan(snap.state, user.business_id).id}
          planEndsAt={business?.plan_ends_at}
          storeType={business?.store_type}
          businessName={business?.name ?? ""}
          storesUsed={openStores(snap.state, user.business_id)}
          employeesUsed={activeEmployees(snap.state, user.business_id)}
        >
        <ActiveStoreProvider
          stores={visibleStores(snap.state, user).sort((a, b) => a.name.localeCompare(b.name))
            .map(({ id, name, status, inventory_locked_at, store_type }) => ({
              id, name, status, live: !!inventory_locked_at, type: asStoreType(store_type, asStoreType(business?.store_type)),
            }))}
          defaultStoreId={user.default_store_id ?? null}
        >
        <AppShellView
          businessName={business?.name ?? "Binventory"}
          profile={user}
          pendingApprovals={pending}
          floating={
            <QuickSell
              load={async () => ({
                items: visibleItems(snap.state, user).filter((i) => !i.archived),
                stores: visibleStores(snap.state, user).map(({ id, name, status }) => ({ id, name, status })),
              })}
            />
          }
          banner={isPitchDemo ? <PitchBar /> : (
            <div className="border-b border-brand-yellow/50 bg-brand-pale px-4 py-1.5 text-center text-xs text-brand-olive">
              {t("demo.banner")}
            </div>
          )}
        >
          {children}
        </AppShellView>
        </ActiveStoreProvider>
        </PlanProvider>
        <SaleToasts state={snap.state} user={user} />
      </Ctx.Provider>
    </ActionsProvider>
  );
}
