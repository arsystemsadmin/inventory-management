"use client";

import { Banknote, CreditCard, Split, Wallet } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/format";
import type { PaymentMethod } from "@/lib/types";

/**
 * Payment method -> Astryx Badge variant (category tag, not a status).
 * Kitchen table discipline: green for cash, quiet neutrals for card and
 * split, yellow only for "other" so it reads as the odd one out.
 */
const VARIANTS: Record<PaymentMethod, "success" | "info" | "neutral" | "warning"> = {
  cash: "success",
  credit: "info",
  split: "neutral",
  other: "warning",
};
const ICONS = { cash: Banknote, credit: CreditCard, split: Split, other: Wallet };

/** Small badge showing how a sale was paid. Older sales without a method count as cash. */
export function PaymentBadge({
  method, cashCents, creditCents, otherCents, otherName, showAmounts = false, className,
}: {
  method?: PaymentMethod | null; cashCents?: number; creditCents?: number; otherCents?: number;
  /** For "other": what it was (Bit, bank transfer…). */
  otherName?: string | null;
  showAmounts?: boolean; className?: string;
}) {
  const t = useT();
  const m: PaymentMethod = method ?? "cash";
  const Icon = ICONS[m];
  const detail = m === "split" && cashCents != null && creditCents != null
    ? [
        cashCents > 0 && `${formatMoney(cashCents)} ${t("payment.cash")}`,
        creditCents > 0 && `${formatMoney(creditCents)} ${t("payment.credit")}`,
        (otherCents ?? 0) > 0 && `${formatMoney(otherCents ?? 0)} ${otherName || t("payment.other")}`,
      ].filter(Boolean).join(" + ")
    : undefined;
  return (
    <span title={detail} className={cn("inline-flex shrink-0", className)}>
      <Badge
        variant={VARIANTS[m]}
        icon={<Icon className="size-4" strokeWidth={1.5} aria-hidden />}
        label={
          <>
            {m === "other" && otherName ? <bdi>{otherName}</bdi> : t(`payment.${m}`)}
            {showAmounts && detail && <span className="tabular-nums"> · {detail}</span>}
          </>
        }
      />
    </span>
  );
}
