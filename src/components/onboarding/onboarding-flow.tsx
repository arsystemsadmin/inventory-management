"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Boxes, Check, LayoutDashboard, Package, Store, Users } from "lucide-react";
import { TextInput } from "@astryxdesign/core/TextInput";
import { ArSystemsSignature } from "@/components/brand";
import { AcceptCardsPrompt } from "@/components/payments/add-terminal-dialog";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import { useT } from "@/i18n/client";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";

/**
 * First sign-in for an owner with no stores: create the first store, then
 * point them at the next steps. The app is locked until a store exists.
 */
export function OnboardingFlow({ ownerName, businessName }: { ownerName: string; businessName: string }) {
  const t = useT();
  const actions = useActions();
  const [pending, startTransition] = useTransition();
  const [storeId, setStoreId] = useState<string | null>(null);
  const [f, setF] = useState({ name: "", type: "popup", address: "", starts_on: "", ends_on: "" });
  const [showErrors, setShowErrors] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF((s) => ({ ...s, [k]: e.target.value }));
  const setText = (k: "name" | "address", max: number) => (v: string) =>
    setF((s) => ({ ...s, [k]: v.slice(0, max) }));
  const nameMissing = !f.name.trim();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (nameMissing) { setShowErrors(true); return; }
    startTransition(async () => {
      const res = await actions.createStore({ ...f });
      if (!res.ok) { toast.error(res.error); return; }
      toast.success(res.message);
      setStoreId(res.data ?? null);
    });
  };

  const step = storeId ? 2 : 1;

  return (
    <main className="relative mx-auto flex min-h-dvh w-full max-w-lg flex-col gap-5 px-4 py-8">
      <LanguageSwitcher className="absolute end-4 top-4 bg-background" />
      <div className="flex items-center gap-2.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-md bg-primary text-white">
          <Boxes className="size-5" strokeWidth={1.5} aria-hidden />
        </span>
        <span className="text-lg font-semibold"><bdi>{businessName}</bdi></span>
      </div>
      <div>
        <h1 className="text-2xl font-semibold">{t("onboarding.welcome", { name: ownerName })}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("onboarding.intro")}</p>
      </div>

      <ol className="grid grid-cols-2 gap-2 text-sm">
        {[1, 2].map((n) => (
          <li key={n} aria-current={step === n ? "step" : undefined}
            className={cn("flex min-h-11 items-center gap-2 rounded-lg border bg-card px-3 py-2",
              step === n ? "border-brand-olive/50 bg-brand-yellow font-medium text-brand-deep"
                : step > n ? "border-primary/30 bg-brand-mint text-primary" : "text-muted-foreground")}>
            <span className={cn("grid size-6 shrink-0 place-items-center rounded-sm text-xs font-semibold tabular-nums",
              step > n ? "bg-primary text-white" : step === n ? "bg-brand-deep text-white" : "bg-muted text-muted-foreground")}>
              {step > n ? <Check className="size-4" strokeWidth={1.5} aria-hidden /> : n}
            </span>
            {t(n === 1 ? "onboarding.step1" : "onboarding.step2")}
          </li>
        ))}
      </ol>

      {step === 1 ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Store className="size-5" strokeWidth={1.5} aria-hidden /> {t("onboarding.createTitle")}</CardTitle>
            <CardDescription>{t("onboarding.createNote")}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="grid gap-4">
              <TextInput
                label={`${t("onboarding.storeName")} *`}
                value={f.name}
                onChange={setText("name", 200)}
                placeholder={t("onboarding.storeNamePlaceholder")}
                hasAutoFocus
                enterKeyHint="next"
                size="lg"
                width="100%"
                status={showErrors && nameMissing ? { type: "error", message: t("form.required") } : undefined}
              />
              <div className="grid gap-1.5">
                <Label htmlFor="o-type">{t("stores.type")}</Label>
                <NativeSelect id="o-type" value={f.type} onChange={set("type")}>
                  <option value="popup">{t("stores.popup")}</option>
                  <option value="permanent">{t("stores.permanent")}</option>
                </NativeSelect>
              </div>
              {f.type === "popup" && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-1.5">
                    <Label htmlFor="o-start">{t("stores.starts")} <span className="font-normal text-muted-foreground">{t("common.optional")}</span></Label>
                    <Input id="o-start" type="date" value={f.starts_on} onChange={set("starts_on")} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="o-end">{t("stores.ends")} <span className="font-normal text-muted-foreground">{t("common.optional")}</span></Label>
                    <Input id="o-end" type="date" value={f.ends_on} onChange={set("ends_on")} />
                  </div>
                </div>
              )}
              <TextInput
                label={`${t("stores.address")} ${t("common.optional")}`}
                value={f.address}
                onChange={setText("address", 300)}
                enterKeyHint="done"
                size="lg"
                width="100%"
              />
              <Button type="submit" size="lg" disabled={pending} className="w-full">{pending ? t("common.saving") : t("onboarding.createButton")}</Button>
            </form>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Check className="size-5 text-primary" strokeWidth={1.5} aria-hidden /> {t("onboarding.doneTitle")}</CardTitle>
            <CardDescription>{t("onboarding.doneNote")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            <Button size="lg" asChild className="w-full"><Link href={`/stores/${storeId}`}><Package strokeWidth={1.5} /> {t("onboarding.addProducts")}</Link></Button>
            <Button size="lg" variant="outline" asChild className="w-full"><Link href="/employees"><Users strokeWidth={1.5} /> {t("onboarding.addEmployees")}</Link></Button>
            {/* Optional, one sheet: take card payments at this store. Hidden where terminals aren't available. */}
            {storeId && <AcceptCardsPrompt storeId={storeId} storeName={f.name.trim()} compact />}
            <Button size="lg" variant="ghost" asChild className="w-full"><Link href="/dashboard"><LayoutDashboard strokeWidth={1.5} /> {t("onboarding.toDashboard")}</Link></Button>
          </CardContent>
        </Card>
      )}
      <ArSystemsSignature label={t("brand.builtBy")} className="mt-auto pt-6 text-center" />
    </main>
  );
}
