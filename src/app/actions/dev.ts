"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDeveloperEmail } from "@/lib/dev-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { PLAN_IDS } from "@/lib/plans";

/** Developers only: set a business's plan (after the customer pays). Uses the server key. */
export async function setBusinessPlan(businessId: string, plan: string): Promise<{ ok: boolean; error?: string }> {
  const dev = await getDeveloperEmail();
  if (!dev) return { ok: false, error: "Not allowed." };
  const parsed = z.object({ businessId: z.string().uuid(), plan: z.enum(PLAN_IDS as [string, ...string[]]) }).safeParse({ businessId, plan });
  if (!parsed.success) return { ok: false, error: "Invalid plan." };
  const admin = await createAdminClient();
  if (!admin) return { ok: false, error: "The server secret key isn't set." };
  const { error } = await admin.from("businesses").update({ plan: parsed.data.plan }).eq("id", parsed.data.businessId);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/dev/plans");
  revalidatePath("/", "layout");
  return { ok: true };
}
