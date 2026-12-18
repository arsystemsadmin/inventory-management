"use client";

import { useActionState, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { TextInput } from "@astryxdesign/core/TextInput";
import { resetPassword } from "@/app/actions/auth";
import { safeAction } from "@/lib/safe-call";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useT } from "@/i18n/client";

const safeResetPassword = safeAction("resetPassword", resetPassword);

/** Password fields stay left-to-right inside the RTL layout. */
const LTR_FIELD = "[&_input]:[direction:ltr] [&_input]:text-end";

export function ResetPasswordForm({ email }: { email: string }) {
  const t = useT();
  const [state, action, pending] = useActionState(safeResetPassword, undefined);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ password?: string; confirm?: string }>({});

  // TextInput has no native required/minLength; guard the same rules the
  // browser used to enforce (matching passwords stays a server check).
  const guard = (e: React.FormEvent) => {
    const errs: { password?: string; confirm?: string } = {};
    if (password.length < 8) errs.password = t("invites.passwordShort");
    if (confirm.length < 8) errs.confirm = t("invites.passwordShort");
    setFieldErrors(errs);
    if (Object.keys(errs).length) e.preventDefault();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">{t("auth.resetTitle")}</CardTitle>
        {/* U+2068/U+2069 isolate the address so it stays readable inside Hebrew text. */}
        <CardDescription className="break-words">{t("auth.resetNote", { email: `\u2068${email}\u2069` })}</CardDescription>
      </CardHeader>
      <CardContent>
        <form action={action} onSubmit={guard} className="grid gap-4">
          {state?.error && <Banner status="error" title={state.error} />}
          {/* Lets password managers save the new password for the right account. */}
          <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
          <TextInput
            label={t("auth.newPassword")}
            type="password"
            htmlName="password"
            value={password}
            onChange={(v) => { setPassword(v.slice(0, 72)); setFieldErrors((s) => ({ ...s, password: undefined })); }}
            autoComplete="new-password"
            enterKeyHint="next"
            autoCapitalize="off"
            hasAutoCorrect={false}
            hasSpellCheck={false}
            description={t("invites.passwordShort")}
            size="lg"
            width="100%"
            containerClassName={LTR_FIELD}
            status={fieldErrors.password ? { type: "error", message: fieldErrors.password } : undefined}
          />
          <TextInput
            label={t("auth.repeatPassword")}
            type="password"
            htmlName="confirm"
            value={confirm}
            onChange={(v) => { setConfirm(v.slice(0, 72)); setFieldErrors((s) => ({ ...s, confirm: undefined })); }}
            autoComplete="new-password"
            enterKeyHint="go"
            autoCapitalize="off"
            hasAutoCorrect={false}
            hasSpellCheck={false}
            size="lg"
            width="100%"
            containerClassName={LTR_FIELD}
            status={fieldErrors.confirm ? { type: "error", message: fieldErrors.confirm } : undefined}
          />
          <Button type="submit" size="lg" disabled={pending} className="w-full">{pending ? t("auth.savingPassword") : t("auth.savePassword")}</Button>
        </form>
      </CardContent>
    </Card>
  );
}
