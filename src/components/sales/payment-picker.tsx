"use client";

import { useState } from "react";
import { Banknote, CreditCard, Nfc, Plus, Split, Wallet, X } from "lucide-react";
import { SelectableCard } from "@astryxdesign/core/SelectableCard";
import { SelectableCardGroup } from "@astryxdesign/core/SelectableCardGroup";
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

/** Up to this many cards in one split. */
export const MAX_CARDS = 6;

/** Cash / credit / split / other / card-terminal state for a given total. */
export function usePayment(total: number) {
  const [method, setMethod] = useState<PaymentChoice | null>(null);
  const [terminalId, setTerminalId] = useState("");
  // Split rows: [cash, card 1, card 2, ...]. Each keeps what was typed; the
  // "auto" row shows whatever is left of the total.
  const [split, setSplit] = useState<{ texts: string[]; auto: number }>({ texts: ["", ""], auto: 1 });
  const [otherName, setOtherName] = useState("");
  const typedCents = split.texts.map((x, i) => (i === split.auto ? 0 : x.trim() ? parseMoneyToCents(x) : 0));
  const typedOk = typedCents.every((c) => Number.isFinite(c) && c >= 0);
  const rest = total - typedCents.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
  const cents = typedCents.map((c, i) => (i === split.auto ? rest : c));
  const cashCents = cents[0];
  const cards = cents.slice(1);
  const splitOk = typedOk && rest >= 0 && cashCents >= 0 && cards.every((c) => c > 0)
    && (cashCents > 0 ? cards.length >= 1 : cards.length >= 2);
  const shown = (i: number) => (i === split.auto ? (typedOk && rest > 0 ? centsToInput(rest) : "") : split.texts[i]);
  const materialize = (texts: string[]) => texts.map((x, i) => (i === split.auto ? shown(i) : x));
  return {
    method, setMethod, total, otherName, setOtherName, terminalId, setTerminalId,
    splitRows: split.texts.map((_, i) => ({ text: shown(i), auto: i === split.auto })),
    splitOk,
    /** Type into a split row; typing into the remainder row hands the remainder to cash (or the last card). */
    setSplitText: (i: number, text: string) => setSplit((sp) => {
      const texts = [...sp.texts]; texts[i] = text;
      const auto = i !== sp.auto ? sp.auto : i === 0 ? texts.length - 1 : 0;
      if (auto !== sp.auto) texts[sp.auto] = text;
      return { texts, auto };
    }),
    /** Another card: it takes half of what the remainder card had (or what's left). */
    addCard: () => setSplit((sp) => {
      if (sp.texts.length - 1 >= MAX_CARDS) return sp;
      const texts = materialize(sp.texts);
      if (sp.auto > 0 && rest > 1) texts[sp.auto] = centsToInput(Math.floor(rest / 2 / 100) * 100 || Math.floor(rest / 2));
      return { texts: [...texts, ""], auto: texts.length };
    }),
    removeCard: (i: number) => setSplit((sp) => {
      if (i < 1 || sp.texts.length <= 2) return sp;
      const texts = sp.texts.filter((_, j) => j !== i);
      const auto = sp.auto === i ? texts.length - 1 : sp.auto > i ? sp.auto - 1 : sp.auto;
      return { texts, auto };
    }),
    valid: method !== null && (method !== "split" || splitOk) && (method !== "other" || otherName.trim().length > 0) && (method !== "terminal" || !!terminalId),
    /** What goes on cards typed into a stand-alone terminal (credit, or the card parts of a split), one per card. */
    cardParts: method === "credit" ? [total] : method === "split" && splitOk ? cards : [],
    /** Total charged to cards. */
    cardCents: method === "credit" ? total : method === "split" && splitOk ? total - cashCents : 0,
    /** Cash to take alongside a split card payment. */
    splitCashCents: method === "split" && splitOk ? cashCents : 0,
    /** The recorded payment (not used for "terminal": the terminal's approval records it as credit). */
    input: (): PaymentInput => {
      if (method === "split") {
        const parts = cards.length >= 2 ? { card_parts: cards } : {};
        return cashCents > 0 ? { method, cash_cents: cashCents, ...parts } : { method: "credit", ...parts };
      }
      return method === "other" ? { method, other_name: otherName.trim().slice(0, 60) }
        : method === "terminal" || method === null ? { method: "credit" } : { method };
    },
    reset: () => { setMethod(null); setSplit({ texts: ["", ""], auto: 1 }); setOtherName(""); setTerminalId(""); },
  };
}
export type PaymentState = ReturnType<typeof usePayment>;

export function PaymentPicker({ state, terminals = [] }: { state: PaymentState; terminals?: PaymentTerminal[] }) {
  const t = useT();
  const { method, setMethod, valid, total, otherName, setOtherName, terminalId, setTerminalId, splitRows, setSplitText, addCard, removeCard } = state;
  // Card terminal first when the store has one: it records the sale by itself.
  const options: PaymentChoice[] = terminals.length ? ["terminal", ...PAYMENT_METHODS] : PAYMENT_METHODS;
  const choose = (m: PaymentChoice) => {
    setMethod(m);
    if (m === "terminal" && !terminals.some((x) => x.id === terminalId)) setTerminalId(terminals[0]?.id ?? "");
  };
  return (
    <div className="grid gap-2">
      <div className="text-sm font-medium">{t("payment.method")}</div>
      <SelectableCardGroup
        label={t("payment.method")}
        isLabelHidden
        type="single"
        orientation="vertical"
        value={method}
        onChange={(v) => choose(v as PaymentChoice)}
        controlClassName="grid gap-1.5"
      >
        {options.map((m) => {
          const Icon = m === "terminal" ? Nfc : ICONS[m];
          const label = m === "terminal" ? t("payments.cardTerminal") : t(`payment.${m}`);
          return (
            <SelectableCard key={m} value={m} label={label} padding={1} elevation="none"
              variant={method === m ? "yellow" : "default"}>
              <span className="flex min-h-11 items-center gap-2.5 px-2 text-sm font-medium">
                <Icon className="size-5 shrink-0" strokeWidth={1.5} /> {label}
              </span>
            </SelectableCard>
          );
        })}
      </SelectableCardGroup>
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
                <button key={s} type="button" aria-pressed={otherName === label} onClick={() => setOtherName(label)}
                  className={cn("min-h-11 rounded-md border px-3 text-sm font-medium", otherName === label ? "border-brand-olive/50 bg-brand-yellow text-brand-deep" : "bg-card hover:bg-muted")}>
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {method === "split" && (
        <div className="grid gap-2" data-testid="split-rows">
          {splitRows.map((row, i) => {
            const Icon = i === 0 ? Banknote : CreditCard;
            const label = i === 0 ? t("payment.cashAmount") : splitRows.length > 2 ? t("payment.cardN", { n: i }) : t("payment.creditAmount");
            return (
              <div key={i} className="flex items-center gap-2">
                <Icon className={cn("size-5 shrink-0", i === 0 ? "text-primary" : "text-muted-foreground")} strokeWidth={1.5} aria-hidden />
                {i > 0 && splitRows.length > 2 && <span className="w-4 text-xs font-semibold tabular-nums text-muted-foreground">{i}</span>}
                <Input id={i === 0 ? "pay-cash" : `pay-card-${i}`} aria-label={label} inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" autoFocus={i === 0}
                  value={row.text} placeholder="0.00" dir="ltr"
                  className={cn("tabular-nums", row.auto && "border-dashed bg-muted/40")}
                  onChange={(e) => setSplitText(i, e.target.value)} />
                {i > 0 && splitRows.length > 2 ? (
                  <button type="button" onClick={() => removeCard(i)} aria-label={t("payment.removeCard", { n: i })}
                    className="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted">
                    <X className="size-5" strokeWidth={1.5} />
                  </button>
                ) : <span className="size-11 shrink-0" />}
              </div>
            );
          })}
          {splitRows.length - 1 < MAX_CARDS && (
            <button type="button" onClick={addCard} data-testid="add-card"
              className="flex min-h-12 items-center justify-center gap-1.5 rounded-md border border-dashed bg-card text-sm font-medium text-muted-foreground hover:bg-muted">
              <Plus className="size-5" strokeWidth={1.5} /><CreditCard className="size-5" strokeWidth={1.5} /> {t("payment.addCard")}
            </button>
          )}
          {!valid && <p className="text-xs text-destructive">{t("payment.splitMustMatch", { total: formatMoney(total) })}</p>}
        </div>
      )}
    </div>
  );
}
