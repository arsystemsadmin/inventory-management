/** Subscription plans. Every feature in every plan; only the limits differ. Keep in sync with migrations 17 and 33. */
export type PlanId = "solo" | "base" | "standard" | "pro" | "ultra" | "test";
export type Plan = { id: PlanId; priceIls: number; stores: number | null; employees: number | null };

/** The plans customers can buy (shown on the landing page and in Settings). */
export const PLANS: Plan[] = [
  { id: "solo", priceIls: 99, stores: 1, employees: 2 },
  { id: "base", priceIls: 199, stores: 1, employees: 3 },
  { id: "standard", priceIls: 349, stores: 3, employees: 10 },
  { id: "pro", priceIls: 599, stores: 5, employees: 20 },
  { id: "ultra", priceIls: 999, stores: null, employees: null },
];
/**
 * Internal plan for test accounts and clients we're setting up: everything,
 * unlimited, free, always with an end date. Never listed for customers.
 */
export const TEST_PLAN: Plan = { id: "test", priceIls: 0, stores: null, employees: null };
export const PLAN_IDS: PlanId[] = [...PLANS.map((p) => p.id), "test"];
export const planById = (id: string | null | undefined) =>
  id === "test" ? TEST_PLAN : PLANS.find((p) => p.id === id) ?? null;

/** Plan state right now. An expired test plan is held to Base limits (same rule as the database). */
export function planStatus(id: string | null | undefined, endsAt: string | null | undefined, now = Date.now()) {
  const stored = planById(id);
  const testEnded = stored?.id === "test" && !!endsAt && new Date(endsAt).getTime() <= now;
  return {
    stored,
    /** The plan whose limits apply now. */
    plan: testEnded ? PLANS.find((p) => p.id === "base") ?? PLANS[0] : stored,
    testActive: stored?.id === "test" && !testEnded,
    testEnded,
    endsAt: stored?.id === "test" ? endsAt ?? null : null,
  };
}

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
