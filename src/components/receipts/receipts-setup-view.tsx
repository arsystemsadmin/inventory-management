"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, ExternalLink, FileText, KeyRound, ReceiptText } from "lucide-react";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import type { ReceiptProvider, ReceiptSettingsView } from "@/lib/receipts/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";

const EMPTY: ReceiptSettingsView = {
  provider: "none", auto_issue: true, doc_type: 320, lang: "he", morning_sandbox: false, morning_key_id: "", has_secret: false, details: {},
};

export function ReceiptsSetupView({ demo }: { demo: boolean }) {
  const t = useT();
  const actions = useActions();
  const [s, setS] = useState<ReceiptSettingsView>(EMPTY);
  const [secret, setSecret] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [pending, startTransition] = useTransition();
  const [testing, startTest] = useTransition();

  useEffect(() => {
    if (demo) { setLoaded(true); return; }
    actions.getReceiptSettings().then((r) => {
      if (r.ok && r.data) setS(r.data); else if (!r.ok) toast.error(r.error);
      setLoaded(true);
    });
  }, [actions, demo]);

  const set = <K extends keyof ReceiptSettingsView>(k: K, v: ReceiptSettingsView[K]) => setS((p) => ({ ...p, [k]: v }));
  const setDetail = (k: keyof ReceiptSettingsView["details"], v: string) => setS((p) => ({ ...p, details: { ...p.details, [k]: v } }));

  const save = () => startTransition(async () => {
    const res = await actions.saveReceiptSettings({ ...s, morning_secret: secret });
    if (res.ok) { toast.success(res.message); if (secret) { setS((p) => ({ ...p, has_secret: true })); setSecret(""); } }
    else toast.error(res.error);
  });
  const test = () => startTest(async () => {
    const res = await actions.testMorning({ keyId: s.morning_key_id, secret, sandbox: s.morning_sandbox });
    if (res.ok) toast.success(res.message); else toast.error(res.error);
  });

  const choices: { id: ReceiptProvider; title: string; body: string; icon: React.ReactNode }[] = [
    { id: "morning", title: t("receipts.morning"), body: t("receipts.morningBody"), icon: <ReceiptText className="size-5" /> },
    { id: "builtin", title: t("receipts.builtin"), body: t("receipts.builtinBody"), icon: <FileText className="size-5" /> },
    { id: "none", title: t("receipts.none"), body: t("receipts.noneBody"), icon: <span className="size-5" /> },
  ];

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Link href="/settings" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
        <ArrowLeft className="size-4 rtl:rotate-180" /> {t("nav.settings")}
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">{t("receipts.setupTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("receipts.setupIntro")}</p>
      </div>
      {demo && <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{t("receipts.notInDemo")}</p>}

      <Card>
        <CardHeader><CardTitle>{t("receipts.howTitle")}</CardTitle></CardHeader>
        <CardContent className="grid gap-2">
          {choices.map((c) => (
            <button key={c.id} type="button" disabled={!loaded || demo} onClick={() => set("provider", c.id)}
              className={cn("flex items-start gap-3 rounded-lg border p-3 text-start transition",
                s.provider === c.id ? "border-emerald-600 bg-emerald-50 ring-1 ring-emerald-600" : "hover:bg-muted")}>
              <span className="mt-0.5 text-emerald-700">{c.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{c.title}</span>
                <span className="block text-sm text-muted-foreground">{c.body}</span>
              </span>
              {s.provider === c.id && <CheckCircle2 className="size-5 text-emerald-600" />}
            </button>
          ))}
        </CardContent>
      </Card>

      {s.provider === "morning" && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><KeyRound className="size-4" /> {t("receipts.morningKeyTitle")}</CardTitle>
            <CardDescription>{t("receipts.morningKeyHelp")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="mk-id">{t("receipts.keyId")}</Label>
              <Input id="mk-id" dir="ltr" autoComplete="off" value={s.morning_key_id} onChange={(e) => set("morning_key_id", e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="mk-secret">{t("receipts.keySecret")}</Label>
              <Input id="mk-secret" dir="ltr" type="password" autoComplete="new-password" value={secret}
                placeholder={s.has_secret ? t("receipts.secretSaved") : ""} onChange={(e) => setSecret(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>{t("receipts.docType")}</Label>
              <div className="grid grid-cols-2 gap-2">
                {([320, 400] as const).map((d) => (
                  <Button key={d} type="button" variant={s.doc_type === d ? "default" : "outline"} onClick={() => set("doc_type", d)}>
                    {d === 320 ? t("receipts.doc320") : t("receipts.doc400")}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{t("receipts.docTypeHelp")}</p>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={s.morning_sandbox} onCheckedChange={(v) => set("morning_sandbox", v === true)} />
              {t("receipts.sandbox")}
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={testing || !s.morning_key_id} onClick={test}>{t("receipts.test")}</Button>
              <a href="https://app.greeninvoice.co.il/settings/developers/api" target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-1 self-center text-sm text-emerald-700 hover:underline">
                {t("receipts.whereKey")} <ExternalLink className="size-3.5" />
              </a>
            </div>
          </CardContent>
        </Card>
      )}

      {s.provider === "builtin" && (
        <Card>
          <CardHeader>
            <CardTitle>{t("receipts.detailsTitle")}</CardTitle>
            <CardDescription>{t("receipts.builtinNote")}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            {(["legal_name", "tax_id", "address", "phone"] as const).map((k) => (
              <div key={k} className="space-y-1">
                <Label htmlFor={`d-${k}`}>{t(`receipts.field.${k}`)}</Label>
                <Input id={`d-${k}`} value={s.details[k] ?? ""} maxLength={k === "address" ? 300 : 200} onChange={(e) => setDetail(k, e.target.value)} />
              </div>
            ))}
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="d-footer">{t("receipts.field.footer")}</Label>
              <Textarea id="d-footer" value={s.details.footer ?? ""} maxLength={500} onChange={(e) => setDetail("footer", e.target.value)} />
            </div>
          </CardContent>
        </Card>
      )}

      {s.provider !== "none" && (
        <Card>
          <CardContent className="space-y-3 pt-6">
            <label className="flex items-start gap-2 text-sm">
              <Checkbox className="mt-0.5" checked={s.auto_issue} onCheckedChange={(v) => set("auto_issue", v === true)} />
              <span><span className="font-medium">{t("receipts.auto")}</span><br /><span className="text-muted-foreground">{t("receipts.autoHelp")}</span></span>
            </label>
            <div className="flex items-center gap-3 text-sm">
              <span>{t("receipts.lang")}</span>
              {(["he", "en"] as const).map((l) => (
                <Button key={l} size="sm" type="button" variant={s.lang === l ? "default" : "outline"} onClick={() => set("lang", l)}>
                  {l === "he" ? "עברית" : "English"}
                </Button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Button size="lg" className="w-full" disabled={pending || !loaded || demo} onClick={save}>{t("common.save")}</Button>
    </div>
  );
}
