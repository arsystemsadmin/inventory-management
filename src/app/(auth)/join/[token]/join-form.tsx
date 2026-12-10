"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { acceptInvite } from "@/app/actions/invites";
import { safeAction } from "@/lib/safe-call";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n/client";

const safeAccept = safeAction("acceptInvite", acceptInvite);

export function JoinForm({ token, businessName, storeNames }: { token: string; businessName: string; storeNames: string[] }) {
  const t = useT();
  const router = useRouter();
  const [f, setF] = useState({ full_name: "", email: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await safeAccept({ token, ...f });
      if (!res.ok) { setError(res.error); return; }
      router.replace("/clock");
      router.refresh();
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("invites.joinHeading", { business: businessName })}</CardTitle>
        <CardDescription>
          {storeNames.length ? t("invites.joinStores", { stores: storeNames.join(", ") }) : t("invites.joinBody")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="j-name">{t("invites.yourName")}</Label>
            <Input id="j-name" autoComplete="name" required maxLength={200} value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="j-email">{t("auth.email")}</Label>
            <Input id="j-email" type="email" dir="ltr" autoComplete="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="j-pass">{t("invites.choosePassword")}</Label>
            <Input id="j-pass" type="password" autoComplete="new-password" required minLength={8} maxLength={72}
              value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
            <p className="text-xs text-muted-foreground">{t("invites.passwordShort")}</p>
          </div>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <Button type="submit" size="lg" disabled={pending}>{pending ? t("invites.joining") : t("invites.join")}</Button>
        </form>
      </CardContent>
    </Card>
  );
}
