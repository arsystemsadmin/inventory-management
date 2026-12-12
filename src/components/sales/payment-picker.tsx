"use client";

import { useState } from "react";
import { Banknote, CreditCard, Nfc, Split, Wallet } from "lucide-react";
import { NativeSelect } from "@/components/ui/native-select";
import type { PaymentTerminal } from "@/lib/payments/types";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { centsToInput, formatMoney, parseMoneyToCents } from "@/lib/format";
import { PAYMENT_METHODS, type PaymentInput, type PaymentMethod } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";

const ICONS = { cash: Banknote, credit: CreditCard, split: Split, other: Wallet };
/** Common "other" methods in Israel, one tap to fill in. */
const OTHER_SUGGESTIONS = ["Bit", "PayBox", "bankTransfer", "check"] as const;

/** How the customer pays: a recorded method, or "terminal" = charge it on a card terminal now. */
export type PaymentChoice = PaymentMethod | "terminal";

/** Cash / credit / split / other / card-terminal state for a given total. */
export function usePayment(total: number) {
  const [method, setMethod] = useState<PaymentChoice>("cash");
  const [terminalId, setTerminalId] = useState("");
  // The field being typed in is kept as typed; the other is "total minus that".
  const [splitEdit, setSplitEdit] = useState<{ field: "cash" | "credit"; text: string }>({ field: "cash", text: "" });
  const [otherName, setOtherName] = useState("");
  const typed = parseMoneyToCents(splitEdit.text || "x");
  const typedOk = Number.isFinite(typed) && typed > 0 && typed < total;
  const cashCents = splitEdit.field === "cash" ? typed : total - typed;
  return {
    method, setMethod, splitEdit, setSplitEdit, total, typedOk, otherName, setOtherName, terminalId, setTerminalId,
    valid: (method !== "split" || typedOk) && (method !== "other" || otherName.trim().length > 0) && (method !== "terminal" || !!terminalId),
    /** What goes on a card typed into a stand-alone terminal (credit, or the card part of a split). */
    cardCents: method === "credit" ? total : method === "split" && typedOk ? total - cashCents : 0,
    /** Cash to take alongside a split card payment. */
    splitCashCents: method === "split" && typedOk ? cashCents : 0,
    cashText: splitEdit.field === "cash" ? splitEdit.text : typedOk ? centsToInput(total - typed) : "",
    creditText: splitEdit.field === "credit" ? splitEdit.text : typedOk ? centsToInput(total - typed) : "",
    /** The recorded payment (not used for "terminal": the terminal's approval records it as credit). */
    input: (): PaymentInput => (method === "split" ? { method, cash_cents: cashCents }
      : method === "other" ? { method, other_name: otherName.trim().slice(0, 60) }
      : method === "terminal" ? { method: "credit" } : { method }),
    reset: () => { setMethod("cash"); setSplitEdit({ field: "cash", text: "" }); setOtherName(""); setTerminalId(""); },
  };
}
export type PaymentState = ReturnType<typeof usePayment>;

export function PaymentPicker({ state, terminals = [] }: { state: PaymentState; terminals?: PaymentTerminal[] }) {
  const t = useT();
  const { method, setMethod, setSplitEdit, valid, cashText, creditText, total, otherName, setOtherName, terminalId, setTerminalId } = state;
  // Card terminal first when the store has one: it records the sale by itself.
  const options: PaymentChoice[] = terminals.length ? ["terminal", ...PAYMENT_METHODS] : PAYMENT_METHODS;
  const choose = (m: PaymentChoice) => {
    setMethod(m);
    if (m === "terminal" && !terminals.some((x) => x.id === terminalId)) setTerminalId(terminals[0]?.id ?? "");
  };
  return (
    <div className="grid gap-2">
      <div className="text-sm font-medium">{t("payment.method")}</div>
      <div className={cn("grid gap-1.5", options.length > 4 ? "grid-cols-3 sm:grid-cols-5" : "grid-cols-4")} role="radiogroup" aria-label={t("payment.method")}>
        {options.map((m) => {
          const Icon = m === "terminal" ? Nfc : ICONS[m];
          return (
            <button key={m} type="button" role="radio" aria-checked={method === m} onClick={() => choose(m)}
              className={cn(
                "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-lg border px-1 py-1 text-xs font-semibold transition-colors sm:flex-row sm:gap-1.5 sm:text-sm",
                method === m ? "border-foreground bg-foreground text-background" : "bg-background hover:bg-muted",
              )}>
              <Icon className="size-4" /> {m === "terminal" ? t("payments.cardTerminal") : t(`payment.${m}`)}
            </button>
          );
        })}
      </div>
      {method === "terminal" && (
        <div className="grid gap-1.5">
          {terminals.length > 1 ? (
            <NativeSelect value={terminalId} onChange={(e) => setTerminalId(e.target.value)} aria-label={t("payments.terminal")}>
              {terminals.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </NativeSelect>
          ) : null}
          <p className="text-xs text-muted-foreground">{t("payments.terminalHint", { name: terminals.find((x) => x.id === terminalId)?.name ?? "" })}</p>
        </div>
      )}
      {method === "other" && (
        <div className="grid gap-2">
          <Label htmlFor="pay-other">{t("payment.otherName")}</Label>
          <Input id="pay-other" autoFocus value={otherName} maxLength={60} dir="auto"
            placeholder={t("payment.otherPlaceholder")} onChange={(e) => setOtherName(e.target.value)}
            aria-invalid={!valid} />
          <div className="flex flex-wrap gap-1.5">
            {OTHER_SUGGESTIONS.map((s) => {
              const label = s === "Bit" || s === "PayBox" ? s : t(`payment.${s}`);
              return (
                <button key={s} type="button" onClick={() => setOtherName(label)}
                  className={cn("rounded-full border px-2.5 py-1 text-xs font-medium", otherName === label ? "border-foreground bg-foreground text-background" : "hover:bg-muted")}>
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {method === "split" && (
        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="pay-cash">{t("payment.cashAmount")}</Label>
            <Input id="pay-cash" inputMode="decimal" autoFocus value={cashText} placeholder="0.00"
              onChange={(e) => setSplitEdit({ field: "cash", text: e.target.value })} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pay-credit">{t("payment.creditAmount")}</Label>
            <Input id="pay-credit" inputMode="decimal" value={creditText} placeholder="0.00"
              onChange={(e) => setSplitEdit({ field: "credit", text: e.target.value })} />
          </div>
          {method === "split" && !valid && <p className="col-span-2 text-xs text-destructive">{t("payment.splitMustMatch", { total: formatMoney(total) })}</p>}
        </div>
      )}
    </div>
  );
}
