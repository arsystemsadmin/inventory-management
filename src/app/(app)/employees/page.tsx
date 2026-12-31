import { requireOwner } from "@/lib/auth";
import { assertLoaded, loadFailed, missingSchema } from "@/lib/load-error";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/mode";
import { EmployeesTable } from "@/components/employees/employees-table";
import { LiveRefresh } from "@/components/live-refresh";
import { DemoEmployeesPage } from "@/components/demo/demo-lazy";
import { getT } from "@/i18n/server";
import type { InviteRow } from "@/app/actions/invites";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("nav.employees")} · Binventory` };
}

export default async function EmployeesPage() {
  if (isDemoMode) return <DemoEmployeesPage />;
  await requireOwner();
  const supabase = await createClient();
  const [profilesRes, payRes, membersRes, storesRes, openRes] = await Promise.all([
    supabase.from("profiles").select("id, full_name, email, active").eq("role", "employee").order("active", { ascending: false }).order("full_name"),
    supabase.from("employee_pay").select("profile_id, hourly_rate_cents"),
    supabase.from("store_members").select("store_id, profile_id"),
    supabase.from("stores").select("id, name").order("name"),
    supabase.from("time_entries").select("profile_id, store_id").is("clock_out", null),
  ]);
  assertLoaded("employees", profilesRes, payRes, membersRes, storesRes, openRes);
  const profiles = profilesRes.data; const pay = payRes.data; const members = membersRes.data;
  const stores = storesRes.data; const open = openRes.data;
  // Invite links (migration 22). No table yet = feature hidden; other errors throw.
  const [invitesRes, bizRes] = await Promise.all([
    supabase.from("employee_invites").select("*").is("revoked_at", null).gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false }).limit(20),
    supabase.from("businesses").select("name").single(),
  ]);
  assertLoaded("employees", bizRes);
  if (invitesRes.error && !missingSchema(invitesRes.error)) loadFailed("employee-invites", invitesRes.error);
  const biz = bizRes.data;
  const rate = new Map((pay ?? []).map((p) => [p.profile_id, p.hourly_rate_cents]));
  const employees = (profiles ?? []).map((p) => ({
    ...p,
    rate_cents: rate.get(p.id) ?? null,
    store_ids: (members ?? []).filter((m) => m.profile_id === p.id).map((m) => m.store_id),
  }));
  const clockedIn = Object.fromEntries((open ?? []).map((t) => [t.profile_id, t.store_id]));
  return (
    <>
      <EmployeesTable employees={employees} stores={stores ?? []} clockedIn={clockedIn}
        invites={missingSchema(invitesRes.error) ? undefined : ((invitesRes.data ?? []) as InviteRow[])} businessName={biz?.name ?? ""} />
      <LiveRefresh tables={["time_entries"]} />
    </>
  );
}
