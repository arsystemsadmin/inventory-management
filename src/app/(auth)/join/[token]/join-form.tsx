"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Banner } from "@astryxdesign/core/Banner";
import { Lock, Mail, User } from "lucide-react";
import { acceptInvite } from "@/app/actions/invites";
import { safeAction } from "@/lib/safe-call";
import { Button } from "@/components/ui/button";
import { RuledField } from "@/components/auth/ruled-field";
import { useT } from "@/i18n/client";

const safeAccept = safeAction("acceptInvite", acceptInvite);

export function JoinForm({ token, businessName, storeNames }: { token: string; businessName: string; storeNames: string[] }) {
  const t = useT();
  const router = useRouter();
  const [f, setF] = useState({ full_name: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ full_name?: string; email?: string; password?: string }>({});
  const [pending, startTransition] = useTransition();

  const set = (k: keyof typeof f, max: number) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setF((s) => ({ ...s, [k]: e.target.value.slice(0, max) }));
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

  return (
    <div>
      <h1 className="text-[26px] leading-[1.1] font-semibold tracking-[-0.02em]">{t("invites.joinHeading", { business: businessName })}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {storeNames.length ? t("invites.joinStores", { stores: storeNames.join(", ") }) : t("invites.joinBody")}
      </p>
      <form onSubmit={submit} className="mt-2">
        {error && (
          <div className="mt-4">
            <Banner status="error" title={error} />
          </div>
        )}
        <RuledField
          label={t("invites.yourName")}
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
          label={t("invites.choosePassword")}
          icon={Lock}
          name="password"
          value={f.password}
          onChange={set("password", 72)}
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
        <Button type="submit" size="lg" disabled={pending} className="mt-8 h-[52px] w-full text-base font-semibold transition-transform duration-100 ease-out active:scale-[0.97]">
          {pending ? t("invites.joining") : t("invites.join")}
        </Button>
      </form>
    </div>
  );
}
