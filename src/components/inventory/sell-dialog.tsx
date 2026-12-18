"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Minus, Plus, ShoppingCart } from "lucide-react";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StockBadge } from "@/components/stock-badge";
import { PaymentPicker, usePayment } from "@/components/sales/payment-picker";
import { ProofField } from "@/components/sales/proof-field";
import { TerminalWait } from "@/components/sales/terminal-wait";
import { CardCharge } from "@/components/sales/card-charge";
import { useTerminals } from "@/lib/payments/use-terminals";
import { useRouter } from "next/navigation";
import { addToCart, holdCart, holdOne, inCart, openCart, useCart } from "@/lib/cart";
import { ItemThumb } from "./item-thumb";
import { cn } from "@/lib/utils";
import { formatMoney, isolate, STOCK_ORDER, variantLabel } from "@/lib/format";
import type { Item, PaymentMethod, SellResult } from "@/lib/types";
import { clientLang, useT } from "@/i18n/client";
import { openReceipt } from "@/components/sales/receipt-dialog";
import { useNames } from "@/lib/use-names";

/**
 * Fast sale confirmation: pick the variant (size/color), the quantity, confirm.
 * `variants` = all active rows with the same product name in the same store.
 */
/** "Receipt" button on a sale toast (when one was issued automatically). */
export function receiptToastAction(receipt: SellResult["receipt"], totalLabel: string, t: ReturnType<typeof useT>) {
  if (!receipt) return {};
  if (receipt.status === "failed") toast.warning(t("receipts.autoFailed"), { description: receipt.error ?? undefined });
  return { action: { label: t("receipts.title"), onClick: () => openReceipt({ saleRef: receipt.saleRef, receipt, totalLabel }) }, duration: 8000 };
}

/** Success toast for one sold line, plus a warning if it just ran low or out. */
export function announceSale(r: SellResult, method: PaymentMethod, t: ReturnType<typeof useT>, quiet = false) {
  const v = variantLabel(r.size, r.color, clientLang());
  const name = `${isolate(r.item_name)}${v ? ` (${v})` : ""}`;
  if (!quiet) {
    toast.success(t("sell.sold", { label: `${r.quantity_sold} × ${name}` }), {
      description: `${formatMoney(r.total_cents)} · ${t(`payment.${method}`)} · ${t("common.left", { count: r.quantity_after })}`,
      ...receiptToastAction(r.receipt, formatMoney(r.total_cents), t),
    });
  }
  if (r.status_after !== "OK" && STOCK_ORDER[r.status_after] < STOCK_ORDER[r.status_before]) {
    const msg = r.status_after === "OUT" ? t("sell.nowOut", { name }) : r.status_after === "CRITICAL" ? t("sell.nowCritical", { name }) : t("sell.nowLow", { name });
    toast.warning(msg, {
      description: r.status_after === "OUT" ? t("sell.askOwner") : t("common.left", { count: r.quantity_after }),
      duration: 8000,
    });
  }
}

export function SellDialog({
  item: itemIn, variants: variantsIn, onClose, mode = "sell",
}: {
  item: Item | null;
  variants: Item[];
  onClose: () => void;
  /** "cart": only pick the variation and quantity, then add it to the quick-sale cart. */
  mode?: "sell" | "cart";
}) {
  const names = useNames();
  // What's already in the cart is set aside: it can't be added or sold again.
  const cart = useCart();
  const variants = useMemo(() => holdCart(variantsIn, cart), [variantsIn, cart]);
  const item = useMemo(() => holdOne(itemIn, cart), [itemIn, cart]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [pending, startTransition] = useTransition();
  const actions = useActions();
  const t = useT();
  const selectedPrice = variants.find((v) => v.id === selectedId)?.price_cents ?? item?.price_cents ?? 0;
  const pay = usePayment(qty * selectedPrice);
  const [proof, setProof] = useState<string | null>(null);
  // Card terminal: the open payment request while we wait for the card.
  const [waiting, setWaiting] = useState<{ id: string; amountCents: number; terminalName: string; label: string } | null>(null);
  // Card typed into a stand-alone terminal: show the amount, save once approved.
  const [charging, setCharging] = useState(false);
  const router = useRouter();

  useEffect(() => {
    if (item) { setSelectedId(item.id); setQty(1); pay.reset(); setProof(null); setWaiting(null); setCharging(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id]);

  const selected = useMemo(
    () => variants.find((v) => v.id === selectedId) ?? item,
    [variants, selectedId, item],
  );
  const terminals = useTerminals(selected?.store_id ?? null);
  if (!item || !selected) return null;

  const max = selected.quantity;
  const allInCart = max === 0 && inCart(cart, selected.id) > 0;
  const noneLabel = allInCart ? t("cart.allInCart") : t("sell.outOfStock");
  const sizes = Array.from(new Set(variants.map((v) => v.size ?? "")));
  const colors = Array.from(new Set(variants.map((v) => v.color ?? "")));
  // Each variation is its own row: tapping one picks exactly that variation.
  // Out-of-stock rows are disabled with an "Out" badge, so the choice never
  // silently jumps to a different variation.
  const pickVariant = (v: Item) => { setSelectedId(v.id); setQty(1); };
  const variantGroupLabel = colors.some(Boolean) && sizes.some(Boolean)
    ? t("bulk.colVariation")
    : colors.some(Boolean) ? t("fields.color") : t("fields.size");

  const confirm = (cardApproved = false) => {
    if (!pay.valid) return;
    const method = pay.method;
    if (pay.cardCents > 0 && !cardApproved) { setCharging(true); return; }
    const label = `${qty} × ${isolate(selected.name)}${names.variant(selected.size, selected.color) ? ` (${names.variant(selected.size, selected.color)})` : ""}`;
    startTransition(async () => {
      if (method === "terminal") {
        // Send the total to the card terminal; the sale is recorded when the card is approved.
        const res = await actions.createPaymentRequest({ terminalId: pay.terminalId, lines: [{ itemId: selected.id, quantity: qty }] });
        if (!res.ok) { toast.error(res.error); return; }
        setWaiting({ id: res.data!.id, amountCents: res.data!.amountCents, label,
          terminalName: terminals.find((x) => x.id === pay.terminalId)?.name ?? "" });
        return;
      }
      const res = await actions.sellItem({ itemId: selected.id, quantity: qty, payment: pay.input(), proofPath: proof });
      if (!res.ok) { toast.error(res.error); return; }
      announceSale(res.data!, method, t);
      onClose();
    });
  };

  const addLine = () => {
    const inCart = addToCart(selected, qty);
    const v = names.variant(selected.size, selected.color);
    toast.success(t("cart.added", { label: `${qty} × ${isolate(selected.name)}${v ? ` (${v})` : ""}` }), {
      description: t("cart.inCartNow", { count: inCart }),
      ...(mode === "sell" ? { action: { label: t("cart.view"), onClick: () => openCart() } } : {}),
    });
    onClose();
  };

  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {waiting ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("sell.title", { name: isolate(selected.name) })}</DialogTitle>
              <DialogDescription>{waiting.label}</DialogDescription>
            </DialogHeader>
            <TerminalWait requestId={waiting.id} amountCents={waiting.amountCents} terminalName={waiting.terminalName}
              onBack={() => setWaiting(null)}
              onApproved={() => {
                toast.success(t("sell.sold", { label: waiting.label }), { description: `${formatMoney(waiting.amountCents)} · ${t("payments.cardTerminal")}` });
                router.refresh();
                setTimeout(onClose, 900);
              }} />
          </>
        ) : charging ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("sell.title", { name: isolate(selected.name) })}</DialogTitle>
              <DialogDescription>
                {`${qty} × ${names.variant(selected.size, selected.color) || isolate(selected.name)}`} · {formatMoney(qty * selected.price_cents)}
              </DialogDescription>
            </DialogHeader>
            <CardCharge parts={pay.cardParts} cashCents={pay.splitCashCents} pending={pending}
              onApproved={() => confirm(true)} onBack={() => setCharging(false)} />
          </>
        ) : (<>
        <DialogHeader className="flex-row items-center gap-3">
          <ItemThumb path={selected.variation_image_path ?? selected.variant_image_path ?? selected.image_path ?? variants.find((v) => v.image_path)?.image_path}
            alt={selected.name} className="size-16" />
          <div className="grid gap-1.5">
            <DialogTitle>{t("sell.title", { name: isolate(selected.name) })}</DialogTitle>
            <DialogDescription className="tabular-nums">{t("sales.each", { price: formatMoney(selected.price_cents) })}</DialogDescription>
          </div>
        </DialogHeader>

        {variants.length > 1 && (
          <div className="grid gap-2">
            <div className="text-sm font-medium">{variantGroupLabel}</div>
            <div className="max-h-[40dvh] divide-y overflow-y-auto rounded-lg border bg-card" role="group" aria-label={variantGroupLabel}>
              {variants.map((v) => {
                const isSel = v.id === selected.id;
                const out = v.quantity <= 0;
                return (
                  <button key={v.id} type="button" disabled={out} aria-pressed={isSel}
                    onClick={() => pickVariant(v)}
                    className={cn(
                      "flex min-h-12 w-full items-center gap-3 px-3 py-2 text-start text-sm transition-colors",
                      isSel ? "bg-brand-yellow font-semibold text-brand-deep" : out ? "bg-muted/50 text-muted-foreground" : "hover:bg-muted",
                    )}>
                    <bdi className="min-w-0 flex-1 break-words">{names.variant(v.size, v.color) || t("common.standard")}</bdi>
                    {out ? (
                      <StockBadge status="OUT" />
                    ) : (
                      <span className="flex shrink-0 items-center gap-2">
                        {v.stock_status !== "OK" && <StockBadge status={v.stock_status} />}
                        <span className="tabular-nums">{t("common.left", { count: v.quantity })}</span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div className="flex items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2.5 text-sm">
          <span><bdi className="font-medium">{names.variant(selected.size, selected.color) || t("common.standard")}</bdi> · <bdi className="tabular-nums">{t("sell.inStock", { count: max })}</bdi></span>
          <StockBadge status={selected.stock_status} />
        </div>

        <div className="grid gap-2">
          <div className="text-sm font-medium">{t("fields.quantity")}</div>
          <div className="flex items-center gap-3">
            <Button type="button" variant="outline" size="icon-lg" aria-label={t("common.decrease")}
              disabled={qty <= 1} onClick={() => setQty((q) => Math.max(1, q - 1))}><Minus className="size-5" strokeWidth={1.5} /></Button>
            <input
              inputMode="numeric" aria-label={t("fields.quantity")}
              className="h-12 w-20 rounded-md border bg-card text-center text-2xl font-semibold tabular-nums"
              value={qty}
              onChange={(e) => {
                const n = parseInt(e.target.value.replace(/\D/g, ""), 10);
                setQty(Number.isFinite(n) ? Math.max(1, n) : 1);
              }}
            />
            <Button type="button" variant="outline" size="icon-lg" aria-label={t("common.increase")}
              disabled={qty >= max} onClick={() => setQty((q) => Math.min(max, q + 1))}><Plus className="size-5" strokeWidth={1.5} /></Button>
            <div className="ms-auto text-end">
              <div className="text-xs text-muted-foreground">{t("common.total")}</div>
              <div className="text-xl font-semibold tabular-nums">{formatMoney(qty * selected.price_cents)}</div>
            </div>
          </div>
          {max === 0 ? (
            <p className="text-sm text-muted-foreground">{noneLabel}</p>
          ) : qty >= max ? (
            <p className={cn("text-sm tabular-nums", qty > max ? "font-medium text-destructive" : "text-muted-foreground")}>
              {t("sell.inStock", { count: max })}
            </p>
          ) : null}
        </div>

        {mode === "sell" && (
          <>
            <PaymentPicker state={pay} terminals={terminals} />
            {pay.method !== "terminal" && (
              <ProofField value={proof} onChange={setProof} businessId={selected.business_id} storeId={selected.store_id} disabled={pending} />
            )}
          </>
        )}

        {mode === "sell" ? (
          <div className="grid gap-2">
            <Button size="lg" variant="success" className="w-full" disabled={pending || max === 0 || qty > max || !pay.valid} onClick={() => confirm()}>
              {max === 0 ? noneLabel : pending ? t("sell.selling")
                : pay.method === "terminal" ? t("payments.chargeOnTerminal", { amount: formatMoney(qty * selected.price_cents) }) : `${t("sell.confirm", { label: `${qty} × ${names.variant(selected.size, selected.color) || isolate(selected.name)}` })} · ${formatMoney(qty * selected.price_cents)}`}
            </Button>
            <Button size="lg" variant="outline" className="w-full" disabled={pending || max === 0 || qty > max} onClick={addLine}>
              <ShoppingCart className="size-5" strokeWidth={1.5} /> {t("cart.addMore")}
            </Button>
          </div>
        ) : (
          <Button size="lg" variant="success" className="w-full" disabled={max === 0 || qty > max} onClick={addLine}>
            <ShoppingCart className="size-5" strokeWidth={1.5} /> {max === 0 ? noneLabel : `${t("cart.addToCart", { label: `${qty} × ${names.variant(selected.size, selected.color) || isolate(selected.name)}` })} · ${formatMoney(qty * selected.price_cents)}`}
          </Button>
        )}
        </>)}
      </DialogContent>
    </Dialog>
  );
}
