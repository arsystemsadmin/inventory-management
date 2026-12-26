"use client";

import { useMemo, useState, useTransition } from "react";
import { ChevronDown, Minus, Plus, Search, ShoppingBag, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useT } from "@/i18n/client";
import { formatMoney, isolate } from "@/lib/format";
import { addToCart, cartTotal, cartUnits, clearCart, inCart, removeFromCart, setCartQty, useCart } from "@/lib/cart";
import { useActions } from "@/lib/actions-context";
import { Button } from "@/components/ui/button";
import { PaymentPicker, usePayment } from "@/components/sales/payment-picker";
import { ProofField } from "@/components/sales/proof-field";
import { TerminalWait } from "@/components/sales/terminal-wait";
import { CardCharge } from "@/components/sales/card-charge";
import { useTerminals } from "@/lib/payments/use-terminals";
import { useRouter } from "next/navigation";
import { groupProducts, type Product } from "@/lib/products";
import type { Item } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useActiveStore } from "@/lib/active-store";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { announceSale, receiptToastAction, SellDialog } from "@/components/inventory/sell-dialog";
import { ItemThumb } from "@/components/inventory/item-thumb";
import { useNames } from "@/lib/use-names";
import { searchableName } from "@/lib/color-names";
import { categoryLabel, searchableCategory, searchableTags } from "@/lib/tags";
import { clientLang } from "@/i18n/client";

export type SellStore = { id: string; name: string; status: string };

/**
 * The Sell tab: category shelves, tap + to add (variation sheet when the
 * product has variations), cart in the footer, pay once. Payment starts
 * unselected — the seller must choose it before Confirm enables.
 */
export function SellView({ items, stores }: { items: Item[]; stores: SellStore[] }) {
  const t = useT();
  const names = useNames();
  const actions = useActions();
  const router = useRouter();
  const cart = useCart();
  const { activeStoreId } = useActiveStore();
  const openStores = stores.filter((s) => s.status !== "closed");
  const [storeId, setStoreId] = useState(() =>
    (activeStoreId && openStores.some((s) => s.id === activeStoreId) ? activeStoreId : openStores[0]?.id) ?? "");
  const [q, setQ] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [picking, setPicking] = useState<{ item: Item; variants: Item[] } | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [proof, setProof] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<{ id: string; amountCents: number; terminalName: string; units: number } | null>(null);
  const [charging, setCharging] = useState(false);
  const total = cartTotal(cart);
  const units = cartUnits(cart);
  const pay = usePayment(total);
  const cartStore = cart.length && cart.every((l) => l.item.store_id === cart[0].item.store_id) ? cart[0].item.store_id : null;
  const terminals = useTerminals(cartStore);
  const lang = clientLang();

  const allProducts = useMemo(
    () => groupProducts(items.filter((i) => i.store_id === storeId && !i.archived)),
    [items, storeId],
  );
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of allProducts) if (p.category) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [allProducts]);

  const products = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return allProducts
      .filter((p) => !category || p.category === category)
      .filter((p) => !needle || p.name.toLowerCase().includes(needle) || searchableCategory(p.category).includes(needle)
        || p.variants.some((v) => [v.sku, searchableName(v.size), searchableName(v.color), searchableTags(v.tags), v.brand]
          .some((x) => x?.toLowerCase().includes(needle))))
      .map((p) => {
        const held = p.variants.reduce((n, v) => n + Math.min(v.quantity, inCart(cart, v.id)), 0);
        return { ...p, held, left: p.quantity - held };
      })
      .sort((a, b) => Number(b.left > 0) - Number(a.left > 0) || a.name.localeCompare(b.name));
  }, [allProducts, category, q, cart]);

  const add = (p: Product) => {
    const single = p.variants.length === 1 && !p.variants[0].size && !p.variants[0].color;
    if (single) {
      const v = p.variants[0];
      if (v.quantity - inCart(cart, v.id) <= 0) return;
      addToCart(v, 1);
      return;
    }
    (document.activeElement as HTMLElement | null)?.blur();
    const left = (v: Item) => v.quantity - inCart(cart, v.id);
    const first = [...p.variants].sort((a, b) => Number(left(b) > 0) - Number(left(a) > 0))[0];
    setPicking({ item: first, variants: p.variants });
  };

  const checkout = (cardApproved = false) => {
    if (!cart.length || !pay.valid || !pay.method) return;
    const method = pay.method;
    if (pay.cardCents > 0 && !cardApproved) { setCharging(true); return; }
    startTransition(async () => {
      if (method === "terminal") {
        const req = await actions.createPaymentRequest({
          terminalId: pay.terminalId,
          lines: cart.map((l) => ({ itemId: l.item.id, quantity: l.quantity })),
        });
        if (!req.ok) { toast.error(req.error); return; }
        setWaiting({ id: req.data!.id, amountCents: req.data!.amountCents, units,
          terminalName: terminals.find((x) => x.id === pay.terminalId)?.name ?? "" });
        return;
      }
      const res = await actions.sellCart({
        lines: cart.map((l) => ({ itemId: l.item.id, quantity: l.quantity })),
        payment: pay.input(),
        proofPath: proof,
      });
      if (!res.ok) { toast.error(res.error); return; }
      const r = res.data!;
      toast.success(t("cart.sold", { count: r.lines.reduce((n, l) => n + l.quantity_sold, 0) }), {
        description: `${formatMoney(r.total_cents)} · ${t(`payment.${method}`)}`,
        ...receiptToastAction(r.receipt, formatMoney(r.total_cents), t),
      });
      r.lines.forEach((l) => announceSale(l, method, t, true));
      clearCart(); pay.reset(); setProof(null); setCharging(false); setPayOpen(false); setCartOpen(false);
      router.refresh();
    });
  };

  const chip = (active: boolean) => cn(
    "press flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold",
    active ? "bg-primary text-primary-foreground" : "bg-brand-sand/70 text-brand-ink",
  );

  return (
    <div className="mx-auto grid w-full max-w-2xl gap-3 pb-40">
      <div className="flex items-end justify-between gap-3">
        <h1 className="text-3xl font-bold tracking-tight text-brand-deep">{t("nav.sell")}</h1>
        {openStores.length > 1 && (
          <NativeSelect value={storeId} onChange={(e) => setStoreId(e.target.value)} aria-label={t("dashboard.store")} className="w-auto">
            {openStores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </NativeSelect>
        )}
      </div>

      <div className="relative">
        <Search className="absolute start-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("quickSell.searchPlaceholder")}
          className="h-12 rounded-xl bg-brand-sand/50 ps-10" type="search" enterKeyHint="search"
          autoComplete="off" autoCorrect="off"
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
      </div>

      {categories.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]" role="group" aria-label={t("fields.category")}>
          <button type="button" aria-pressed={!category} onClick={() => setCategory(null)} className={chip(!category)}>
            {t("inventory.allCategories")} <span className="tabular-nums opacity-70">{allProducts.length}</span>
          </button>
          {categories.map(([c, n]) => (
            <button key={c} type="button" aria-pressed={category === c}
              onClick={() => setCategory(category === c ? null : c)} className={chip(category === c)}>
              <bdi>{categoryLabel(c, lang)}</bdi> <span className="tabular-nums opacity-70">{n}</span>
            </button>
          ))}
        </div>
      )}

      {products.length === 0 ? (
        <p className="py-10 text-center text-muted-foreground">{t("quickSell.noProducts")}</p>
      ) : (
        <ul className="overflow-hidden rounded-2xl bg-card">
          {products.map((p) => {
            const price = p.minPrice === p.maxPrice ? formatMoney(p.minPrice) : `${formatMoney(p.minPrice)}–${formatMoney(p.maxPrice)}`;
            const out = p.left <= 0;
            return (
              <li key={p.key} className="relative after:absolute after:bottom-0 after:end-0 after:start-[4.5rem] after:h-px after:bg-brand-sand/70 last:after:hidden">
                <div className="grid min-h-16 grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5">
                  <ItemThumb path={p.image_path} alt={p.name} className="size-12" />
                  <div className="min-w-0">
                    <bdi className="block truncate text-[1.0625rem] font-semibold leading-snug text-brand-ink">{p.name}</bdi>
                    <span className={cn("block truncate text-sm tabular-nums", out ? "font-semibold text-brand-red" : "text-brand-meta")}>
                      {out ? t("stock.OUT") : t("sell.inStock", { count: p.left })} · {price}
                      {p.held > 0 && <span className="font-semibold text-primary"> · {t("cart.inCartNow", { count: p.held })}</span>}
                    </span>
                  </div>
                  <button type="button" disabled={out} onClick={() => add(p)}
                    aria-label={`${t("cart.addItems")}: ${p.name}`}
                    className="press grid size-11 place-items-center rounded-full bg-brand-yellow text-brand-deep disabled:bg-brand-sand disabled:text-brand-meta">
                    <Plus className="size-6" strokeWidth={2} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {cart.length > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 mx-auto w-full max-w-2xl px-3 md:bottom-4">
          <div className="overflow-hidden rounded-2xl border bg-card shadow-lg">
            {cartOpen && (
              <ul className="max-h-[36dvh] divide-y overflow-y-auto">
                {cart.map((l) => {
                  const v = names.variant(l.item.size, l.item.color);
                  return (
                    <li key={l.item.id} className="flex items-center gap-2 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <bdi className="block truncate text-sm font-medium">{l.item.name}</bdi>
                        <span className="block text-xs text-muted-foreground">
                          {v && <><bdi>{v}</bdi> · </>}{formatMoney(l.item.price_cents)}
                        </span>
                      </div>
                      <Button type="button" variant="outline" size="icon-lg" aria-label={t("common.decrease")}
                        onClick={() => setCartQty(l.item.id, l.quantity - 1)}><Minus className="size-5" strokeWidth={1.5} /></Button>
                      <span className="w-8 text-center font-semibold tabular-nums">{l.quantity}</span>
                      <Button type="button" variant="outline" size="icon-lg" aria-label={t("common.increase")}
                        disabled={l.quantity >= l.item.quantity}
                        onClick={() => setCartQty(l.item.id, l.quantity + 1)}><Plus className="size-5" strokeWidth={1.5} /></Button>
                      <span className="w-20 text-end font-semibold tabular-nums">{formatMoney(l.quantity * l.item.price_cents)}</span>
                      <button type="button" aria-label={t("cart.remove", { name: isolate(l.item.name) })}
                        onClick={() => removeFromCart(l.item.id)}
                        className="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted">
                        <Trash2 className="size-5" strokeWidth={1.5} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="flex items-center gap-2 p-2">
              <button type="button" onClick={() => setCartOpen((o) => !o)} aria-expanded={cartOpen}
                className="press flex min-h-12 flex-1 items-center gap-2 rounded-xl px-3 text-start">
                <ShoppingBag className="size-5 shrink-0 text-primary" strokeWidth={1.5} />
                <span className="font-semibold tabular-nums">{formatMoney(total)}</span>
                <span className="text-sm text-muted-foreground">{t("cart.items", { count: units })}</span>
                <ChevronDown className={cn("ms-auto size-5 text-muted-foreground transition-transform", cartOpen && "rotate-180")} strokeWidth={1.5} />
              </button>
              <Button size="lg" variant="success" className="min-h-12 px-6" onClick={() => { pay.reset(); setPayOpen(true); }}>
                {t("sellTab.charge")}
              </Button>
            </div>
          </div>
        </div>
      )}

      <Dialog open={payOpen} onOpenChange={(o) => { setPayOpen(o); if (!o) { setCharging(false); setWaiting(null); } }}>
        <DialogContent>
          {waiting ? (
            <>
              <DialogHeader>
                <DialogTitle>{t("cart.title")}</DialogTitle>
                <DialogDescription>{t("cart.items", { count: waiting.units })}</DialogDescription>
              </DialogHeader>
              <TerminalWait requestId={waiting.id} amountCents={waiting.amountCents} terminalName={waiting.terminalName}
                onBack={() => setWaiting(null)}
                onApproved={() => {
                  toast.success(t("cart.sold", { count: waiting.units }),
                    { description: `${formatMoney(waiting.amountCents)} · ${t("payments.cardTerminal")}` });
                  clearCart(); pay.reset(); setProof(null); router.refresh();
                  setTimeout(() => { setWaiting(null); setPayOpen(false); }, 900);
                }} />
            </>
          ) : charging ? (
            <>
              <DialogHeader>
                <DialogTitle>{t("cart.title")}</DialogTitle>
                <DialogDescription>{t("cart.items", { count: units })} · {formatMoney(total)}</DialogDescription>
              </DialogHeader>
              <CardCharge parts={pay.cardParts} cashCents={pay.splitCashCents} pending={pending}
                onApproved={() => checkout(true)} onBack={() => setCharging(false)} />
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>{t("cart.title")}</DialogTitle>
                <DialogDescription className="tabular-nums">{t("cart.items", { count: units })} · {formatMoney(total)}</DialogDescription>
              </DialogHeader>
              <PaymentPicker state={pay} terminals={terminals} />
              {pay.method !== "terminal" && cart[0] && (
                <ProofField value={proof} onChange={setProof} businessId={cart[0].item.business_id}
                  storeId={cart[0].item.store_id} disabled={pending} />
              )}
              <Button size="lg" variant="success" className="w-full" disabled={pending || !pay.valid} onClick={() => checkout()}>
                {pending ? t("sell.selling")
                  : !pay.method ? t("payment.select")
                  : pay.method === "terminal" ? t("payments.chargeOnTerminal", { amount: formatMoney(total) })
                  : t("cart.checkout", { total: formatMoney(total) })}
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>

      <SellDialog item={picking?.item ?? null} variants={picking?.variants ?? []} mode="cart" onClose={() => setPicking(null)} />
    </div>
  );
}
