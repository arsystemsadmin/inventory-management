"use client";

import { createContext, useContext } from "react";
import { planById, type Plan } from "@/lib/plans";

/** The business's plan and current usage. `plan` is null until the plans migration has run. */
export type PlanInfo = {
  plan: Plan | null;
  businessName: string;
  storesUsed: number;
  employeesUsed: number;
};
const Ctx = createContext<PlanInfo>({ plan: null, businessName: "", storesUsed: 0, employeesUsed: 0 });

export function PlanProvider({ planId, businessName, storesUsed, employeesUsed, children }: {
  planId: string | null | undefined; businessName: string; storesUsed: number; employeesUsed: number; children: React.ReactNode;
}) {
  return <Ctx.Provider value={{ plan: planById(planId), businessName, storesUsed, employeesUsed }}>{children}</Ctx.Provider>;
}

export function usePlan() {
  const v = useContext(Ctx);
  const canAddStore = !v.plan || v.plan.stores === null || v.storesUsed < v.plan.stores;
  const canAddEmployee = !v.plan || v.plan.employees === null || v.employeesUsed < v.plan.employees;
  return { ...v, canAddStore, canAddEmployee };
}
