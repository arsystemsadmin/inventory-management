"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Banknote, Check, CreditCard, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { centsToInput, formatMoney } from "@/lib/format";
import { useT } from "@/i18n/client";

/**
 * The amount to type into a stand-alone card terminal, big enough to read
 * from across the counter. The sale is only saved once the cashier says the
 * card went through, so a declined card never leaves a sale behind.
 * Several cards are charged one after the other.
 */
export function CardCharge({ parts, cashCents = 0, pending, onApproved, onBack }: {
  /** One amount per card, in charging order. */
  parts: number[];
  /** Cash part of a split payment, to collect as well. */
  cashCents?: number;
  pending: boolean;
  onApproved: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const [step, setStep] = useState(0);
  const cardCents = parts[Math.min(step, parts.length - 1)] ?? 0;
  const last = step >= parts.length - 1;
  const [whole, fraction] = centsToInput(cardCents).split(".");

  // Keep the screen on while the customer pays (where the browser allows it).
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> } };
    nav.wakeLock?.request("screen").then((l) => { lock = l; }).catch(() => {});
    return () => { void lock?.release().catch(() => {}); };
  }, []);

  return (
    <div className="grid gap-4" data-testid="card-charge">
      <div className="grid justify-items-center gap-2 rounded-2xl bg-foreground px-4 py-7 text-background" title={t("cardCharge.typeOnTerminal")}>
        <div className="flex items-center gap-2">
          <CreditCard className="size-7 opacity-70" aria-hidden />
          {parts.length > 1 && (
            <div className="flex gap-1" role="status" aria-label={t("cardCharge.cardOf", { n: step + 1, count: parts.length })} data-testid="card-step">
              {parts.map((_, i) => (
                <span key={i} className={`size-2.5 rounded-full ${i <= step ? "bg-background" : "bg-background/30"}`} />
              ))}
            </div>
          )}
        </div>
        {/* Digits as they're typed on the terminal's keypad: always left to right. */}
        <div dir="ltr" className="flex items-baseline font-bold tabular-nums leading-none" aria-label={formatMoney(cardCents)}>
          <span className="me-1 text-3xl opacity-70">₪</span>
          <span className="text-7xl tracking-tight sm:text-8xl">{whole}</span>
          {fraction && fraction !== "00" && <span className="text-4xl">.{fraction}</span>}
        </div>
      </div>

      {cashCents > 0 && step === 0 && (
        <div className="flex items-center justify-center gap-2 rounded-xl border px-3 py-3 text-2xl font-semibold tabular-nums"
          aria-label={`${t("cardCharge.plusCash")} ${formatMoney(cashCents)}`}>
          <Plus className="size-5 text-muted-foreground" aria-hidden /><Banknote className="size-6 text-emerald-600" aria-hidden />
          <span dir="ltr">{formatMoney(cashCents)}</span>
        </div>
      )}

      <div className="grid gap-2">
        <Button size="xl" variant="success" disabled={pending} onClick={() => (last ? onApproved() : setStep(step + 1))}>
          {pending ? t("sell.selling") : <><Check className="size-6" /> {t("cardCharge.approved")}{parts.length > 1 && <span className="tabular-nums opacity-80"> {step + 1}/{parts.length}</span>}</>}
        </Button>
        <Button size="lg" variant="outline" disabled={pending} onClick={() => (step > 0 ? setStep(step - 1) : onBack())}>
          <ArrowLeft className="rtl:rotate-180" /> {t("cardCharge.back")}
        </Button>
      </div>
    </div>
  );
}
