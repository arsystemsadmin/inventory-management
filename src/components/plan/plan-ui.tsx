"use client";

import Link from "next/link";
import { ArrowLeft, Check, ChevronRight, Crown, Mail, Sparkles } from "lucide-react";
import { LocalTime } from "@/components/local-time";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { usePlan } from "@/lib/plan-context";
import { PLANS, upgradeHref, type Plan } from "@/lib/plans";
import { cn } from "@/lib/utils";
import { useLocale, useT } from "@/i18n/client";

function useLimitText() {
  const t = useT();
  return (n: number | null, kind: "stores" | "employees") =>
    n === null ? t(`plans.unlimited_${kind}`) : t(`plans.${kind}`, { count: n });
}

function Usage({ label, used, max }: { label: string; used: number; max: number | null }) {
  const t = useT();
  const pct = max ? Math.min(100, (used / max) * 100) : 0;
  const full = max !== null && used >= max;
  return (
    <div className="grid gap-1">
      <div className="flex items-baseline justify-between text-sm">
        <span>{label}</span>
        <span className={cn("font-semibold tabular-nums", full && "text-amber-700")}>
          {max === null ? t("plans.usedUnlimited", { used }) : t("plans.usedOf", { used, max })}
        </span>
      </div>
      {max !== null && (
        <div className="h-2 rounded-full bg-muted">
          <div className={cn("h-full rounded-full", full ? "bg-amber-500" : "bg-emerald-600 dark:bg-emerald-400")} style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

/** The four plans side by side; the current one is marked. */
export function PlanGrid({ current, compact = false }: { current?: Plan | null; compact?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const limit = useLimitText();
  return (
    <div className={cn("grid gap-2", compact ? "grid-cols-2" : "grid-cols-2 lg:grid-cols-4")}>
      {PLANS.map((p) => {
        const isCurrent = current?.id === p.id;
        return (
          <div key={p.id} className={cn("rounded-lg border p-3", isCurrent && "border-emerald-600 ring-1 ring-emerald-600")}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">{t(`plans.name_${p.id}`)}</span>
              {isCurrent && <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">{t("plans.current")}</span>}
            </div>
            <div className="mt-1 text-lg font-bold tabular-nums">
              ₪{p.priceIls.toLocaleString(locale)}<span className="text-xs font-normal text-muted-foreground"> / {t("plans.month")}</span>
            </div>
            <ul className="mt-1 grid gap-0.5 text-xs text-muted-foreground">
              <li className="flex items-center gap-1"><Check className="size-3 text-emerald-600" /> {limit(p.stores, "stores")}</li>
              <li className="flex items-center gap-1"><Check className="size-3 text-emerald-600" /> {limit(p.employees, "employees")}</li>
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/** Plan page body: current plan, usage, every plan and how to upgrade. */
function PlanDetails() {
  const t = useT();
  const { plan, businessName, storesUsed, employeesUsed, testActive, testEnded, endsAt } = usePlan();
  if (!plan) return null; // plans not set up in this database yet
  // Setup period (internal test plan): everything included, no price, no upgrade prompts.
  if (testActive) {
    return (
      <div className="grid gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="size-5 text-emerald-600" />
          <span className="text-lg font-semibold">{t("plans.setupTitle")}</span>
        </div>
        <p className="text-sm text-muted-foreground">{t("plans.setupBody")}</p>
        {endsAt && <p className="text-sm">{t("plans.setupUntil")} <b><LocalTime iso={endsAt} mode="date" /></b></p>}
      </div>
    );
  }
  const next = PLANS[PLANS.findIndex((p) => p.id === plan.id) + 1];
  return (
    <div className="grid gap-4">
      {testEnded && (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          {t("plans.setupEnded")}{endsAt && <> (<LocalTime iso={endsAt} mode="date" />)</>}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Crown className="size-5 text-amber-500" />
        {testEnded ? (
          <span className="text-lg font-semibold">{t("plans.baseLimits")}</span>
        ) : (
          <>
            <span className="text-lg font-semibold">{t(`plans.name_${plan.id}`)}</span>
            <span className="text-sm text-muted-foreground">· ₪{plan.priceIls} / {t("plans.month")}</span>
          </>
        )}
      </div>
      <div className="grid gap-3">
        <Usage label={t("plans.openStores")} used={storesUsed} max={plan.stores} />
        <Usage label={t("plans.activeEmployees")} used={employeesUsed} max={plan.employees} />
      </div>
      <PlanGrid current={testEnded ? null : plan} />
      <p className="text-xs text-muted-foreground">{t("plans.allFeatures")}</p>
      {(next || testEnded) && (
        <Button asChild size="lg">
          <a href={upgradeHref(businessName, testEnded ? null : next!.id)}><Mail /> {testEnded ? t("plans.choosePlan") : t("plans.upgradePlan")}</a>
        </Button>
      )}
    </div>
  );
}

/** Shown instead of the New store / Add employee form when the plan is full. */
export function UpgradeDialog({ open, onClose, kind }: { open: boolean; onClose: () => void; kind: "stores" | "employees" }) {
  const t = useT();
  const { plan, businessName, testEnded } = usePlan();
  if (!plan) return null;
  const next = PLANS.find((p) => {
    const lim = kind === "stores" ? p.stores : p.employees;
    const cur = kind === "stores" ? plan.stores : plan.employees;
    return cur !== null && (lim === null || lim > cur);
  });
  const max = kind === "stores" ? plan.stores : plan.employees;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("plans.limitTitle")}</DialogTitle>
          <DialogDescription>
            {testEnded ? t("plans.setupEnded") : t(`plans.limitBody_${kind}`, { plan: t(`plans.name_${plan.id}`), count: max ?? 0 })}
            {kind === "stores" ? ` ${t("plans.closeHint")}` : ` ${t("plans.deactivateHint")}`}
          </DialogDescription>
        </DialogHeader>
        <PlanGrid current={plan} compact />
        <Link href="/plan" onClick={onClose} className="w-fit text-sm font-medium text-emerald-700 hover:underline">{t("plans.seeAll")}</Link>
        {next && (
          <Button asChild size="lg">
            <a href={upgradeHref(businessName, next.id)}><Mail /> {t("plans.upgradeTo", { plan: t(`plans.name_${next.id}`) })}</a>
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The Plan page: back link, title and the details. */
export function PlanPageView() {
  const t = useT();
  const { plan } = usePlan();
  return (
    <div className="mx-auto grid w-full max-w-4xl gap-4">
      <Link href="/settings" className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4 rtl:rotate-180" /> {t("nav.settings")}
      </Link>
      <h1 className="text-2xl font-semibold">{t("plans.pageTitle")}</h1>
      {plan ? <PlanDetails /> : <p className="text-sm text-muted-foreground">{t("plans.notSetUp")}</p>}
    </div>
  );
}

/** Settings → Plan: just the current plan and usage, with a link to the Plan page. */
export function PlanCard() {
  const t = useT();
  const { plan, storesUsed, employeesUsed, testActive, testEnded, endsAt } = usePlan();
  if (!plan) return null;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {testActive ? <Sparkles className="size-5 text-emerald-600" /> : <Crown className="size-5 text-amber-500" />}
        <span className="text-lg font-semibold">
          {testActive ? t("plans.setupTitle") : testEnded ? t("plans.baseLimits") : t(`plans.name_${plan.id}`)}
        </span>
        {!testActive && !testEnded && <span className="text-sm text-muted-foreground">· ₪{plan.priceIls} / {t("plans.month")}</span>}
      </div>
      {testActive && endsAt && <p className="text-sm">{t("plans.setupUntil")} <b><LocalTime iso={endsAt} mode="date" /></b></p>}
      {testEnded && <p className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-sm text-amber-900">{t("plans.setupEnded")}</p>}
      {!testActive && (
        <div className="grid gap-2">
          <Usage label={t("plans.openStores")} used={storesUsed} max={plan.stores} />
          <Usage label={t("plans.activeEmployees")} used={employeesUsed} max={plan.employees} />
        </div>
      )}
      <Link href="/plan" className="inline-flex w-fit items-center gap-1 text-sm font-medium text-emerald-700 hover:underline">
        {t("plans.viewDetails")} <ChevronRight className="size-4 rtl:rotate-180" />
      </Link>
    </div>
  );
}
