"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { Banner } from "@astryxdesign/core/Banner";
import { Mail } from "lucide-react";
import { requestPasswordReset } from "@/app/actions/auth";
import { safeAction } from "@/lib/safe-call";
import { Button } from "@/components/ui/button";
import { RuledField } from "@/components/auth/ruled-field";
import { isDemoMode } from "@/lib/mode";
import { useT } from "@/i18n/client";

const safeRequest = safeAction("requestPasswordReset", requestPasswordReset);

export function ForgotPasswordForm() {
  const t = useT();
  const [state, action, pending] = useActionState(
    async (prev: { error?: string; message?: string } | undefined, form: FormData) => {
      // Demo accounts live in this browser only; there is no email to send.
      if (isDemoMode) return { message: `${t("auth.accountsNote")} password123.` };
      return safeRequest(prev, form);
    },
    undefined,
  );
  const [email, setEmail] = useState("");
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);

  const guard = (e: React.FormEvent) => {
    if (!email.trim()) {
      setFieldError(t("form.required"));
      e.preventDefault();
    }
  };

  return (
    <div>
      <h1 className="text-[26px] leading-[1.1] font-semibold tracking-[-0.02em]">{t("auth.forgotTitle")}</h1>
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
          label={t("auth.email")}
          icon={Mail}
          type="email"
          name="email"
          value={email}
          onChange={(e) => { setEmail(e.target.value); setFieldError(undefined); }}
          autoComplete="email"
          enterKeyHint="go"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="you@business.com"
          ltrValue
          error={fieldError}
          className="mt-6"
        />
        <Button type="submit" size="lg" disabled={pending} className="mt-8 h-[52px] w-full text-base font-semibold transition-transform duration-100 ease-out active:scale-[0.97]">
          {pending ? t("auth.sendingReset") : t("auth.sendResetLink")}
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
