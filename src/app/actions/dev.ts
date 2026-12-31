"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDeveloperEmail } from "@/lib/dev-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { PLAN_IDS } from "@/lib/plans";

/**
 * Developers only: set a business's plan (after the customer pays). The internal
 * "test" plan needs an end date; other plans clear it. Uses the server key.
 */
export async function setBusinessPlan(businessId: string, plan: string, endsOn?: string | null): Promise<{ ok: boolean; error?: string }> {
  const dev = await getDeveloperEmail();
  if (!dev) return { ok: false, error: "Not allowed." };
  const parsed = z.object({
    businessId: z.string().uuid(),
    plan: z.enum(PLAN_IDS as [string, ...string[]]),
    endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  }).safeParse({ businessId, plan, endsOn });
  if (!parsed.success) return { ok: false, error: "Invalid plan or date." };
  if (parsed.data.plan === "test" && !parsed.data.endsOn) return { ok: false, error: "The test plan needs an end date." };
  const admin = await createAdminClient();
  if (!admin) return { ok: false, error: "Employee accounts can't be managed right now. Check the developer error log." };
  // End of the chosen day, Israel time.
  const plan_ends_at = parsed.data.plan === "test" ? `${parsed.data.endsOn}T23:59:59+02:00` : null;
  const { error } = await admin.from("businesses").update({ plan: parsed.data.plan, plan_ends_at }).eq("id", parsed.data.businessId);
  if (error) { console.error("setBusinessPlan failed", error); return { ok: false, error: "Could not update the plan. Check the developer error log." }; }
  revalidatePath("/dev/plans");
  revalidatePath("/", "layout");
  return { ok: true };
}
