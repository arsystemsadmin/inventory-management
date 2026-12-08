"use client";

import { createContext, useContext } from "react";
import { planStatus, type Plan } from "@/lib/plans";

/** The business's plan and current usage. `plan` is null until the plans migration has run. */
export type PlanInfo = {
  /** The plan whose limits apply now (an ended test plan counts as Base). */
  plan: Plan | null;
  /** Internal test / setup period still running. */
  testActive: boolean;
  /** Test / setup period is over and no paid plan has been set yet. */
  testEnded: boolean;
  /** End of the test / setup period (ISO), if any. */
  endsAt: string | null;
  businessName: string;
  storesUsed: number;
  employeesUsed: number;
};
const Ctx = createContext<PlanInfo>({ plan: null, testActive: false, testEnded: false, endsAt: null, businessName: "", storesUsed: 0, employeesUsed: 0 });

export function PlanProvider({ planId, planEndsAt, businessName, storesUsed, employeesUsed, children }: {
  planId: string | null | undefined; planEndsAt?: string | null; businessName: string; storesUsed: number; employeesUsed: number;
  children: React.ReactNode;
}) {
  const st = planStatus(planId, planEndsAt);
  return (
    <Ctx.Provider value={{ plan: st.plan, testActive: st.testActive, testEnded: st.testEnded, endsAt: st.endsAt, businessName, storesUsed, employeesUsed }}>
      {children}
    </Ctx.Provider>
  );
}

export function usePlan() {
  const v = useContext(Ctx);
  const canAddStore = !v.plan || v.plan.stores === null || v.storesUsed < v.plan.stores;
  const canAddEmployee = !v.plan || v.plan.employees === null || v.employeesUsed < v.plan.employees;
  return { ...v, canAddStore, canAddEmployee };
}
