"use client";

import { useActionState } from "react";
import { resetPassword } from "@/app/actions/auth";
import { safeAction } from "@/lib/safe-call";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n/client";

const safeResetPassword = safeAction("resetPassword", resetPassword);

export function ResetPasswordForm({ email }: { email: string }) {
  const t = useT();
  const [state, action, pending] = useActionState(safeResetPassword, undefined);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("auth.resetTitle")}</CardTitle>
        {/* U+2068/U+2069 isolate the address so it stays readable inside Hebrew text. */}
        <CardDescription className="break-words">{t("auth.resetNote", { email: `\u2068${email}\u2069` })}</CardDescription>
      </CardHeader>
      <CardContent>
        <form action={action} className="grid gap-4">
          {/* Lets password managers save the new password for the right account. */}
          <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
          <div className="grid gap-2">
            <Label htmlFor="password">{t("auth.newPassword")}</Label>
            <Input id="password" name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={72} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="confirm">{t("auth.repeatPassword")}</Label>
            <Input id="confirm" name="confirm" type="password" autoComplete="new-password" required minLength={8} maxLength={72} />
          </div>
          {state?.error && <p className="text-sm text-destructive" role="alert">{state.error}</p>}
          <Button type="submit" size="lg" disabled={pending}>{pending ? t("auth.savingPassword") : t("auth.savePassword")}</Button>
        </form>
      </CardContent>
    </Card>
  );
}
