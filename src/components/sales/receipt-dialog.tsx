"use client";

import { useEffect, useState, useTransition } from "react";
import { Check, Copy, ExternalLink, Loader2, MessageCircle, ReceiptText, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import type { ReceiptInfo } from "@/lib/receipts/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/i18n/client";

const EVENT = "binventory:receipt";

/** Opens the receipt dialog from anywhere (e.g. a sale toast). */
export function openReceipt(detail: { saleRef: string; receipt?: ReceiptInfo | null; totalLabel?: string }) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail }));
}

export const absoluteReceiptUrl = (url: string | null) =>
  !url ? null : url.startsWith("/") && typeof window !== "undefined" ? `${window.location.origin}${url}` : url;

/** Mounted once in the app shell. */
export function ReceiptHost() {
  const [state, setState] = useState<{ saleRef: string; receipt?: ReceiptInfo | null; totalLabel?: string } | null>(null);
  useEffect(() => {
    const on = (e: Event) => setState((e as CustomEvent).detail);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return <ReceiptDialog state={state} onClose={() => setState(null)} />;
}

function ReceiptDialog({ state, onClose }: {
  state: { saleRef: string; receipt?: ReceiptInfo | null; totalLabel?: string } | null; onClose: () => void;
}) {
  const t = useT();
  const actions = useActions();
  const [receipt, setReceipt] = useState<ReceiptInfo | null>(null);
  const [customer, setCustomer] = useState({ name: "", email: "", phone: "" });
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    setReceipt(state?.receipt ?? null);
    setCustomer({ name: "", email: "", phone: "" });
    setCopied(false);
  }, [state]);

  if (!state) return null;
  const issued = receipt?.status === "issued";
  const url = absoluteReceiptUrl(receipt?.url ?? null);

  const issue = () => startTransition(async () => {
    const res = await actions.issueReceiptFor({ saleRef: state.saleRef, customer, retry: true });
    if (!res.ok) { toast.error(res.error); return; }
    setReceipt(res.data!);
    toast.success(t("receipts.issued", { number: res.data!.number ?? "" }));
  });

  const copy = async () => {
    if (!url) return;
    try { await navigator.clipboard.writeText(url); setCopied(true); } catch { toast.error(t("receipts.copyFailed")); }
  };
  const phoneDigits = customer.phone.replace(/\D/g, "").replace(/^0/, "972");
  const waText = encodeURIComponent(`${t("receipts.shareText")} ${url ?? ""}`);
  const waHref = `https://wa.me/${phoneDigits}?text=${waText}`;
  const smsHref = `sms:${customer.phone}?&body=${waText}`;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ReceiptText className="size-5" strokeWidth={1.5} aria-hidden /> {t("receipts.title")}</DialogTitle>
          <DialogDescription>
            {issued
              ? t("receipts.issuedNumber", { number: receipt?.number ?? "" })
              : receipt?.status === "failed" ? t("receipts.failed", { reason: receipt.error ?? "" }) : t("receipts.notIssuedYet")}
            {state.totalLabel ? <span className="tabular-nums"> · {state.totalLabel}</span> : null}
          </DialogDescription>
        </DialogHeader>

        {!issued && (
          <div className="grid gap-3">
            <p className="text-sm text-muted-foreground">{t("receipts.customerOptional")}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-1">
                <Label htmlFor="rc-name">{t("receipts.customerName")}</Label>
                <Input id="rc-name" value={customer.name} maxLength={120} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="rc-email">{t("receipts.customerEmail")}</Label>
                <Input id="rc-email" type="email" dir="ltr" value={customer.email} maxLength={200} onChange={(e) => setCustomer({ ...customer, email: e.target.value })} />
              </div>
            </div>
            <div aria-busy={pending || undefined}>
              <Button size="lg" className="w-full" disabled={pending} onClick={issue}>
                {pending
                  ? <Loader2 className="size-5 animate-spin" strokeWidth={1.5} aria-hidden />
                  : receipt?.status === "failed" ? <RotateCw className="size-5" strokeWidth={1.5} aria-hidden /> : <ReceiptText className="size-5" strokeWidth={1.5} aria-hidden />}
                {receipt?.status === "failed" ? t("receipts.tryAgain") : t("receipts.issue")}
              </Button>
            </div>
          </div>
        )}

        {issued && url && (
          <div className="grid gap-3">
            <div className="grid gap-1">
              <Label htmlFor="rc-phone">{t("receipts.sendToPhone")}</Label>
              <Input id="rc-phone" type="tel" dir="ltr" inputMode="tel" placeholder="05X-XXXXXXX" value={customer.phone}
                onChange={(e) => setCustomer({ ...customer, phone: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button asChild size="lg" className="bg-[#25D366] text-white hover:bg-[#1ebe5b]">
                <a href={waHref} target="_blank" rel="noreferrer"><MessageCircle className="size-5" strokeWidth={1.5} aria-hidden /> WhatsApp</a>
              </Button>
              <Button asChild size="lg" variant="outline" disabled={!customer.phone}>
                <a href={smsHref}>SMS</a>
              </Button>
              <Button size="lg" variant="outline" onClick={copy}>
                {copied ? <Check className="size-5" strokeWidth={1.5} aria-hidden /> : <Copy className="size-5" strokeWidth={1.5} aria-hidden />} {copied ? t("receipts.copied") : t("receipts.copyLink")}
              </Button>
              <Button asChild size="lg" variant="outline">
                <a href={url} target="_blank" rel="noreferrer"><ExternalLink className="size-5" strokeWidth={1.5} aria-hidden /> {t("receipts.open")}</a>
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Small button on a sales row. */
export function ReceiptButton({ saleRef, receipt, totalLabel }: { saleRef: string; receipt?: ReceiptInfo | null; totalLabel?: string }) {
  const t = useT();
  const tone = receipt?.status === "issued" ? "text-primary" : receipt?.status === "failed" ? "text-destructive" : "text-muted-foreground";
  return (
    <Button size="icon" variant="ghost" className={tone} aria-label={t("receipts.title")} title={t("receipts.title")}
      onClick={() => openReceipt({ saleRef, receipt, totalLabel })}>
      <ReceiptText className="size-5" strokeWidth={1.5} aria-hidden />
    </Button>
  );
}
