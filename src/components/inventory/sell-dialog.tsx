"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Check, ChevronDown, Minus, Plus, ShoppingCart } from "lucide-react";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import { useRequestId } from "@/lib/request-id";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
import { markOwnMutation } from "@/lib/refresh-discipline";

/**
 * Fast sale confirmation: pick the variation, then its size, then quantity.
 * `variants` = all active rows with the same product name in the same store.
 * Variations (colors) are one iOS-style list; tapping a color opens its sizes
 * inside the row (accordion, one open at a time), so a sale is two taps.
 */

const SIZE_ORDER = ["XS", "S", "M", "L", "XL", "XXL", "XXXL"];
const sizeRank = (s: string | null) => {
  if (!s) return -1;
  const i = SIZE_ORDER.indexOf(s.trim().toUpperCase());
  return i === -1 ? SIZE_ORDER.length : i;
};
const bySize = (a: Item, b: Item) =>
  sizeRank(a.size) - sizeRank(b.size) ||
  (a.size ?? "").localeCompare(b.size ?? "", undefined, { numeric: true }) ||
  a.id.localeCompare(b.id);

/** Dot colour for a typed colour name (English or Hebrew); null = unknown. */
const SWATCHES: Record<string, string> = {
  black: "#262626", "שחור": "#262626", white: "#ffffff", "לבן": "#ffffff",
  "off-white": "#f4efe4", cream: "#f1e6c8", "קרם": "#f1e6c8", ivory: "#f6f0dd", "שנהב": "#f6f0dd",
  ecru: "#e3d5b8", beige: "#d9c39a", "בז׳": "#d9c39a", sand: "#dcc49a", "חול": "#dcc49a",
  stone: "#b8ab94", "אבן": "#b8ab94", camel: "#c19a6b", "קאמל": "#c19a6b", tan: "#c8a165",
  caramel: "#b07a45", "קרמל": "#b07a45", brown: "#6f4a2f", "חום": "#6f4a2f",
  chocolate: "#4b2e20", "שוקולד": "#4b2e20", coffee: "#5a4030", "קפה": "#5a4030",
  mocha: "#7a5a44", "מוקה": "#7a5a44", taupe: "#a08b76", khaki: "#b3a06b", "חאקי": "#b3a06b",
  olive: "#6b723f", "זית": "#6b723f", green: "#4c7a57", "ירוק": "#4c7a57",
  emerald: "#1f7a5c", "אמרלד": "#1f7a5c", lime: "#a8c256", mint: "#bfe3cf", "מנטה": "#bfe3cf",
  petrol: "#1f5f5b", teal: "#1f7a72", turquoise: "#3fb3ac", "טורקיז": "#3fb3ac",
  aqua: "#7fd1d4", blue: "#3a6bc5", "כחול": "#3a6bc5", navy: "#22355e", "נייבי": "#22355e",
  cobalt: "#2b4fc0", "קובלט": "#2b4fc0", indigo: "#3f4a8a", denim: "#4a6a92", "ג׳ינס": "#4a6a92",
  grey: "#9a9a9a", gray: "#9a9a9a", "אפור": "#9a9a9a", charcoal: "#3d3d3d", "פחם": "#3d3d3d",
  silver: "#c9ccd1", "כסוף": "#c9ccd1", gold: "#d4af37", "זהב": "#d4af37", copper: "#b87333",
  "נחושת": "#b87333", bronze: "#a67c44", champagne: "#e7d3a8", red: "#c0392b", "אדום": "#c0392b",
  burgundy: "#722f37", "בורדו": "#722f37", wine: "#722f37", "יין": "#722f37",
  pink: "#f2a7bb", "ורוד": "#f2a7bb", fuchsia: "#d63384", magenta: "#c2188b", coral: "#f08080",
  salmon: "#fa8072", peach: "#f7c59f", "אפרסק": "#f7c59f", apricot: "#f5b971",
  terracotta: "#c66b4a", nude: "#e3c2a8", "ניוד": "#e3c2a8", orange: "#e67e22", "כתום": "#e67e22",
  mustard: "#d9a521", "חרדל": "#d9a521", yellow: "#f2ce2f", "צהוב": "#f2ce2f",
  lilac: "#c3a6d9", lavender: "#b7a6dd", "לבנדר": "#b7a6dd", purple: "#7a5fa0", "סגול": "#7a5fa0",
  plum: "#6d3b5e", "שזיף": "#6d3b5e",
};
function swatch(color: string | null): string | null {
  if (!color) return null;
  const whole = SWATCHES[color.trim().toLowerCase()];
  if (whole) return whole;
  for (const word of color.toLowerCase().split(/[\s/&+,·-]+/)) {
    if (SWATCHES[word]) return SWATCHES[word];
  }
  return null;
}

type VariationGroup = { key: string; color: string | null; rows: Item[]; total: number };

/**
 * Group size×color rows by color. In-stock colors first (original order),
 * out-of-stock colors last; sizes in wearing order inside each color.
 */
function groupVariations(variants: Item[]): VariationGroup[] {
  const groups = new Map<string, VariationGroup>();
  for (const v of variants) {
    const key = v.color ?? "";
    let g = groups.get(key);
    if (!g) { g = { key, color: v.color, rows: [], total: 0 }; groups.set(key, g); }
    g.rows.push(v);
    g.total += Math.max(0, v.quantity);
  }
  const list = [...groups.values()];
  for (const g of list) g.rows.sort(bySize);
  return list.sort((a, b) => Number(b.total > 0) - Number(a.total > 0));
}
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
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [pending, startTransition] = useTransition();
  const sellRequest = useRequestId();
  const sellBusy = useRef(false);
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

  const groups = useMemo(() => groupVariations(variants), [variants]);

  useEffect(() => {
    if (item) {
      // Pre-select the tapped variation when it can sell; otherwise the first
      // in-stock color and size, accordion open on it — one tap on Add.
      const firstInStock = groups.flatMap((g) => g.rows).find((v) => v.quantity > 0);
      const initial = item.quantity > 0 ? item : firstInStock ?? item;
      setSelectedId(initial.id);
      setOpenKey(initial.color ?? "");
      setQty(1); pay.reset(); setProof(null); setWaiting(null); setCharging(false);
    }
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
  const hasColors = variants.some((v) => v.color);
  const hasSizes = variants.some((v) => v.size);
  const pickVariant = (v: Item) => { setSelectedId(v.id); setQty(1); };
  // Tapping a color opens its sizes and selects within it: the same size when
  // that color has it in stock, otherwise its first in-stock size. Tapping the
  // open color again just closes the accordion; the selection stays.
  const pickGroup = (g: VariationGroup) => {
    if (g.total <= 0) return;
    if (openKey === g.key && g.rows.length > 1) { setOpenKey(null); return; }
    setOpenKey(g.key);
    const sameSize = g.rows.find((v) => v.size === selected.size && v.quantity > 0);
    const next = sameSize ?? g.rows.find((v) => v.quantity > 0) ?? g.rows[0];
    if (next) pickVariant(next);
  };
  const variantGroupLabel = hasColors && hasSizes
    ? t("bulk.colVariation")
    : hasColors ? t("fields.color") : t("fields.size");
  // One color with several sizes needs no color row: sizes straight away.
  const sizesOnly = groups.length === 1 && hasSizes && groups[0].rows.length > 1;
  const flatList = !hasColors && !hasSizes;

  const sizeGrid = (rows: Item[], open: boolean) => (
    <div className="grid grid-cols-4 gap-2" role="group" aria-label={t("fields.size")}>
      {rows.map((v) => {
        const isSel = v.id === selected.id;
        const out = v.quantity <= 0;
        return (
          <button key={v.id} type="button" disabled={out} aria-pressed={isSel}
            tabIndex={open ? undefined : -1}
            onClick={() => pickVariant(v)}
            className={cn(
              "flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-lg border px-1 py-1.5 text-center transition-transform duration-100 active:scale-[0.97]",
              isSel ? "border-transparent bg-brand-yellow font-semibold text-brand-deep"
                : out ? "bg-muted/50 text-muted-foreground" : "bg-card hover:bg-muted",
            )}>
            <bdi className={cn("max-w-full break-words text-sm leading-tight", out && "line-through")}>
              {names.size(v.size) || t("common.noSize")}
            </bdi>
            <span className={cn("text-xs tabular-nums", out && "font-medium text-destructive")}>
              {out ? t("stock.OUT") : t("common.left", { count: v.quantity })}
            </span>
          </button>
        );
      })}
    </div>
  );

  const confirm = (cardApproved = false) => {
    if (!pay.valid || !pay.method || sellBusy.current) return;
    const method = pay.method;
    if (pay.cardCents > 0 && !cardApproved) { setCharging(true); return; }
    const label = `${qty} × ${isolate(selected.name)}${names.variant(selected.size, selected.color) ? ` (${names.variant(selected.size, selected.color)})` : ""}`;
    sellBusy.current = true;
    startTransition(async () => {
     try {
      if (method === "terminal") {
        // Send the total to the card terminal; the sale is recorded when the card is approved.
        const res = await actions.createPaymentRequest({ terminalId: pay.terminalId, lines: [{ itemId: selected.id, quantity: qty }] });
        if (!res.ok) { toast.error(res.error); return; }
        setWaiting({ id: res.data!.id, amountCents: res.data!.amountCents, label,
          terminalName: terminals.find((x) => x.id === pay.terminalId)?.name ?? "" });
        return;
      }
      const payment = pay.input();
      const res = await actions.sellItem({
        itemId: selected.id, quantity: qty, payment, proofPath: proof,
        requestId: sellRequest.idFor(JSON.stringify({ itemId: selected.id, qty, payment, proof })),
      });
      if (!res.ok) { toast.error(res.error); return; }
      sellRequest.reset();
      announceSale(res.data!, method, t);
      onClose();
     } finally { sellBusy.current = false; }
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
                markOwnMutation(); router.refresh();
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

        {variants.length > 1 && (sizesOnly ? (
          <div className="grid gap-2">
            <div className="text-sm font-medium">{t("fields.size")}</div>
            {sizeGrid(groups[0].rows, true)}
          </div>
        ) : (
          <div className="grid gap-2">
            <div className="text-sm font-medium">{variantGroupLabel}</div>
            <div className="max-h-[38dvh] divide-y overflow-y-auto overscroll-contain rounded-lg border bg-card" role="group" aria-label={variantGroupLabel}>
              {flatList ? variants.map((v) => {
                const isSel = v.id === selected.id;
                const out = v.quantity <= 0;
                return (
                  <button key={v.id} type="button" disabled={out} aria-pressed={isSel}
                    onClick={() => pickVariant(v)}
                    className={cn(
                      "flex min-h-12 w-full items-center gap-3 px-3 py-2 text-start text-sm transition-transform duration-100 active:scale-[0.99]",
                      isSel ? "bg-brand-yellow font-semibold text-brand-deep" : out ? "bg-muted/50 text-muted-foreground" : "hover:bg-muted",
                    )}>
                    <bdi className="min-w-0 flex-1 break-words">{names.variant(v.size, v.color) || t("common.standard")}</bdi>
                    {out
                      ? <span className="shrink-0 font-medium text-destructive">{t("stock.OUT")}</span>
                      : <span className="shrink-0 tabular-nums">{t("common.left", { count: v.quantity })}</span>}
                    <span className="flex w-5 shrink-0 justify-center">{isSel && <Check className="size-5 text-brand-green-deep" strokeWidth={2} />}</span>
                  </button>
                );
              }) : groups.map((g) => {
                const isSelGroup = g.rows.some((v) => v.id === selected.id);
                const out = g.total <= 0;
                const expandable = g.rows.length > 1;
                const open = expandable && openKey === g.key;
                const dot = swatch(g.color);
                return (
                  <div key={g.key}>
                    <button type="button" disabled={out} aria-expanded={expandable ? open : undefined}
                      aria-pressed={isSelGroup}
                      onClick={() => pickGroup(g)}
                      className={cn(
                        "flex min-h-12 w-full items-center gap-3 px-3 py-2 text-start text-sm transition-transform duration-100 active:scale-[0.99]",
                        isSelGroup ? "bg-brand-yellow font-semibold text-brand-deep" : out ? "bg-muted/50 text-muted-foreground" : "hover:bg-muted",
                      )}>
                      {hasColors && (
                        <span aria-hidden className={cn("size-[18px] shrink-0 rounded-full border border-black/15", !dot && "bg-muted")}
                          style={dot ? { backgroundColor: dot } : undefined} />
                      )}
                      <bdi className="min-w-0 flex-1 break-words">
                        {g.color ? names.colorAmong(g.color, variants.map((v) => v.color)) : t("common.standard")}
                      </bdi>
                      {out
                        ? <span className="shrink-0 font-medium text-destructive">{t("stock.OUT")}</span>
                        : <span className="shrink-0 tabular-nums">{t("common.left", { count: g.total })}</span>}
                      <span className="flex w-5 shrink-0 justify-center">{isSelGroup && <Check className="size-5 text-brand-green-deep" strokeWidth={2} />}</span>
                      {expandable && (
                        <ChevronDown aria-hidden strokeWidth={1.5}
                          className={cn("size-5 shrink-0 text-muted-foreground transition-transform duration-300 motion-reduce:transition-none",
                            isSelGroup && "text-brand-deep", !open && "-rotate-90 rtl:rotate-90")} />
                      )}
                    </button>
                    {expandable && (
                      <div aria-hidden={!open}
                        className={cn("grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none",
                          open ? "[grid-template-rows:1fr]" : "[grid-template-rows:0fr]")}>
                        <div className="min-h-0 overflow-hidden">
                          <div className="px-3 pt-1 pb-3">{sizeGrid(g.rows, open)}</div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        <div className="grid gap-2">
          <div className="text-sm font-medium">{t("fields.quantity")}</div>
          <div className="flex items-center gap-3">
            <Button type="button" variant="outline" size="icon-lg" aria-label={t("common.decrease")}
              disabled={qty <= 1} onClick={() => setQty((q) => Math.max(1, q - 1))}><Minus className="size-5" strokeWidth={1.5} /></Button>
            <input
              inputMode="numeric" pattern="[0-9]*" aria-label={t("fields.quantity")}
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

        {/* Pinned to the sheet bottom so Add stays reachable however many
            variations there are; the list above scrolls on its own. */}
        <div className="sticky -bottom-5 -mx-5 -mb-5 border-t bg-background px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {mode === "sell" ? (
          <div className="grid gap-2">
            <Button size="lg" variant="success" className="w-full" disabled={pending || max === 0 || qty > max || !pay.valid} onClick={() => confirm()}>
              {max === 0 ? noneLabel : pending ? t("sell.selling")
                : !pay.method ? t("payment.select") : pay.method === "terminal" ? t("payments.chargeOnTerminal", { amount: formatMoney(qty * selected.price_cents) }) : `${t("sell.confirm", { label: `${qty} × ${names.variant(selected.size, selected.color) || isolate(selected.name)}` })} · ${formatMoney(qty * selected.price_cents)}`}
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
        </div>
        </>)}
      </DialogContent>
    </Dialog>
  );
}
