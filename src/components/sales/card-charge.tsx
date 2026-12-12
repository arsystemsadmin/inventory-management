"use client";

import { useEffect } from "react";
import { ArrowLeft, Banknote, CreditCard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { centsToInput, formatMoney } from "@/lib/format";
import { useT } from "@/i18n/client";

/**
 * The amount to type into a stand-alone card terminal, big enough to read
 * from across the counter. The sale is only saved once the cashier says the
 * card went through, so a declined card never leaves a sale behind.
 */
export function CardCharge({ cardCents, cashCents = 0, pending, onApproved, onBack }: {
  cardCents: number;
  /** Cash part of a split payment, to collect as well. */
  cashCents?: number;
  pending: boolean;
  onApproved: () => void;
  onBack: () => void;
}) {
  const t = useT();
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
      <div className="grid justify-items-center gap-1 rounded-2xl bg-foreground px-4 py-6 text-background">
        <div className="flex items-center gap-2 text-sm font-medium opacity-80">
          <CreditCard className="size-4" /> {t("cardCharge.typeOnTerminal")}
        </div>
        {/* Digits as they're typed on the terminal's keypad: always left to right. */}
        <div dir="ltr" className="flex items-baseline font-bold tabular-nums leading-none" aria-label={formatMoney(cardCents)}>
          <span className="me-1 text-3xl opacity-70">₪</span>
          <span className="text-7xl tracking-tight sm:text-8xl">{whole}</span>
          {fraction && fraction !== "00" && <span className="text-4xl">.{fraction}</span>}
        </div>
      </div>

      {cashCents > 0 && (
        <div className="flex items-center justify-between rounded-lg border px-3 py-2.5">
          <span className="flex items-center gap-2 text-sm"><Banknote className="size-4" /> {t("cardCharge.plusCash")}</span>
          <span className="text-lg font-semibold tabular-nums">{formatMoney(cashCents)}</span>
        </div>
      )}

      <ol className="grid gap-1.5 text-sm text-muted-foreground">
        {(["step1", "step2", "step3"] as const).map((k, i) => (
          <li key={k} className="flex gap-2">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground">{i + 1}</span>
            {t(`cardCharge.${k}`)}
          </li>
        ))}
      </ol>

      <div className="grid gap-2">
        <Button size="xl" variant="success" disabled={pending} onClick={onApproved}>
          {pending ? t("sell.selling") : t("cardCharge.approved")}
        </Button>
        <Button size="lg" variant="outline" disabled={pending} onClick={onBack}>
          <ArrowLeft className="rtl:rotate-180" /> {t("cardCharge.back")}
        </Button>
      </div>
    </div>
  );
}
