/** Subscription plans. Every feature in every plan; only the limits differ. Keep in sync with migration 17. */
export type PlanId = "base" | "standard" | "pro" | "ultra";
export type Plan = { id: PlanId; priceIls: number; stores: number | null; employees: number | null };

export const PLANS: Plan[] = [
  { id: "base", priceIls: 199, stores: 1, employees: 3 },
  { id: "standard", priceIls: 349, stores: 3, employees: 10 },
  { id: "pro", priceIls: 599, stores: 5, employees: 20 },
  { id: "ultra", priceIls: 999, stores: null, employees: null },
];
export const PLAN_IDS = PLANS.map((p) => p.id);
export const planById = (id: string | null | undefined) => PLANS.find((p) => p.id === id) ?? null;

/** The smallest plan that allows this many open stores and active employees. */
export function planThatFits(stores: number, employees: number): Plan {
  return PLANS.find((p) => (p.stores === null || stores <= p.stores) && (p.employees === null || employees <= p.employees)) ?? PLANS[PLANS.length - 1];
}

/** Where owners ask to upgrade. Set NEXT_PUBLIC_UPGRADE_CONTACT to an email or a link (e.g. WhatsApp). */
export const UPGRADE_CONTACT = process.env.NEXT_PUBLIC_UPGRADE_CONTACT || "info@arsystems.dev";
export function upgradeHref(businessName: string, plan: PlanId | null) {
  if (/^https?:\/\//.test(UPGRADE_CONTACT)) return UPGRADE_CONTACT;
  const subject = `Binventory plan${plan ? `: ${plan}` : ""} — ${businessName}`;
  return `mailto:${UPGRADE_CONTACT}?subject=${encodeURIComponent(subject)}`;
}
