"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, Nfc, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useActions } from "@/lib/actions-context";
import { formatMoney } from "@/lib/format";
import type { PaymentRequestStatus } from "@/lib/payments/types";
import { useT } from "@/i18n/client";

/**
 * "Waiting for card…" while a terminal handles a payment request. Checks the
 * request every second and a half; approved -> onApproved (the sale is already
 * recorded by the server), anything else -> a clear message with what to do.
 */
export function TerminalWait({ requestId, amountCents, terminalName, onApproved, onBack }: {
  requestId: string; amountCents: number; terminalName: string;
  onApproved: () => void;
  /** Back to the sheet (to retry or pick another payment method). */
  onBack: () => void;
}) {
  const t = useT();
  const actions = useActions();
  const [status, setStatus] = useState<PaymentRequestStatus>("pending");
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    if (status !== "pending") return;
    let live = true;
    const tick = async () => {
      const r = await actions.getPaymentRequest(requestId);
      if (!live || !r.ok || !r.data) return;
      if (r.data.status !== "pending") {
        setStatus(r.data.status);
        setError(r.data.error);
        if (r.data.status === "approved") onApproved();
      }
    };
    const id = setInterval(tick, 1500);
    void tick();
    return () => { live = false; clearInterval(id); };
  }, [requestId, status, actions, onApproved]);

  const cancel = async () => {
    setCancelling(true);
    await actions.cancelPaymentRequest(requestId);
    setCancelling(false);
    onBack();
  };

  if (status === "approved") {
    return (
      <div className="grid place-items-center gap-2 py-8 text-center">
        <CheckCircle2 className="size-12 text-emerald-600" />
        <div className="text-lg font-semibold">{t("payments.approved")}</div>
        <div className="text-sm text-muted-foreground">{formatMoney(amountCents)} · {terminalName}</div>
      </div>
    );
  }
  if (status !== "pending") {
    const msg = status === "declined" ? t("payments.declined") : status === "failed" ? t("payments.failed")
      : status === "expired" ? t("payments.expired") : t("payments.cancelled");
    return (
      <div className="grid gap-3 py-4 text-center">
        <XCircle className="mx-auto size-12 text-red-600" />
        <div className="text-lg font-semibold">{msg}</div>
        {error && <div className="text-sm text-muted-foreground">{error}</div>}
        <Button size="lg" onClick={onBack}>{t("payments.backToSale")}</Button>
      </div>
    );
  }
  return (
    <div className="grid place-items-center gap-3 py-6 text-center" aria-live="polite">
      <div className="relative grid size-20 place-items-center rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950">
        <Nfc className="size-9" />
        <Loader2 className="absolute -end-1 -bottom-1 size-6 animate-spin text-emerald-600" />
      </div>
      <div className="text-2xl font-bold tabular-nums">{formatMoney(amountCents)}</div>
      <div className="text-sm text-muted-foreground">{t("payments.waiting", { name: terminalName })}</div>
      <Button variant="outline" disabled={cancelling} onClick={cancel}>{t("payments.cancelRequest")}</Button>
    </div>
  );
}
