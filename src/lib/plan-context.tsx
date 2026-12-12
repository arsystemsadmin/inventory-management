"use client";

import { createContext, useContext } from "react";
import { planStatus, type Plan } from "@/lib/plans";
import { STORE_TYPES, type StoreType } from "@/lib/tags";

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
  /** Default type for new stores ("catalog" until set, or before migration 27). */
  storeType: StoreType;
};
const Ctx = createContext<PlanInfo>({ plan: null, testActive: false, testEnded: false, endsAt: null, businessName: "", storesUsed: 0, employeesUsed: 0, storeType: "catalog" });

export function PlanProvider({ planId, planEndsAt, businessName, storesUsed, employeesUsed, storeType, children }: {
  planId: string | null | undefined; planEndsAt?: string | null; businessName: string; storesUsed: number; employeesUsed: number;
  storeType?: string | null;
  children: React.ReactNode;
}) {
  const st = planStatus(planId, planEndsAt);
  const type: StoreType = STORE_TYPES.includes(storeType as StoreType) ? (storeType as StoreType) : "catalog";
  return (
    <Ctx.Provider value={{ plan: st.plan, testActive: st.testActive, testEnded: st.testEnded, endsAt: st.endsAt, businessName, storesUsed, employeesUsed, storeType: type }}>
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

/** Type given to new stores (each store has its own: see useStoreType). */
export const useDefaultStoreType = () => useContext(Ctx).storeType;

/** What the store you're working in sells. */
export { useStoreType } from "@/lib/active-store";
