"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Banner } from "@astryxdesign/core/Banner";
import { TextInput } from "@astryxdesign/core/TextInput";
import { acceptInvite } from "@/app/actions/invites";
import { safeAction } from "@/lib/safe-call";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useT } from "@/i18n/client";

const safeAccept = safeAction("acceptInvite", acceptInvite);

/** Email/password fields stay left-to-right inside the RTL layout. */
const LTR_FIELD = "[&_input]:[direction:ltr] [&_input]:text-end";

export function JoinForm({ token, businessName, storeNames }: { token: string; businessName: string; storeNames: string[] }) {
  const t = useT();
  const router = useRouter();
  const [f, setF] = useState({ full_name: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ full_name?: string; email?: string; password?: string }>({});
  const [pending, startTransition] = useTransition();

  const set = (k: keyof typeof f, max: number) => (v: string) => {
    setF((s) => ({ ...s, [k]: v.slice(0, max) }));
    setFieldErrors((s) => ({ ...s, [k]: undefined }));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    // Same rules the native required/minLength attributes used to enforce.
    const errs: { full_name?: string; email?: string; password?: string } = {};
    if (!f.full_name.trim()) errs.full_name = t("form.required");
    if (!f.email.trim()) errs.email = t("form.required");
    if (f.password.length < 8) errs.password = t("invites.passwordShort");
    setFieldErrors(errs);
    if (Object.keys(errs).length) return;
    setError(null);
    startTransition(async () => {
      const res = await safeAccept({ token, ...f });
      if (!res.ok) { setError(res.error); return; }
      router.replace("/clock");
      router.refresh();
    });
  };
  const status = (k: keyof typeof f) => (fieldErrors[k] ? { type: "error" as const, message: fieldErrors[k] } : undefined);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">{t("invites.joinHeading", { business: businessName })}</CardTitle>
        <CardDescription>
          {storeNames.length ? t("invites.joinStores", { stores: storeNames.join(", ") }) : t("invites.joinBody")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4">
          {error && <Banner status="error" title={error} />}
          <TextInput
            label={t("invites.yourName")}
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
            label={t("invites.choosePassword")}
            type="password"
            value={f.password}
            onChange={set("password", 72)}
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
          <Button type="submit" size="lg" disabled={pending} className="w-full">{pending ? t("invites.joining") : t("invites.join")}</Button>
        </form>
      </CardContent>
    </Card>
  );
}
