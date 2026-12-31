"use client";
import { matchesSearch } from "@/lib/normalize";
import { ProductName } from "@/components/inventory/product-name";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ChevronDown, Minus, Plus, ScanLine, Search, ShoppingBag, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useT } from "@/i18n/client";
import { formatMoney, isolate } from "@/lib/format";
import { addToCart, cartQty, cartTotal, cartUnits, clearCart, inCart, removeFromCart, setCartQty, useCart } from "@/lib/cart";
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
import { useWorkingStoreId } from "@/lib/active-store";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { announceSale, receiptToastAction, SellDialog } from "@/components/inventory/sell-dialog";
import { ItemThumb } from "@/components/inventory/item-thumb";
import { useNames } from "@/lib/use-names";
import { CameraScanner, scanBeep, useScannerGun } from "@/components/barcodes/camera-scanner";
import { UnknownBarcodeSheet } from "@/components/barcodes/unknown-barcode-sheet";
import { searchableName } from "@/lib/color-names";
import { categoryLabel, searchableCategory, searchableTags } from "@/lib/tags";
import { clientLang } from "@/i18n/client";
import { markOwnMutation } from "@/lib/refresh-discipline";
import { useCatalogItems } from "@/lib/catalog-cache";
import { stockStatusOf } from "@/lib/catalog";
import { useRequestId } from "@/lib/request-id";

export type SellStore = { id: string; name: string; status: string };

/**
 * The Sell tab: category shelves, tap + to add (variation sheet when the
 * product has variations), cart in the footer, pay once. Payment starts
 * unselected — the seller must choose it before Confirm enables.
 */
export function SellView({ items: initialItems, stores }: { items: Item[]; stores: SellStore[] }) {
  const t = useT();
  const names = useNames();
  const actions = useActions();
  const router = useRouter();
  const cart = useCart();
  const [items, mergeItems] = useCatalogItems(
    initialItems, initialItems[0]?.business_id ?? "", stores.map((x) => x.id));
  const openStores = stores.filter((s) => s.status !== "closed");
  // Follows the top-nav store selector; no second picker here.
  const storeId = useWorkingStoreId(openStores);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  // A category shelf from the previous store may not exist in this one.
  useEffect(() => { setCategory(null); }, [storeId]);
  const [picking, setPicking] = useState<{ item: Item; variants: Item[] } | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const checkoutRequest = useRequestId();
  const checkoutBusy = useRef(false);
  const [proof, setProof] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<{ id: string; amountCents: number; terminalName: string; units: number } | null>(null);
  const [charging, setCharging] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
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
    return allProducts
      .filter((p) => !category || p.category === category)
      .filter((p) => matchesSearch(q, [
        p.name, p.alt_name, searchableCategory(p.category),
        ...p.variants.flatMap((v) => [v.sku, searchableName(v.size), searchableName(v.color), searchableTags(v.tags), v.brand]),
      ]))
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

  /**
   * A scanned code (scanner gun or camera): add one of that exact item from
   * the active store to the cart. Repeat scans add one more each time, never
   * past stock. Returns false only when no item in this store has the code,
   * so the search box can tell a scan apart from a typed search.
   */
  const addByCode = (code: string): boolean => {
    const c = code.trim().toLowerCase();
    if (!c) return false;
    const matches = items.filter((i) => i.store_id === storeId && !i.archived && (i.sku ?? "").toLowerCase() === c);
    if (!matches.length) {
      // Unknown here: offer copy-from-other-store / add new / link instead
      // of a dead-end toast.
      scanBeep(false);
      setUnknownCode(code.trim());
      return false;
    }
    // Prefer a match that still has stock beyond what the cart already holds.
    const item = matches.find((i) => i.quantity > cartQty(i.id)) ?? matches[0];
    const v = names.variant(item.size, item.color);
    const label = `${isolate(item.name)}${v ? ` (${v})` : ""}`;
    if (item.quantity <= 0) {
      scanBeep(false);
      toast.error(t("scan.outOfStock", { name: label }));
      return true;
    }
    const before = cartQty(item.id);
    const now = addToCart(item, 1); // capped at stock in the cart store
    if (now === before) {
      scanBeep(false);
      toast.warning(t("scan.noMore", { name: label }));
      return true;
    }
    scanBeep(true);
    toast.success(t("scan.added", { name: label }), {
      description: `${formatMoney(item.price_cents)} · ${t("cart.inCartNow", { count: now })}`,
    });
    return true;
  };

  // Scanner gun on the Sell tab: no focus needed and focus never moves.
  // Paused while the payment dialog or variation sheet owns the screen, so a
  // scan cannot add behind them; QuickSell stands down on /sell (see there)
  // so one scan never adds twice.
  const scanBlocked = payOpen || picking !== null || waiting !== null || charging || unknownCode !== null;
  useScannerGun((code) => { addByCode(code); }, !scanBlocked);
  useEffect(() => { if (scanBlocked) setScanning(false); }, [scanBlocked]);

  const checkout = (cardApproved = false) => {
    if (!cart.length || !pay.valid || !pay.method || checkoutBusy.current) return;
    const method = pay.method;
    if (pay.cardCents > 0 && !cardApproved) { setCharging(true); return; }
    checkoutBusy.current = true;
    startTransition(async () => {
     try {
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
      const lines = cart.map((l) => ({ itemId: l.item.id, quantity: l.quantity }));
      const payment = pay.input();
      const res = await actions.sellCart({
        lines, payment, proofPath: proof,
        requestId: checkoutRequest.idFor(JSON.stringify({ lines, payment, proof })),
      });
      if (!res.ok) { toast.error(res.error); return; }
      const r = res.data!;
      toast.success(t("cart.sold", { count: r.lines.reduce((n, l) => n + l.quantity_sold, 0) }), {
        description: `${formatMoney(r.total_cents)} · ${t(`payment.${method}`)}`,
        ...receiptToastAction(r.receipt, formatMoney(r.total_cents), t),
      });
      // Patch sold quantities into catalog state at once; the atomic
      // sell RPC already enforced stock server-side.
      mergeItems(r.lines.flatMap((l) => {
        const prev = items.find((i) => i.id === l.item_id);
        return prev ? [{ ...prev, quantity: l.quantity_after, stock_status: stockStatusOf(l.quantity_after, prev.low_stock_threshold) }] : [];
      }));
      r.lines.forEach((l) => announceSale(l, method, t, true));
      checkoutRequest.reset();
      clearCart(); pay.reset(); setProof(null); setCharging(false); setPayOpen(false); setCartOpen(false);
      // No router.refresh: the sell action revalidates /sell, so its
      // response already carries the updated stock (demo state is reactive).
     } finally { checkoutBusy.current = false; }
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
      </div>

      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="absolute start-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("quickSell.searchPlaceholder")}
            className="h-12 rounded-xl bg-brand-sand/50 ps-10" type="search" enterKeyHint="search"
            autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              // A scanner gun typing into the search box: Enter adds the item
              // only on an exact code match in this store and clears the box.
              // A typed search that matches no code just hides the keyboard.
              const c = q.trim().toLowerCase();
              const exact = c.length > 0 && items.some((i) => i.store_id === storeId && !i.archived && (i.sku ?? "").toLowerCase() === c);
              if (exact && addByCode(q)) setQ("");
              e.currentTarget.blur();
            }} />
        </div>
        <Button type="button" data-testid="sell-scan-button" variant={scanning ? "default" : "outline"}
          aria-pressed={scanning} onClick={() => setScanning((v) => !v)}
          className="h-12 shrink-0 rounded-xl px-4">
          <ScanLine className="size-5" strokeWidth={1.5} /> {t("scan.button")}
        </Button>
      </div>

      {scanning ? (
        <CameraScanner onCode={(code) => { if (!addByCode(code)) setScanning(false); }} onClose={() => setScanning(false)} />
      ) : (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <ScanLine className="size-4 shrink-0" strokeWidth={1.5} /> {t("scan.ready")}
        </p>
      )}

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
                    <ProductName name={p.name} altName={p.alt_name}
                      nameClassName="text-[1.0625rem] font-semibold leading-snug text-brand-ink" />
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
                  clearCart(); pay.reset(); setProof(null); markOwnMutation(); router.refresh();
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

      <UnknownBarcodeSheet code={unknownCode} items={items} stores={stores} storeId={storeId}
        onClose={() => setUnknownCode(null)}
        onLinked={(item) => {
          // They scanned it to sell it: linking puts one in the cart.
          const v = names.variant(item.size, item.color);
          const label = `${isolate(item.name)}${v ? ` (${v})` : ""}`;
          const before = cartQty(item.id);
          const now = addToCart(item, 1);
          if (now === before) toast.warning(t(item.quantity <= 0 ? "scan.outOfStock" : "scan.noMore", { name: label }));
          else toast.success(t("scan.added", { name: label }), {
            description: `${formatMoney(item.price_cents)} · ${t("cart.inCartNow", { count: now })}`,
          });
        }} />
    </div>
  );
}
