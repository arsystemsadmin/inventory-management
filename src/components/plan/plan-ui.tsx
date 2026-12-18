"use client";

import Link from "next/link";
import { ArrowLeft, Check, ChevronRight, Crown, Mail, Sparkles } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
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
  const full = max !== null && used >= max;
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span>{label}</span>
        <span className={cn("font-semibold tabular-nums", full && "text-brand-olive")}>
          {max === null ? t("plans.usedUnlimited", { used }) : t("plans.usedOf", { used, max })}
        </span>
      </div>
      {max !== null && (
        <ProgressBar
          label={label}
          isLabelHidden
          value={Math.min(used, max)}
          max={max}
          variant={full ? "warning" : "accent"}
        />
      )}
    </div>
  );
}

/** The four plans side by side; the current one carries the yellow price tag. */
export function PlanGrid({ current, compact = false }: { current?: Plan | null; compact?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const limit = useLimitText();
  return (
    <div className={cn("grid gap-2", compact ? "grid-cols-2" : "grid-cols-2 lg:grid-cols-4")}>
      {PLANS.map((p) => {
        const isCurrent = current?.id === p.id;
        return (
          <div key={p.id} className={cn("grid content-start gap-2 rounded-lg border bg-card p-4",
            isCurrent && "border-brand-olive/60 bg-brand-pale/60")}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{t(`plans.name_${p.id}`)}</span>
              {isCurrent && <Badge variant="success" label={t("plans.current")} />}
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className={cn("text-2xl leading-none font-semibold tabular-nums",
                isCurrent && "rounded-sm bg-brand-yellow px-2 py-1 text-brand-deep")}>
                ₪{p.priceIls.toLocaleString(locale)}
              </span>
              <span className="text-sm text-muted-foreground">/ {t("plans.month")}</span>
            </div>
            <ul className="grid gap-1.5 text-sm text-muted-foreground">
              <li className="flex items-center gap-1.5"><Check className="size-5 shrink-0 text-primary" strokeWidth={1.5} aria-hidden /> <span className="tabular-nums">{limit(p.stores, "stores")}</span></li>
              <li className="flex items-center gap-1.5"><Check className="size-5 shrink-0 text-primary" strokeWidth={1.5} aria-hidden /> <span className="tabular-nums">{limit(p.employees, "employees")}</span></li>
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
      <div className="grid gap-2 rounded-lg border bg-card p-4">
        <div className="flex items-center gap-2">
          <Sparkles className="size-5 text-primary" strokeWidth={1.5} aria-hidden />
          <span className="text-lg font-semibold">{t("plans.setupTitle")}</span>
        </div>
        <p className="text-sm text-muted-foreground">{t("plans.setupBody")}</p>
        {endsAt && <p className="text-sm">{t("plans.setupUntil")} <b className="font-semibold"><LocalTime iso={endsAt} mode="date" /></b></p>}
      </div>
    );
  }
  const next = PLANS[PLANS.findIndex((p) => p.id === plan.id) + 1];
  return (
    <div className="grid gap-4">
      {testEnded && (
        <Banner
          status="warning"
          title={t("plans.setupEnded")}
          description={endsAt ? <LocalTime iso={endsAt} mode="date" /> : undefined}
        />
      )}
      <div className="grid gap-4 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Crown className="size-5 text-brand-olive" strokeWidth={1.5} aria-hidden />
          {testEnded ? (
            <span className="text-lg font-semibold">{t("plans.baseLimits")}</span>
          ) : (
            <>
              <span className="text-lg font-semibold">{t(`plans.name_${plan.id}`)}</span>
              <span className="text-sm text-muted-foreground tabular-nums">· ₪{plan.priceIls} / {t("plans.month")}</span>
            </>
          )}
        </div>
        <div className="grid gap-3">
          <Usage label={t("plans.openStores")} used={storesUsed} max={plan.stores} />
          <Usage label={t("plans.activeEmployees")} used={employeesUsed} max={plan.employees} />
        </div>
      </div>
      <PlanGrid current={testEnded ? null : plan} />
      <p className="text-xs text-muted-foreground">{t("plans.allFeatures")}</p>
      {(next || testEnded) && (
        <Button asChild size="lg" className="w-full sm:w-auto">
          <a href={upgradeHref(businessName, testEnded ? null : next!.id)}><Mail strokeWidth={1.5} /> {testEnded ? t("plans.choosePlan") : t("plans.upgradePlan")}</a>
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
        <Link href="/plan" onClick={onClose} className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-primary hover:underline">{t("plans.seeAll")}</Link>
        {next && (
          <Button asChild size="lg" className="w-full">
            <a href={upgradeHref(businessName, next.id)}><Mail strokeWidth={1.5} /> {t("plans.upgradeTo", { plan: t(`plans.name_${next.id}`) })}</a>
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
      <Link href="/settings" className="inline-flex min-h-11 w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground">
        <ArrowLeft className="size-5 rtl:rotate-180" strokeWidth={1.5} aria-hidden /> {t("nav.settings")}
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
        {testActive
          ? <Sparkles className="size-5 text-primary" strokeWidth={1.5} aria-hidden />
          : <Crown className="size-5 text-brand-olive" strokeWidth={1.5} aria-hidden />}
        <span className="text-lg font-semibold">
          {testActive ? t("plans.setupTitle") : testEnded ? t("plans.baseLimits") : t(`plans.name_${plan.id}`)}
        </span>
        {!testActive && !testEnded && <span className="text-sm text-muted-foreground tabular-nums">· ₪{plan.priceIls} / {t("plans.month")}</span>}
      </div>
      {testActive && endsAt && <p className="text-sm">{t("plans.setupUntil")} <b className="font-semibold"><LocalTime iso={endsAt} mode="date" /></b></p>}
      {testEnded && <Banner status="warning" title={t("plans.setupEnded")} />}
      {!testActive && (
        <div className="grid gap-3">
          <Usage label={t("plans.openStores")} used={storesUsed} max={plan.stores} />
          <Usage label={t("plans.activeEmployees")} used={employeesUsed} max={plan.employees} />
        </div>
      )}
      <Link href="/plan" className="inline-flex min-h-11 w-fit items-center gap-1 text-sm font-medium text-primary hover:underline">
        {t("plans.viewDetails")} <ChevronRight className="size-5 rtl:rotate-180" strokeWidth={1.5} aria-hidden />
      </Link>
    </div>
  );
}
