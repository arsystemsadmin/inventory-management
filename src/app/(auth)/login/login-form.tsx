"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Banner } from "@astryxdesign/core/Banner";
import { TextInput } from "@astryxdesign/core/TextInput";
import { login } from "@/app/actions/auth";
import { safeAction } from "@/lib/safe-call";

const safeLogin = safeAction("login", login);
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { demoAccounts, demoLogin } from "@/lib/demo/auth";
import { isDemoMode } from "@/lib/mode";
import { useT } from "@/i18n/client";

const safeNext = (n?: string) => (n && n.startsWith("/") && !n.startsWith("//") ? n : "/app");

/** Email/password fields stay left-to-right inside the RTL layout. */
const LTR_FIELD = "[&_input]:[direction:ltr] [&_input]:text-end";

export function LoginForm({ next, notice }: { next?: string; notice?: string }) {
  const router = useRouter();
  const t = useT();
  const [state, action, pending] = useActionState(
    async (prev: { error?: string } | undefined, form: FormData) => {
      if (!isDemoMode) return safeLogin(prev, form);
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
  useEffect(() => { if (isDemoMode) setAccounts(demoAccounts()); }, []);

  // TextInput has no native `required`; guard empty fields the way the
  // browser bubble used to, and say what is missing under the field.
  const guard = (e: React.FormEvent) => {
    const errs: { email?: string; password?: string } = {};
    if (!email.trim()) errs.email = t("form.required");
    if (!password) errs.password = t("form.required");
    setFieldErrors(errs);
    if (Object.keys(errs).length) e.preventDefault();
  };

  return (
    <div className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-xl">{t("auth.signIn")}</CardTitle>
          <CardDescription>{t("auth.signInNote")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form action={action} onSubmit={guard} className="grid gap-4">
            <input type="hidden" name="next" value={next ?? "/app"} />
            {state?.error && <Banner status="error" title={state.error} />}
            {!state?.error && notice && <Banner status="warning" title={notice} />}
            <TextInput
              label={t("auth.email")}
              type="email"
              htmlName="email"
              value={email}
              onChange={(v) => { setEmail(v); setFieldErrors((s) => ({ ...s, email: undefined })); }}
              autoComplete="email"
              enterKeyHint="next"
              autoCapitalize="off"
              hasAutoCorrect={false}
              hasSpellCheck={false}
              size="lg"
              width="100%"
              containerClassName={LTR_FIELD}
              status={fieldErrors.email ? { type: "error", message: fieldErrors.email } : undefined}
            />
            <TextInput
              label={t("auth.password")}
              type="password"
              htmlName="password"
              value={password}
              onChange={(v) => { setPassword(v); setFieldErrors((s) => ({ ...s, password: undefined })); }}
              autoComplete="current-password"
              enterKeyHint="go"
              autoCapitalize="off"
              hasAutoCorrect={false}
              hasSpellCheck={false}
              size="lg"
              width="100%"
              containerClassName={LTR_FIELD}
              status={fieldErrors.password ? { type: "error", message: fieldErrors.password } : undefined}
            />
            <Button type="submit" size="lg" disabled={pending} className="w-full">{pending ? t("auth.signingIn") : t("auth.signIn")}</Button>
            <p className="text-center text-sm text-muted-foreground">
              {t("auth.newBusiness")} <Link href="/signup" className="font-medium text-primary underline underline-offset-4">{t("auth.createAccount")}</Link>
            </p>
          </form>
        </CardContent>
      </Card>
      {isDemoMode && accounts.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("auth.accountsHere")}</CardTitle>
            <CardDescription>{t("auth.accountsNote")} <b className="font-semibold text-foreground">password123</b>.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-1 px-2">
            {accounts.map((a) => (
              <button key={a.email} type="button" onClick={() => setEmail(a.email)}
                className="flex min-h-11 items-center justify-between gap-2 rounded-md px-2 text-start text-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                <span className="min-w-0">
                  <span className="block truncate font-medium"><bdi>{a.name}</bdi>{!a.active && " (deactivated)"}</span>
                  <span dir="ltr" className="block truncate text-start text-xs text-muted-foreground">{a.email}</span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{a.role === "owner" ? t("common.owner") : t("common.employee")} · <bdi>{a.business}</bdi></span>
              </button>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
