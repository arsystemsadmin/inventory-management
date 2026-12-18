"use client";

import { useActionState, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Lock } from "lucide-react";
import { resetPassword } from "@/app/actions/auth";
import { safeAction } from "@/lib/safe-call";
import { Button } from "@/components/ui/button";
import { RuledField } from "@/components/auth/ruled-field";
import { useT } from "@/i18n/client";

const safeResetPassword = safeAction("resetPassword", resetPassword);

export function ResetPasswordForm({ email }: { email: string }) {
  const t = useT();
  const [state, action, pending] = useActionState(safeResetPassword, undefined);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ password?: string; confirm?: string }>({});

  // Same rules the native required/minLength attributes used to enforce
  // (matching passwords stays a server check).
  const guard = (e: React.FormEvent) => {
    const errs: { password?: string; confirm?: string } = {};
    if (password.length < 8) errs.password = t("invites.passwordShort");
    if (confirm.length < 8) errs.confirm = t("invites.passwordShort");
    setFieldErrors(errs);
    if (Object.keys(errs).length) e.preventDefault();
  };

  return (
    <div>
      <h1 className="text-[26px] leading-[1.1] font-semibold tracking-[-0.02em]">{t("auth.resetTitle")}</h1>
      {/* U+2068/U+2069 isolate the address so it stays readable inside Hebrew text. */}
      <p className="mt-1 text-sm break-words text-muted-foreground">{t("auth.resetNote", { email: `\u2068${email}\u2069` })}</p>
      <form action={action} onSubmit={guard} className="mt-2">
        {state?.error && (
          <div className="mt-4">
            <Banner status="error" title={state.error} />
          </div>
        )}
        {/* Lets password managers save the new password for the right account. */}
        <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
        <RuledField
          label={t("auth.newPassword")}
          icon={Lock}
          name="password"
          value={password}
          onChange={(e) => { setPassword(e.target.value.slice(0, 72)); setFieldErrors((s) => ({ ...s, password: undefined })); }}
          autoComplete="new-password"
          enterKeyHint="next"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          ltrValue
          passwordToggle
          hint={t("invites.passwordShort")}
          error={fieldErrors.password}
          className="mt-6"
        />
        <RuledField
          label={t("auth.repeatPassword")}
          icon={Lock}
          name="confirm"
          value={confirm}
          onChange={(e) => { setConfirm(e.target.value.slice(0, 72)); setFieldErrors((s) => ({ ...s, confirm: undefined })); }}
          autoComplete="new-password"
          enterKeyHint="go"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          ltrValue
          passwordToggle
          error={fieldErrors.confirm}
          className="mt-6"
        />
        <Button type="submit" size="lg" disabled={pending} className="mt-8 h-[52px] w-full text-base font-semibold transition-transform duration-100 ease-out active:scale-[0.97]">
          {pending ? t("auth.savingPassword") : t("auth.savePassword")}
        </Button>
      </form>
    </div>
  );
}
