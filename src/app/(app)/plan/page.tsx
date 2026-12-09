import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { isDemoMode } from "@/lib/mode";
import { PlanPageView } from "@/components/plan/plan-ui";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("plans.pageTitle")} · Binventory` };
}

/** All plans, the current one, usage and how to upgrade. Owners only. */
export default async function PlanPage() {
  if (!isDemoMode) {
    const profile = await requireProfile();
    if (profile.role !== "owner") redirect("/settings");
  }
  return <PlanPageView />;
}
