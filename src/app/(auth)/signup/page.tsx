"use client";

import { Suspense, useActionState, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { planById } from "@/lib/plans";
import { Banner } from "@astryxdesign/core/Banner";
import { Building2, Lock, Mail, User } from "lucide-react";
import { signup } from "@/app/actions/auth";
import { safeAction } from "@/lib/safe-call";

const safeSignup = safeAction("signup", signup);
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { RuledField } from "@/components/auth/ruled-field";
import { isDemoMode } from "@/lib/mode";
import { useT } from "@/i18n/client";

type Fields = { business_name: string; full_name: string; email: string; password: string };

function ChosenPlan() {
  const t = useT();
  const plan = planById(useSearchParams().get("plan"));
  if (!plan || plan.id === "test") return null;
  const limits = [
    plan.stores === null ? t("plans.unlimitedStalls") : t("plans.stalls", { count: plan.stores }),
    plan.employees === null ? t("plans.unlimitedStaff") : t("plans.staff", { count: plan.employees }),
  ].join(" · ");
  return (
    <p className="mt-3 rounded-lg border border-brand-olive/40 bg-brand-pale px-4 py-3 text-sm">
      <span className="font-semibold">{t("auth.yourPlan")}: {t(`plans.name_${plan.id}`)}</span>
      <span className="tnum"> · ₪{plan.priceIls} / {t("plans.month")}</span>
      <span className="block text-muted-foreground">{limits}</span>
      <span className="mt-1 block text-muted-foreground">{t("auth.foundingEcho")}</span>
    </p>
  );
}

export default function SignupPage() {
  const router = useRouter();
  const t = useT();
  const [state, action, pending] = useActionState(
    async (prev: { error?: string; message?: string } | undefined, form: FormData): Promise<{ error?: string; message?: string } | undefined> => {
      if (!isDemoMode) return safeSignup(prev, form);
      const { demoSignup } = await import("@/lib/demo/auth");
      const res = await demoSignup(form);
      if (!res.error) router.replace("/app");
      return res;
    },
    undefined,
  );
  const [f, setF] = useState<Fields>({ business_name: "", full_name: "", email: "", password: "" });
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof Fields, string>>>({});
  const set = (k: keyof Fields, max: number) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setF((s) => ({ ...s, [k]: e.target.value.slice(0, max) }));
    setFieldErrors((s) => ({ ...s, [k]: undefined }));
  };

  // Same rules the native required/minLength attributes used to enforce,
  // with the message under the field.
  const guard = (e: React.FormEvent) => {
    const errs: Partial<Record<keyof Fields, string>> = {};
    if (!f.business_name.trim()) errs.business_name = t("form.required");
    if (!f.full_name.trim()) errs.full_name = t("form.required");
    if (!f.email.trim()) errs.email = t("form.required");
    if (f.password.length < 8) errs.password = t("invites.passwordShort");
    setFieldErrors(errs);
    if (Object.keys(errs).length) e.preventDefault();
  };

  return (
    <div>
      <h1 className="text-[26px] leading-[1.1] font-semibold tracking-[-0.02em]">{t("auth.createBusiness")}</h1>
      <Suspense fallback={null}>
        <ChosenPlan />
      </Suspense>
      <form action={action} onSubmit={guard} className="mt-2">
        {state?.error && (
          <div className="mt-4">
            <Banner status="error" title={state.error} />
          </div>
        )}
        {state?.message && (
          <div className="mt-4">
            <Banner status="success" title={state.message} />
          </div>
        )}
        <RuledField
          label={t("auth.businessName")}
          icon={Building2}
          name="business_name"
          value={f.business_name}
          onChange={set("business_name", 200)}
          autoComplete="organization"
          enterKeyHint="next"
          error={fieldErrors.business_name}
          className="mt-6"
        />
        <RuledField
          label={t("auth.yourName")}
          icon={User}
          name="full_name"
          value={f.full_name}
          onChange={set("full_name", 200)}
          autoComplete="name"
          enterKeyHint="next"
          error={fieldErrors.full_name}
          className="mt-6"
        />
        <RuledField
          label={t("auth.email")}
          icon={Mail}
          type="email"
          name="email"
          value={f.email}
          onChange={set("email", 200)}
          autoComplete="email"
          enterKeyHint="next"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="you@business.com"
          ltrValue
          error={fieldErrors.email}
          className="mt-6"
        />
        <RuledField
          label={t("auth.password")}
          icon={Lock}
          name="password"
          value={f.password}
          onChange={set("password", 200)}
          autoComplete="new-password"
          enterKeyHint="go"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          ltrValue
          passwordToggle
          hint={t("invites.passwordShort")}
          error={fieldErrors.password}
          className="mt-6"
        />
        {isDemoMode && (
          <label className="mt-6 flex min-h-11 items-start gap-3 text-sm">
            <Checkbox name="sample" defaultChecked className="mt-0.5" />
            <span>
              <span className="font-medium">{t("auth.loadSample")}</span>
              <span className="block text-muted-foreground">{t("auth.loadSampleNote")}</span>
            </span>
          </label>
        )}
        <Button type="submit" size="lg" disabled={pending} className="mt-8 h-[52px] w-full text-base font-semibold transition-transform duration-100 ease-out active:scale-[0.97]">
          {pending ? t("auth.creating") : t("auth.createAccount")}
        </Button>
        <p className="mt-2 text-center">
          <Link href="/login" className="inline-flex min-h-11 items-center px-2 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            {t("auth.signIn")}
          </Link>
        </p>
      </form>
    </div>
  );
}
