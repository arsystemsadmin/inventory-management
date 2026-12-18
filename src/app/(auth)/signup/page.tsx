"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Banner } from "@astryxdesign/core/Banner";
import { TextInput } from "@astryxdesign/core/TextInput";
import { signup } from "@/app/actions/auth";
import { safeAction } from "@/lib/safe-call";

const safeSignup = safeAction("signup", signup);
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { demoSignup } from "@/lib/demo/auth";
import { isDemoMode } from "@/lib/mode";
import { useT } from "@/i18n/client";

/** Email/password fields stay left-to-right inside the RTL layout. */
const LTR_FIELD = "[&_input]:[direction:ltr] [&_input]:text-end";

type Fields = { business_name: string; full_name: string; email: string; password: string };

export default function SignupPage() {
  const router = useRouter();
  const t = useT();
  const [state, action, pending] = useActionState(
    async (prev: { error?: string; message?: string } | undefined, form: FormData): Promise<{ error?: string; message?: string } | undefined> => {
      if (!isDemoMode) return safeSignup(prev, form);
      const res = await demoSignup(form);
      if (!res.error) router.replace("/app");
      return res;
    },
    undefined,
  );
  const [f, setF] = useState<Fields>({ business_name: "", full_name: "", email: "", password: "" });
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof Fields, string>>>({});
  const set = (k: keyof Fields, max: number) => (v: string) => {
    setF((s) => ({ ...s, [k]: v.slice(0, max) }));
    setFieldErrors((s) => ({ ...s, [k]: undefined }));
  };

  // TextInput has no native required/minLength; guard the same rules the
  // browser used to enforce, with the message under the field.
  const guard = (e: React.FormEvent) => {
    const errs: Partial<Record<keyof Fields, string>> = {};
    if (!f.business_name.trim()) errs.business_name = t("form.required");
    if (!f.full_name.trim()) errs.full_name = t("form.required");
    if (!f.email.trim()) errs.email = t("form.required");
    if (f.password.length < 8) errs.password = t("invites.passwordShort");
    setFieldErrors(errs);
    if (Object.keys(errs).length) e.preventDefault();
  };
  const status = (k: keyof Fields) => (fieldErrors[k] ? { type: "error" as const, message: fieldErrors[k] } : undefined);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">{t("auth.createBusiness")}</CardTitle>
        <CardDescription>{t("auth.createBusinessNote")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form action={action} onSubmit={guard} className="grid gap-4">
          {state?.error && <Banner status="error" title={state.error} />}
          {state?.message && <Banner status="success" title={state.message} />}
          <TextInput
            label={t("auth.businessName")}
            htmlName="business_name"
            value={f.business_name}
            onChange={set("business_name", 200)}
            autoComplete="organization"
            enterKeyHint="next"
            size="lg"
            width="100%"
            status={status("business_name")}
          />
          <TextInput
            label={t("auth.yourName")}
            htmlName="full_name"
            value={f.full_name}
            onChange={set("full_name", 200)}
            autoComplete="name"
            enterKeyHint="next"
            size="lg"
            width="100%"
            status={status("full_name")}
          />
          <TextInput
            label={t("auth.email")}
            type="email"
            htmlName="email"
            value={f.email}
            onChange={set("email", 200)}
            autoComplete="email"
            enterKeyHint="next"
            autoCapitalize="off"
            hasAutoCorrect={false}
            hasSpellCheck={false}
            size="lg"
            width="100%"
            containerClassName={LTR_FIELD}
            status={status("email")}
          />
          <TextInput
            label={t("auth.password")}
            type="password"
            htmlName="password"
            value={f.password}
            onChange={set("password", 200)}
            autoComplete="new-password"
            enterKeyHint="go"
            autoCapitalize="off"
            hasAutoCorrect={false}
            hasSpellCheck={false}
            description={t("invites.passwordShort")}
            size="lg"
            width="100%"
            containerClassName={LTR_FIELD}
            status={status("password")}
          />
          {isDemoMode && (
            <label className="flex min-h-11 items-start gap-3 rounded-lg border bg-card p-3 text-sm">
              <Checkbox name="sample" defaultChecked className="mt-0.5" />
              <span>
                <span className="font-medium">{t("auth.loadSample")}</span>
                <span className="block text-muted-foreground">{t("auth.loadSampleNote")}</span>
              </span>
            </label>
          )}
          <Button type="submit" size="lg" disabled={pending} className="w-full">{pending ? t("auth.creating") : t("auth.createAccount")}</Button>
          <p className="text-center text-sm text-muted-foreground">
            {t("auth.haveAccount")} <Link href="/login" className="font-medium text-primary underline underline-offset-4">{t("auth.signIn")}</Link>
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
