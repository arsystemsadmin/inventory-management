"use client";

import { useState } from "react";
import { Plus, Users } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { EmployeeDialog, type EmployeeRow } from "./employee-dialog";
import { useT } from "@/i18n/client";
import { UpgradeDialog } from "@/components/plan/plan-ui";
import { usePlan } from "@/lib/plan-context";
import { InvitePanel } from "./invite-panel";
import type { InviteRow } from "@/app/actions/invites";

export function EmployeesTable({
  employees, stores, clockedIn, invites, businessName = "",
}: {
  employees: EmployeeRow[]; stores: { id: string; name: string }[]; clockedIn: Record<string, string>;
  /** Invite links (migration 22); undefined = not available (demo or not migrated). */
  invites?: InviteRow[]; businessName?: string;
}) {
  const [editing, setEditing] = useState<EmployeeRow | null>(null);
  const [adding, setAdding] = useState(false);
  const t = useT();
  const { canAddEmployee, plan, employeesUsed } = usePlan();
  const [upgrade, setUpgrade] = useState(false);
  const storeName = new Map(stores.map((s) => [s.id, s.name]));
  const addEmployee = () => (canAddEmployee ? setAdding(true) : setUpgrade(true));

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="me-auto text-2xl font-semibold">{t("nav.employees")}</h1>
        {invites && canAddEmployee && <InvitePanel invites={invites} stores={stores} businessName={businessName} />}
        <Button size="lg" variant={invites && canAddEmployee ? "outline" : "default"}
          onClick={addEmployee}><Plus strokeWidth={1.5} /> {t("employees.add")}</Button>
      </div>
      {plan && plan.employees !== null && (
        <p className="-mt-2 text-xs text-muted-foreground tabular-nums">
          {t("plans.employeesOnPlan", { used: employeesUsed, max: plan.employees, plan: t(`plans.name_${plan.id}`) })}
        </p>
      )}
      <UpgradeDialog open={upgrade} onClose={() => setUpgrade(false)} kind="employees" />
      {employees.length === 0 ? (
        <div className="rounded-lg border bg-card px-4 py-2">
          <EmptyState
            title={t("employees.empty")}
            icon={<Users className="size-5" strokeWidth={1.5} aria-hidden />}
            actions={
              <Button size="lg" onClick={addEmployee}><Plus strokeWidth={1.5} /> {t("employees.add")}</Button>
            }
          />
        </div>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {employees.map((e) => (
            <li key={e.id}>
              <button type="button" onClick={() => setEditing(e)}
                className="flex min-h-11 w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className={e.active ? "font-medium" : "font-medium text-muted-foreground line-through"}><bdi>{e.full_name}</bdi></span>
                    {!e.active && <Badge variant="neutral" label={t("employees.inactive")} />}
                    {clockedIn[e.id] && (
                      <Badge variant="success" label={t("employees.onShiftAt", { store: storeName.get(clockedIn[e.id]) ?? "" })} />
                    )}
                  </span>
                  <span dir="ltr" className="truncate text-start text-xs text-muted-foreground">{e.email}</span>
                  <span className="text-xs text-muted-foreground">
                    {e.store_ids.length
                      ? e.store_ids.map((id, i) => (
                        <span key={id}>{i > 0 && ", "}<bdi>{storeName.get(id)}</bdi></span>
                      ))
                      : t("employees.noStores")}
                  </span>
                </span>
                <span className="shrink-0 text-end text-sm font-semibold tabular-nums">
                  {e.rate_cents != null ? t("common.perHour", { rate: formatMoney(e.rate_cents) }) : t("employees.noRate")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <EmployeeDialog open={adding || !!editing} onClose={() => { setAdding(false); setEditing(null); }} employee={editing} stores={stores} />
    </div>
  );
}
