import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { ActiveStoreProvider } from "@/lib/active-store";
import { asStoreType } from "@/lib/store-type-resolve";
import { PlanProvider } from "@/lib/plan-context";
import { ACTIVE_STORE_COOKIE } from "@/lib/active-store-cookie";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { LiveRefresh } from "@/components/live-refresh";
import { DemoShell } from "@/components/demo/demo-shell";
import { AppShellView } from "@/components/views/app-shell";
import { QuickSell, loadFromDatabase } from "@/components/quick-sell";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  if (isDemoMode) return <DemoShell>{children}</DemoShell>;

  const profile = await requireProfile();
  const supabase = await createClient();
  // First sign-in: an owner without a store sets one up before anything else.
  if (profile.role === "owner") {
    const { count } = await supabase.from("stores").select("id", { count: "exact", head: true });
    if (!count) redirect("/onboarding");
  }
  const isOwner = profile.role === "owner";
  const [{ data: business }, { count: pending }, { data: stores }, jar, { count: employees }, { count: unread }] = await Promise.all([
    // "*": works before and after the plans migration (plan column).
    supabase.from("businesses").select("*").single(),
    supabase.from("approval_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
    // RLS: owners see every store, employees only the ones they belong to.
    // "*": store_type only exists after migration 28.
    supabase.from("stores").select("*").order("name"),
    cookies(),
    // Plan usage is only shown to owners.
    isOwner
      ? supabase.from("profiles").select("id", { count: "exact", head: true }).eq("role", "employee").eq("active", true)
      : Promise.resolve({ count: 0 }),
    // Unread chat messages from the other side (RLS limits it to visible conversations).
    // Before the chat migration runs this errors and the count is simply empty.
    supabase.from("chat_messages").select("id", { count: "exact", head: true }).is("read_at", null).neq("sender_id", profile.id),
  ]);

  const defaultType = asStoreType((business as { store_type?: string } | null)?.store_type);
  return (
    <PlanProvider
      planId={(business as { plan?: string } | null)?.plan}
      planEndsAt={(business as { plan_ends_at?: string | null } | null)?.plan_ends_at}
      storeType={(business as { store_type?: string } | null)?.store_type}
      businessName={business?.name ?? ""}
      storesUsed={(stores ?? []).filter((s) => s.status !== "closed").length}
      employeesUsed={employees ?? 0}
    >
    <ActiveStoreProvider
      stores={(stores ?? []).map((s) => ({
        id: s.id, name: s.name, status: s.status, live: !!s.inventory_locked_at,
        type: asStoreType((s as { store_type?: string }).store_type, defaultType),
      }))}
      defaultStoreId={profile.default_store_id ?? null}
      initialCookie={jar.get(ACTIVE_STORE_COOKIE)?.value}
    >
      <AppShellView
        businessName={business?.name ?? "Binventory"}
        profile={profile}
        pendingApprovals={pending ?? 0}
        unreadMessages={unread ?? 0}
        floating={<QuickSell load={loadFromDatabase} />}
      >
        {children}
      </AppShellView>
      {/* Keeps the approvals and messages badges current for everyone. */}
      <LiveRefresh tables={["approval_requests", "stores"]} />
      {/* Separate channel, so a database without the chat table can't break the one above. */}
      <LiveRefresh tables={["chat_messages"]} />
    </ActiveStoreProvider>
    </PlanProvider>
  );
}
