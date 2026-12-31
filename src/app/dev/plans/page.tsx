import Link from "next/link";
import { notFound } from "next/navigation";
import { getDeveloperEmail } from "@/lib/dev-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { supabaseConfigured } from "@/lib/supabase/config";
import { planById, planStatus, planThatFits, PLANS } from "@/lib/plans";
import { PlanSelect } from "./plan-select";

// Developer hub: every business's plan and usage. Hidden (404) for anyone not in DEV_EMAILS.
export const metadata = { title: "Plans · Dev", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function DevPlansPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  if (!supabaseConfigured) notFound();
  const dev = await getDeveloperEmail();
  if (!dev) notFound();
  const admin = await createAdminClient();
  if (!admin) return <p className="p-6 text-sm">The server secret key isn&apos;t set, so plans can&apos;t be read.</p>;
  const q = ((await searchParams).q ?? "").trim().toLowerCase().slice(0, 100);

  const [{ data: businesses, error }, { data: stores }, { data: people }] = await Promise.all([
    admin.from("businesses").select("*").order("created_at", { ascending: false }).limit(1000),
    admin.from("stores").select("business_id, status").limit(20000),
    admin.from("profiles").select("business_id, role, active, email, full_name").limit(20000),
  ]);
  const openStores = new Map<string, number>();
  for (const s of stores ?? []) if (s.status !== "closed") openStores.set(s.business_id, (openStores.get(s.business_id) ?? 0) + 1);
  const employees = new Map<string, number>();
  const owners = new Map<string, { email: string; name: string }>();
  for (const p of people ?? []) {
    if (p.role === "employee" && p.active) employees.set(p.business_id, (employees.get(p.business_id) ?? 0) + 1);
    if (p.role === "owner") owners.set(p.business_id, { email: p.email, name: p.full_name });
  }
  type Biz = { id: string; name: string; created_at: string; plan?: string; plan_ends_at?: string | null };
  const rows = ((businesses ?? []) as Biz[])
    .map((b) => ({ ...b, stores: openStores.get(b.id) ?? 0, employees: employees.get(b.id) ?? 0, owner: owners.get(b.id) }))
    .filter((b) => !q || [b.name, b.owner?.email, b.owner?.name].some((x) => x?.toLowerCase().includes(q)));
  const migrated = (businesses ?? []).some((b) => "plan" in b);
  const mrr = rows.reduce((n, b) => n + (b.plan === "test" ? 0 : planById(b.plan)?.priceIls ?? 0), 0);

  return (
    <main dir="ltr" className="mx-auto grid max-w-6xl gap-5 px-4 py-6 text-sm">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">Plans <span className="text-sm font-normal text-muted-foreground">developers only</span></h1>
        <nav className="flex gap-3">
          <Link href="/dev/errors" className="underline">Error log</Link>
          <Link href="/app" className="underline">Back to app</Link>
        </nav>
      </header>
      {error && <p className="text-red-700">Couldn&apos;t load businesses. Check the server log for details.</p>}
      {!migrated && <p className="rounded-md border border-brand-yellow/70 bg-brand-pale p-3 text-brand-olive">Run migration 17 (plans) in Supabase to enable plans.</p>}
      <div className="flex flex-wrap items-center gap-4">
        <span><b>{rows.length}</b> businesses</span>
        <span>Monthly total at list price: <b>₪{mrr.toLocaleString("en-US")}</b></span>
        <span className="text-muted-foreground">
          {PLANS.map((p) => `${p.id}: ${p.stores ?? "∞"} stores / ${p.employees ?? "∞"} staff`).join(" · ")}
        </span>
      </div>
      <form className="flex gap-2">
        <input name="q" defaultValue={q} placeholder="Search business, owner name or email" className="h-9 w-72 rounded-md border px-3" />
        <button className="h-9 rounded-md border px-3">Search</button>
      </form>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full">
          <thead className="bg-muted text-left text-xs text-muted-foreground">
            <tr>
              <th className="p-2 font-medium">Business</th><th className="p-2 font-medium">Owner</th>
              <th className="p-2 font-medium">Open stores</th><th className="p-2 font-medium">Active staff</th>
              <th className="p-2 font-medium">Plan</th><th className="p-2 font-medium">Since</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((b) => {
              const st = planStatus(b.plan, b.plan_ends_at);
              const plan = st.plan;
              const over = plan && ((plan.stores !== null && b.stores > plan.stores) || (plan.employees !== null && b.employees > plan.employees));
              return (
                <tr key={b.id} className={over ? "bg-brand-pale" : ""}>
                  <td className="p-2"><div className="font-medium">{b.name}</div><div className="font-mono text-[11px] text-muted-foreground">{b.id}</div></td>
                  <td className="p-2">{b.owner?.name}<div className="text-xs text-muted-foreground">{b.owner?.email}</div></td>
                  <td className="p-2 tabular-nums">{b.stores}{plan?.stores != null && <span className="text-muted-foreground"> / {plan.stores}</span>}</td>
                  <td className="p-2 tabular-nums">{b.employees}{plan?.employees != null && <span className="text-muted-foreground"> / {plan.employees}</span>}</td>
                  <td className="p-2">
                    {migrated ? <PlanSelect businessId={b.id} plan={b.plan ?? null} endsAt={b.plan_ends_at} /> : "—"}
                    {st.testActive && b.plan_ends_at && <div className="text-xs text-primary">Setup until {b.plan_ends_at.slice(0, 10)}</div>}
                    {st.testEnded && <div className="text-xs font-medium text-red-700">Setup ended {b.plan_ends_at?.slice(0, 10)}: on Base limits until a plan is set</div>}
                    {over && <div className="text-xs text-brand-olive">Over the limit — fits {planThatFits(b.stores, b.employees).id}</div>}
                  </td>
                  <td className="p-2 whitespace-nowrap text-xs text-muted-foreground">{b.created_at.slice(0, 10)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">Changing a plan takes effect immediately for that business. Over-limit businesses keep what they have but can&apos;t add more stores or staff until they upgrade.</p>
    </main>
  );
}
