"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@/components/ui/button";
import { setEmployeePin } from "@/app/actions/auth";
import { useT } from "@/i18n/client";

/** First login with the one-time code: choose a personal PIN (4-6 digits). */
export default function SetPinPage() {
  const t = useT();
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4,6}$/.test(pin)) { setError(t("auth.pinInvalid")); return; }
    if (pin !== again) { setError(t("auth.pinMismatch")); return; }
    startTransition(async () => {
      const res = await setEmployeePin(pin);
      if (res.error) { setError(res.error); return; }
      toast.success(t("auth.pinSet"));
      router.replace("/app");
    });
  };

  const field = (label: string, value: string, set: (v: string) => void) => (
    <label className="grid gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      <input
        inputMode="numeric" pattern="[0-9]*" autoComplete="off" dir="ltr" maxLength={6}
        className="h-14 rounded-xl border bg-card text-center text-2xl font-semibold tracking-[0.4em] tabular-nums"
        value={value}
        onChange={(e) => set(e.target.value.replace(/\D/g, "").slice(0, 6))}
      />
    </label>
  );

  return (
    <div>
      <h1 className="text-[26px] leading-[1.1] font-semibold tracking-[-0.02em]">{t("auth.setPin")}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{t("auth.setPinNote")}</p>
      <form onSubmit={submit} className="mt-6 grid gap-4">
        {error && <Banner status="error" title={error} />}
        {field(t("auth.pin"), pin, setPin)}
        {field(t("auth.pinAgain"), again, setAgain)}
        <Button type="submit" size="lg" className="w-full" disabled={pending}>
          {pending ? t("common.saving") : t("auth.setPin")}
        </Button>
      </form>
    </div>
  );
}
