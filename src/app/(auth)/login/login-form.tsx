"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Banner } from "@astryxdesign/core/Banner";
import { Lock, Mail } from "lucide-react";
import { login } from "@/app/actions/auth";
import { safeAction } from "@/lib/safe-call";

const safeLogin = safeAction("login", login);
import { Button } from "@/components/ui/button";
import { RuledField } from "@/components/auth/ruled-field";
import type { demoAccounts } from "@/lib/demo/auth";
import { isDemoMode } from "@/lib/mode";
import { useT } from "@/i18n/client";

const safeNext = (n?: string) => (n && n.startsWith("/") && !n.startsWith("//") ? n : "/app");

export function LoginForm({ next, noticeKey }: { next?: string; noticeKey?: "auth.deactivated" | "auth.linkExpired" }) {
  const router = useRouter();
  const t = useT();
  const [state, action, pending] = useActionState(
    async (prev: { error?: string } | undefined, form: FormData) => {
      if (!isDemoMode) return safeLogin(prev, form);
      const { demoLogin } = await import("@/lib/demo/auth");
      const res = await demoLogin(form);
      if (!res.error) router.replace(safeNext(next));
      return res;
    },
    undefined,
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [accounts, setAccounts] = useState<ReturnType<typeof demoAccounts>>([]);
  useEffect(() => { if (isDemoMode) void import("@/lib/demo/auth").then((m) => setAccounts(m.demoAccounts())); }, []);

  // Native inputs keep `required` semantics via this guard, so empty
  // fields say what is missing under the field instead of a browser bubble.
  const guard = (e: React.FormEvent) => {
    const errs: { email?: string; password?: string } = {};
    if (!email.trim()) errs.email = t("form.required");
    if (!password) errs.password = t("form.required");
    setFieldErrors(errs);
    if (Object.keys(errs).length) e.preventDefault();
  };

  return (
    <div>
      <h1 className="text-[26px] leading-[1.1] font-semibold tracking-[-0.02em]">{t("auth.signIn")}</h1>
      <form action={action} onSubmit={guard} className="mt-2">
        <input type="hidden" name="next" value={next ?? "/app"} />
        {state?.error && (
          <div className="mt-4">
            <Banner status="error" title={state.error} />
          </div>
        )}
        {!state?.error && noticeKey && (
          <div className="mt-4">
            <Banner status="warning" title={t(noticeKey)} />
          </div>
        )}
        <RuledField
          label={t("auth.emailOrUsername")}
          icon={Mail}
          type="text"
          name="email"
          value={email}
          onChange={(e) => { setEmail(e.target.value); setFieldErrors((s) => ({ ...s, email: undefined })); }}
          autoComplete="email"
          enterKeyHint="next"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={t("auth.emailOrUsernameHint")}
          ltrValue
          error={fieldErrors.email}
          className="mt-6"
        />
        <RuledField
          label={t("auth.password")}
          icon={Lock}
          name="password"
          value={password}
          onChange={(e) => { setPassword(e.target.value); setFieldErrors((s) => ({ ...s, password: undefined })); }}
          autoComplete="current-password"
          enterKeyHint="go"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          ltrValue
          passwordToggle
          error={fieldErrors.password}
          invalid={Boolean(state?.error)}
          className="mt-6"
        />
        <Button type="submit" size="lg" disabled={pending} className="mt-8 h-[52px] w-full text-base font-semibold transition-transform duration-100 ease-out active:scale-[0.97]">
          {pending ? t("auth.signingIn") : t("auth.signIn")}
        </Button>
        <p className="mt-3 text-center">
          <Link href="/forgot-password" className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            {t("auth.forgotPassword")}
          </Link>
        </p>
        <p className="mt-2 text-center">
          <Link href={next ? `/signup?next=${encodeURIComponent(next)}` : "/signup"} className="inline-flex min-h-11 items-center px-2 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            {t("auth.createAccount")}
          </Link>
        </p>
      </form>
      {isDemoMode && accounts.length > 0 && (
        <section className="mt-8 border-t border-border pt-5">
          <h2 className="text-base font-semibold">{t("auth.accountsHere")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("auth.accountsNote")} <b className="font-semibold text-foreground">password123</b>.
          </p>
          <div className="mt-2 divide-y divide-border">
            {accounts.map((a) => (
              <button key={a.email} type="button" onClick={() => setEmail(a.email)}
                className="flex min-h-12 w-full items-center justify-between gap-2 py-2 text-start text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                <span className="min-w-0">
                  <span className="block truncate font-medium"><bdi>{a.name}</bdi>{!a.active && " (deactivated)"}</span>
                  <span dir="ltr" className="block truncate text-start text-xs text-muted-foreground">{a.email}</span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{a.role === "owner" ? t("common.owner") : t("common.employee")} · <bdi>{a.business}</bdi></span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
