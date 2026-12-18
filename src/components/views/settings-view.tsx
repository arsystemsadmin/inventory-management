"use client";

import { CustomTagsCard, StoreTypeCard } from "@/components/settings/store-type-card";
import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { Building2, ChevronRight, Globe, Nfc, ReceiptText, Smartphone, Store, UserRound } from "lucide-react";
import { TextInput } from "@astryxdesign/core/TextInput";
import { InstallCard } from "@/components/pwa/install-prompt";
import { ArSystemsSignature } from "@/components/brand";
import { PlanCard } from "@/components/plan/plan-ui";
import { usePlan } from "@/lib/plan-context";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { LanguageSwitcher } from "@/components/language-switcher";
import { useActiveStore } from "@/lib/active-store";
import { useActions } from "@/lib/actions-context";
import { cn } from "@/lib/utils";
import type { Profile } from "@/lib/types";
import { useT } from "@/i18n/client";

/** Your profile, the store you work in, and app preferences. Same for owners and employees. */
export function SettingsView({
  profile, businessName, signOut,
}: {
  profile: Pick<Profile, "full_name" | "email" | "role" | "default_store_id">;
  businessName: string;
  signOut?: React.ReactNode;
}) {
  const t = useT();
  const actions = useActions();
  const { activeStoreId, stores, setActiveStore } = useActiveStore();
  const isOwner = profile.role === "owner";
  const [name, setName] = useState(profile.full_name);
  const [business, setBusiness] = useState(businessName);
  const [defaultStore, setDefaultStore] = useState(profile.default_store_id ?? "");
  const [pending, startTransition] = useTransition();
  const { plan } = usePlan();

  // Pick up saved values after a refresh.
  useEffect(() => { setName(profile.full_name); setDefaultStore(profile.default_store_id ?? ""); }, [profile.full_name, profile.default_store_id]);
  useEffect(() => { setBusiness(businessName); }, [businessName]);

  const dirty = name.trim() !== profile.full_name || defaultStore !== (profile.default_store_id ?? "")
    || (isOwner && business.trim() !== businessName);
  const missing = !name.trim() || (isOwner && !business.trim());

  const save = () => {
    if (missing) { toast.error(t("form.fillRequired")); return; }
    startTransition(async () => {
      const res = await actions.updateMySettings({
        full_name: name.trim(),
        default_store_id: defaultStore || null,
        ...(isOwner ? { business_name: business.trim() } : {}),
      });
      if (res.ok) toast.success(res.message); else toast.error(res.error);
    });
  };

  const storeName = (id: string) => stores.find((s) => s.id === id)?.name ?? "";

  return (
    <div className="mx-auto grid w-full max-w-2xl gap-4">
      <h1 className="text-2xl font-semibold">{t("nav.settings")}</h1>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><UserRound className="size-5" strokeWidth={1.5} aria-hidden /> {t("settings.profile")}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          <TextInput
            label={`${t("settings.fullName")} *`}
            value={name}
            onChange={(v) => setName(v)}
            autoComplete="name"
            enterKeyHint="done"
            size="lg"
            width="100%"
            status={!name.trim() ? { type: "error", message: t("form.required") } : undefined}
          />
          <div className="grid gap-1.5">
            <Label htmlFor="settings-email">{t("settings.email")}</Label>
            <Input id="settings-email" value={profile.email} readOnly disabled dir="ltr" className="text-end" />
            <p className="text-xs text-muted-foreground">{t("settings.emailNote")}</p>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">{t("settings.role")}</span>
            <Badge variant="secondary">{isOwner ? t("common.owner") : t("common.employee")}</Badge>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Store className="size-5" strokeWidth={1.5} aria-hidden /> {t("settings.stores")}</CardTitle>
          <CardDescription>{t("settings.storesNote")}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {stores.length === 0 ? (
            <p className="text-sm text-muted-foreground">{isOwner ? t("settings.noStoresOwner") : t("settings.noStoresEmployee")}</p>
          ) : (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="settings-active">{t("settings.activeStore")}</Label>
                <NativeSelect id="settings-active" value={activeStoreId} onChange={(e) => setActiveStore(e.target.value)}>
                  {stores.length > 1 && <option value="">{t("common.allStores")}</option>}
                  {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </NativeSelect>
                <p className="text-xs text-muted-foreground">{t("settings.activeStoreNote")}</p>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="settings-default">{t("settings.defaultStore")}</Label>
                <NativeSelect id="settings-default" value={defaultStore} onChange={(e) => setDefaultStore(e.target.value)}>
                  <option value="">{stores.length > 1 ? t("common.allStores") : t("settings.noDefault")}</option>
                  {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </NativeSelect>
                <p className="text-xs text-muted-foreground">{t("settings.defaultStoreNote")}</p>
              </div>
              <div className="grid gap-1.5">
                <span className="text-sm font-medium">{isOwner ? t("settings.allYourStores") : t("settings.storesYouWorkIn")}</span>
                <ul className="flex flex-wrap gap-2">
                  {stores.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        aria-pressed={s.id === activeStoreId}
                        onClick={() => setActiveStore(s.id)}
                        className={cn(
                          "inline-flex min-h-11 items-center rounded-md border px-3 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                          s.id === activeStoreId
                            ? "border-brand-olive/50 bg-brand-yellow font-medium text-brand-deep"
                            : "bg-card hover:bg-muted",
                        )}
                      >
                        <bdi>{s.name}</bdi>
                        {s.id === (profile.default_store_id ?? "") && <span className="ms-1 text-xs opacity-70">· {t("settings.defaultTag")}</span>}
                        {s.status === "closed" && <span className="ms-1 text-xs opacity-70">· {t("settings.closedTag")}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
                {activeStoreId && <p className="text-xs text-muted-foreground">{t("settings.workingIn", { store: storeName(activeStoreId) })}</p>}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {isOwner && <StoreTypeCard />}
      {isOwner && <CustomTagsCard />}

      {isOwner && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Nfc className="size-5" strokeWidth={1.5} aria-hidden /> {t("payments.setupTitle")}</CardTitle>
            <CardDescription>{t("payments.settingsCard")}</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/settings/payments" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline">
              {t("payments.manage")} <ChevronRight className="size-5 rtl:rotate-180" strokeWidth={1.5} aria-hidden />
            </Link>
          </CardContent>
        </Card>
      )}

      {isOwner && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><ReceiptText className="size-5" strokeWidth={1.5} aria-hidden /> {t("receipts.setupTitle")}</CardTitle>
            <CardDescription>{t("receipts.settingsCard")}</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/settings/receipts" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline">
              {t("receipts.manage")} <ChevronRight className="size-5 rtl:rotate-180" strokeWidth={1.5} aria-hidden />
            </Link>
          </CardContent>
        </Card>
      )}

      {isOwner && plan && (
        <Card>
          <CardHeader>
            <CardTitle>{t("plans.title")}</CardTitle>
          </CardHeader>
          <CardContent><PlanCard /></CardContent>
        </Card>
      )}

      {isOwner && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Building2 className="size-5" strokeWidth={1.5} aria-hidden /> {t("settings.business")}</CardTitle>
          </CardHeader>
          <CardContent>
            <TextInput
              label={`${t("settings.businessName")} *`}
              value={business}
              onChange={(v) => setBusiness(v)}
              autoComplete="organization"
              enterKeyHint="done"
              size="lg"
              width="100%"
              status={!business.trim() ? { type: "error", message: t("form.required") } : undefined}
            />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Globe className="size-5" strokeWidth={1.5} aria-hidden /> {t("settings.preferences")}</CardTitle>
        </CardHeader>
        <CardContent className="flex min-h-11 items-center justify-between gap-3">
          <span className="text-sm">{t("common.language")}</span>
          <LanguageSwitcher />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Smartphone className="size-5" strokeWidth={1.5} aria-hidden /> {t("install.cardTitle")}</CardTitle>
        </CardHeader>
        <CardContent><InstallCard /></CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        {signOut}
        <Button size="lg" onClick={save} disabled={pending || !dirty} className="ms-auto min-w-36">
          {pending ? t("common.saving") : t("common.save")}
        </Button>
      </div>
      <ArSystemsSignature label={t("brand.productOf")} className="pt-2 text-center" />
    </div>
  );
}
