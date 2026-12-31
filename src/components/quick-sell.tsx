"use client";

import { matchesSearch } from "@/lib/normalize";
import { ProductName } from "@/components/inventory/product-name";

import { searchableCategory, searchableTags } from "@/lib/tags";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ArrowLeft, Minus, Plus, ScanLine, Search, ShoppingBag, ShoppingCart, Trash2 } from "lucide-react";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Spinner } from "@astryxdesign/core/Spinner";
import { toast } from "sonner";
import { useT } from "@/i18n/client";
import { createClient } from "@/lib/supabase/client";
import { formatMoney, isolate } from "@/lib/format";
import { addToCart, cartQty, cartTotal, cartUnits, clearCart, inCart, onOpenCart, onOpenSell, openCart, refreshCart, removeFromCart, setCartQty, useCart } from "@/lib/cart";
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
import { resolveWorkingStoreId, useActiveStore, useWorkingStoreId } from "@/lib/active-store";
import { useSellTarget } from "@/lib/sell-target";
import { usePathname } from "next/navigation";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { announceSale, receiptToastAction, SellDialog } from "@/components/inventory/sell-dialog";
import { ItemThumb } from "@/components/inventory/item-thumb";
import { CameraScanner, scanBeep, useScannerGun } from "@/components/barcodes/camera-scanner";
import { StockBadge } from "@/components/stock-badge";
import { useNames } from "@/lib/use-names";
import { searchableName } from "@/lib/color-names";
import { markOwnMutation } from "@/lib/refresh-discipline";
import { fetchAllPages, ITEM_COLUMNS, ITEM_COLUMNS_CORE, ITEM_COLUMNS_NO_ALT, missingColumn, normalizeItem, stockStatusOf } from "@/lib/catalog";
import { mergeCatalogRows, seedCatalog } from "@/lib/catalog-cache";
import { useRequestId } from "@/lib/request-id";

export type QuickSellStore = { id: string; name: string; status: string };
export type QuickSellData = { items: Item[]; stores: QuickSellStore[] };
export type QuickSellLoader = () => Promise<QuickSellData>;

/**
 * Database mode: what the signed-in user can see (RLS-scoped), loaded fresh
 * when opened. Slim columns, range-paginated — the old unbounded select("*")
 * truncated at 1,000 rows and re-downloaded the whole catalog (BIN-02/10).
 */
export const loadFromDatabase: QuickSellLoader = async () => {
  const supabase = createClient();
  const load = (columns: string) => fetchAllPages<Record<string, unknown>>((from, to) =>
    supabase.from("items_with_status").select(columns).eq("archived", false)
      .order("name").order("id").range(from, to) as never);
  const [itemsRes, stores] = await Promise.all([
    load(ITEM_COLUMNS).then(async (r) => {
      if (r.error && missingColumn(r.error)) r = await load(ITEM_COLUMNS_NO_ALT);
      if (r.error && missingColumn(r.error)) r = await load(ITEM_COLUMNS_CORE);
      return r;
    }),
    supabase.from("stores").select("id, name, status, business_id").order("name"),
  ]);
  if (itemsRes.error || stores.error) throw itemsRes.error ?? stores.error;
  const items = itemsRes.rows.map(normalizeItem);
  const storeRows = (stores.data ?? []) as (QuickSellStore & { business_id: string })[];
  if (storeRows[0]) seedCatalog(storeRows[0].business_id, storeRows.map((x) => x.id), items);
  return { items, stores: storeRows };
};

/**
 * Floating Sell button shown on every page. Pick products one by one into a
 * cart (color, size, quantity each), then pay once for everything.
 */
export function QuickSell({ load }: { load: QuickSellLoader }) {
  const names = useNames();
  const t = useT();
  const actions = useActions();
  const cart = useCart();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"browse" | "cart">("browse");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [data, setData] = useState<QuickSellData | null>(null);
  const [q, setQ] = useState("");
  // While the phone keyboard is up, the results list shrinks so the sheet
  // (and the Sell button under it) stays visible above the keyboard.
  const [searchFocused, setSearchFocused] = useState(false);
  const [picking, setPicking] = useState<{ item: Item; variants: Item[] } | null>(null);
  const [pending, startTransition] = useTransition();
  const checkoutRequest = useRequestId();
  const checkoutBusy = useRef(false);
  const { activeStoreId } = useActiveStore();
  // Follows the top-nav store selector; no second picker in this sheet.
  const storeId = useWorkingStoreId(data?.stores ?? []);
  const total = cartTotal(cart);
  const units = cartUnits(cart);
  const pay = usePayment(total);
  // Card terminals: only when everything in the cart comes from one store.
  const cartStore = cart.length && cart.every((l) => l.item.store_id === cart[0].item.store_id) ? cart[0].item.store_id : null;
  const terminals = useTerminals(cartStore);
  const [waiting, setWaiting] = useState<{ id: string; amountCents: number; terminalName: string; units: number } | null>(null);
  // Card typed into a stand-alone terminal: show the amount, save once approved.
  const [charging, setCharging] = useState(false);
  useEffect(() => { if (!open) setCharging(false); }, [open]);
  const router = useRouter();
  const [proof, setProof] = useState<string | null>(null);
  const pathname = usePathname();
  // On a product or color page, the button sells that product directly.
  const target = useSellTarget();
  const [directSell, setDirectSell] = useState<{ item: Item; variants: Item[] } | null>(null);
  const [scanning, setScanning] = useState(false);
  useEffect(() => { if (!open) setScanning(false); }, [open]);

  /** A scanned code: find that item in the store and put one in the cart. */
  const addByCode = (code: string, items: Item[], store: string) => {
    const c = code.trim().toLowerCase();
    const item = items.find((i) => i.store_id === store && !i.archived && (i.sku ?? "").toLowerCase() === c);
    if (!item) { scanBeep(false); toast.error(t("scan.notFound", { code })); return false; }
    const v = names.variant(item.size, item.color);
    const label = `${isolate(item.name)}${v ? ` (${v})` : ""}`;
    if (item.quantity <= 0) { scanBeep(false); toast.error(t("scan.outOfStock", { name: label })); return false; }
    const before = cartQty(item.id);
    const now = addToCart(item, 1);
    if (now === before) { scanBeep(false); toast.warning(t("scan.noMore", { name: label })); return false; }
    scanBeep(true);
    toast.success(t("scan.added", { name: label }), {
      description: `${formatMoney(item.price_cents)} · ${t("cart.items", { count: units + 1 })}`,
      action: { label: t("cart.view"), onClick: () => openCart() },
    });
    return true;
  };

  // A scanner gun used while the sell sheet is closed: add straight to the cart.
  // On the Sell tab the tab itself owns the gun (its items are already loaded
  // for the active store), so this stands down there — one scan, one add.
  // Same on Quick setup / Add pieces, where a scan adopts the maker's
  // barcode onto the variation being added instead of selling.
  useScannerGun(async (code) => {
    if (open && view === "browse" && data) { addByCode(code, data.items, storeId); return; }
    try {
      const d = data ?? (await load());
      if (!data) setData({ ...d, stores: d.stores.filter((x) => x.status !== "closed") });
      const open_ = d.stores.filter((x) => x.status !== "closed");
      const store = resolveWorkingStoreId(activeStoreId, open_);
      addByCode(code, d.items, store);
    } catch {
      toast.error(t("quickSell.loadFailed"));
    }
  }, pathname !== "/sell" && pathname !== "/inventory/setup" && pathname !== "/inventory/add");

  const openPicker = async (startOn: "browse" | "cart" = "browse") => {
    setOpen(true);
    setView(startOn);
    setQ("");
    setLoading(true);
    setLoadError(false);
    try {
      const d = await load();
      const openStores = d.stores.filter((s) => s.status !== "closed");
      setData({ ...d, stores: openStores });
      refreshCart(d.items); // latest prices and stock for what's already in the cart
    } catch {
      // Stay open with an error + retry; never an empty product list.
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  // "View cart" from any sell sheet's toast.
  useEffect(() => onOpenCart(() => { void openPicker("cart"); }));
  // Dashboard Sell button lands straight on product browse.
  useEffect(() => onOpenSell(() => { void openPicker("browse"); }));

  const products = useMemo(() => {
    if (!data || !storeId) return [] as (Product & { held: number; left: number })[];
    return groupProducts(data.items.filter((i) => i.store_id === storeId))
      .filter((p) => matchesSearch(q, [
        p.name, p.alt_name, searchableCategory(p.category),
        ...p.variants.flatMap((v) => [v.sku, searchableName(v.size), searchableName(v.color), searchableTags(v.tags), v.brand]),
      ]))
      .map((p) => {
        // What's in the cart is set aside: show what's left, and drop products that are all in the cart.
        const held = p.variants.reduce((n, v) => n + Math.min(v.quantity, inCart(cart, v.id)), 0);
        return { ...p, held, left: p.quantity - held };
      })
      .filter((p) => !(p.held > 0 && p.left === 0))
      .sort((a, b) => Number(b.left > 0) - Number(a.left > 0) || a.name.localeCompare(b.name));
  }, [data, storeId, q, cart]);

  // Picking a product: the dialog steps aside for the variation sheet, then comes back.
  const pick = (p: Product) => {
    // Hide the phone keyboard before the size/quantity sheet opens.
    (document.activeElement as HTMLElement | null)?.blur();
    const left = (v: Item) => v.quantity - inCart(cart, v.id);
    const first = [...p.variants].sort((a, b) => Number(left(b) > 0) - Number(left(a) > 0))[0];
    setOpen(false);
    setPicking({ item: first, variants: p.variants });
  };
  const donePicking = () => { setPicking(null); setOpen(true); };

  const checkout = (cardApproved = false) => {
    if (!cart.length || !pay.valid || !pay.method || checkoutBusy.current) return;
    const method = pay.method;
    if (pay.cardCents > 0 && !cardApproved) { setCharging(true); return; }
    checkoutBusy.current = true;
    startTransition(async () => {
     try {
      if (method === "terminal") {
        const req = await actions.createPaymentRequest({ terminalId: pay.terminalId, lines: cart.map((l) => ({ itemId: l.item.id, quantity: l.quantity })) });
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
      mergeCatalogRows(r.lines.flatMap((l) => {
        const prev = data?.items.find((i) => i.id === l.item_id) ?? cart.find((c) => c.item.id === l.item_id)?.item;
        return prev ? [{ ...prev, quantity: l.quantity_after, stock_status: stockStatusOf(l.quantity_after, prev.low_stock_threshold) }] : [];
      }));
      if (data) setData({ ...data, items: data.items.map((i) => {
        const line = r.lines.find((l) => l.item_id === i.id);
        return line ? { ...i, quantity: line.quantity_after, stock_status: stockStatusOf(line.quantity_after, i.low_stock_threshold) } : i;
      }) });
      r.lines.forEach((l) => announceSale(l, method, t, true)); // low / out warnings only
      checkoutRequest.reset();
      clearCart();
      pay.reset();
      setProof(null);
      setCharging(false);
      setOpen(false);
     } finally { checkoutBusy.current = false; }
    });
  };

  // Quick setup has its own bottom save bar; selling isn't needed there.
  // On rack photos every item sells by tapping it, and the button would cover the rack.
  // Inventory rows each carry their own Sell button, so the floating one
  // would only overlap them; it stays on every other screen.
  const hidden = true || pathname === "/sales" || pathname === "/inventory" || pathname.startsWith("/inventory/setup") || pathname.startsWith("/inventory/add")
    || pathname.startsWith("/messages") || pathname.includes("/inventory/racks");

  return (
    <>
      {!hidden && <button
        type="button"
        data-print-hide
        onClick={() => (target ? setDirectSell(target) : openPicker(cart.length ? "cart" : "browse"))}
        aria-label={target ? t("sell.title", { name: target.item.name }) : cart.length ? t("cart.buttonWithCount", { count: units }) : t("quickSell.button")}
        className={cn(
          "fixed z-40 flex min-h-[52px] items-center gap-2 rounded-lg bg-primary px-5 py-3.5 text-base font-semibold text-white",
          "end-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] md:end-6 md:bottom-6",
          "hover:bg-brand-green-deep transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        )}
      >
        {cart.length && !target ? <ShoppingCart className="size-5" strokeWidth={1.5} /> : <ShoppingBag className="size-5" strokeWidth={1.5} />} {t("quickSell.button")}
        {cart.length > 0 && !target && (
          <span className="min-w-6 rounded-md bg-white px-1.5 text-center text-sm font-semibold leading-6 tabular-nums text-primary">{units}</span>
        )}
      </button>}

      <Dialog open={open} onOpenChange={setOpen}>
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
                  toast.success(t("cart.sold", { count: waiting.units }), { description: `${formatMoney(waiting.amountCents)} · ${t("payments.cardTerminal")}` });
                  clearCart(); pay.reset(); setProof(null); markOwnMutation(); router.refresh();
                  setTimeout(() => { setWaiting(null); setOpen(false); }, 900);
                }} />
            </>
          ) : charging && view === "cart" && cart.length > 0 ? (
            <>
              <DialogHeader>
                <DialogTitle>{t("cart.title")}</DialogTitle>
                <DialogDescription>{t("cart.items", { count: units })} · {formatMoney(total)}</DialogDescription>
              </DialogHeader>
              <CardCharge parts={pay.cardParts} cashCents={pay.splitCashCents} pending={pending}
                onApproved={() => checkout(true)} onBack={() => setCharging(false)} />
            </>
          ) : view === "cart" ? (
            <>
              <DialogHeader>
                <DialogTitle>{t("cart.title")}</DialogTitle>
                <DialogDescription className="sr-only">{t("cart.note")}</DialogDescription>
              </DialogHeader>
              {cart.length === 0 ? (
                <EmptyState isCompact title={t("cart.empty")} icon={<ShoppingCart className="size-8" strokeWidth={1.5} />}
                  actions={<Button variant="outline" onClick={() => setView("browse")}><Plus className="size-5" strokeWidth={1.5} /> {t("cart.addItems")}</Button>} />
              ) : (
                <ul className="max-h-[40dvh] divide-y overflow-y-auto rounded-lg border bg-card">
                  {cart.map((l) => {
                    const v = names.variant(l.item.size, l.item.color);
                    return (
                      <li key={l.item.id} className="grid gap-2 px-3 py-2.5">
                        <div className="flex items-start gap-3">
                          <ItemThumb path={l.item.variation_image_path ?? l.item.variant_image_path ?? l.item.image_path} alt={l.item.name} className="size-11 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <bdi className="block font-medium leading-tight">{l.item.name}</bdi>
                            <span className="block text-xs text-muted-foreground">
                              {v && <><bdi>{v}</bdi> · </>}{t("sales.each", { price: formatMoney(l.item.price_cents) })}
                            </span>
                          </div>
                          <span className="shrink-0 font-semibold tabular-nums">{formatMoney(l.quantity * l.item.price_cents)}</span>
                        </div>
                        <div className="flex items-center gap-2 ps-14">
                          <Button type="button" variant="outline" size="icon-lg" aria-label={t("common.decrease")}
                            onClick={() => setCartQty(l.item.id, l.quantity - 1)}><Minus className="size-5" strokeWidth={1.5} /></Button>
                          <span className="w-10 text-center text-lg font-semibold tabular-nums">{l.quantity}</span>
                          <Button type="button" variant="outline" size="icon-lg" aria-label={t("common.increase")}
                            disabled={l.quantity >= l.item.quantity} onClick={() => setCartQty(l.item.id, l.quantity + 1)}><Plus className="size-5" strokeWidth={1.5} /></Button>
                          <Button type="button" variant="ghost" size="sm" className="ms-auto text-muted-foreground"
                            aria-label={t("cart.remove", { name: isolate(l.item.name) })} onClick={() => removeFromCart(l.item.id)}>
                            <Trash2 className="size-5" strokeWidth={1.5} /> {t("cart.removeShort")}
                          </Button>
                        </div>
                        {l.quantity >= l.item.quantity && (
                          <p className="ps-14 text-xs tabular-nums text-muted-foreground">{t("sell.inStock", { count: l.item.quantity })}</p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {cart.length > 0 && (
                <>
                  <div className="flex items-baseline justify-between border-y py-2.5">
                    <span className="text-sm">{t("cart.items", { count: units })}</span>
                    <span className="text-xl font-semibold tabular-nums">{formatMoney(total)}</span>
                  </div>
                  <PaymentPicker state={pay} terminals={terminals} />
                  {pay.method !== "terminal" && <ProofField value={proof} onChange={setProof} businessId={cart[0]?.item.business_id}
                    storeId={cart[0]?.item.store_id} disabled={pending} />}
                </>
              )}
              <div className="grid gap-2">
                {cart.length > 0 && (
                  <Button size="lg" variant="success" className="w-full" disabled={pending || !pay.valid} onClick={() => checkout()}>
                    {pending ? t("sell.selling") : !pay.method ? t("payment.select") : pay.method === "terminal"
                      ? t("payments.chargeOnTerminal", { amount: formatMoney(total) }) : t("cart.checkout", { total: formatMoney(total) })}
                  </Button>
                )}
                <div className="flex gap-2">
                  <Button variant="outline" className="flex-1" onClick={() => setView("browse")}>
                    <Plus className="size-5" strokeWidth={1.5} /> {t("cart.addItems")}
                  </Button>
                  {cart.length > 0 && (
                    <Button variant="ghost" className="text-destructive" onClick={() => clearCart()}>{t("cart.clear")}</Button>
                  )}
                </div>
              </div>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>{t("quickSell.title")}</DialogTitle>
                <DialogDescription className="sr-only">{t("cart.browseNote")}</DialogDescription>
              </DialogHeader>
              {loadError && !data ? (
                <div className="grid justify-items-center gap-3 py-10 text-center">
                  <p role="alert" className="text-sm text-muted-foreground">{t("quickSell.loadFailed")}</p>
                  <Button type="button" variant="outline" onClick={() => void openPicker(view)}>
                    {t("common.retry")}
                  </Button>
                </div>
              ) : loading || !data ? (
                <div className="grid place-items-center py-10" role="status" aria-busy="true">
                  <Spinner size="lg" aria-label={t("common.loading")} label={t("common.loading")} />
                </div>
              ) : data.stores.length === 0 ? (
                <EmptyState isCompact title={t("quickSell.noStores")} icon={<ShoppingBag className="size-8" strokeWidth={1.5} />} />
              ) : (
                <div className="grid gap-3">
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Search className="absolute start-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
                      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("quickSell.searchPlaceholder")} className="ps-10"
                        type="search" enterKeyHint="search" autoComplete="off" autoCorrect="off"
                        onFocus={(e) => {
                          setSearchFocused(true);
                          // Keep the search box and first results above the keyboard.
                          e.currentTarget.scrollIntoView({ block: "start", behavior: "smooth" });
                        }}
                        onBlur={() => setSearchFocused(false)}
                        onKeyDown={(e) => {
                          if (e.key !== "Enter") return;
                          // A scanner gun typing into the search box: Enter adds the exact code.
                          if (q.trim() && addByCode(q, data.items, storeId)) setQ("");
                          // Either way, Enter hides the keyboard so the results
                          // and the cart button are fully visible for tapping.
                          e.currentTarget.blur();
                        }} />
                    </div>
                    <Button type="button" variant={scanning ? "default" : "outline"} onClick={() => setScanning((v) => !v)}>
                      <ScanLine className="size-5" strokeWidth={1.5} /> {t("scan.button")}
                    </Button>
                  </div>
                  {scanning && (
                    <CameraScanner onCode={(code) => addByCode(code, data.items, storeId)} onClose={() => setScanning(false)} />
                  )}
                  {products.length === 0 ? (
                    <EmptyState isCompact title={t("quickSell.noProducts")} icon={<Search className="size-8" strokeWidth={1.5} />} />
                  ) : (
                    <ul className={cn(
                      "divide-y overflow-y-auto rounded-lg border bg-card transition-[max-height] duration-200",
                      searchFocused ? "max-h-[26dvh]" : "max-h-[45dvh]",
                    )}>
                      {products.map((p) => {
                        return (
                          <li key={p.key}>
                            <div className={cn("flex min-h-12 w-full items-center gap-3 px-3 py-2.5 text-start transition-colors", p.left === 0 ? "bg-muted/50 text-muted-foreground" : "hover:bg-muted")}>
                              <button type="button" disabled={p.left === 0} onClick={() => pick(p)}
                                aria-label={`${t("cart.addItems")}: ${p.name}`}
                                className="press shrink-0">
                                <ItemThumb path={p.image_path} alt={p.name} className="size-11" />
                              </button>
                              <span className="min-w-0 flex-1">
                                <ProductName name={p.name} altName={p.alt_name} nameClassName="font-medium" />
                                <span className="block text-xs tabular-nums text-muted-foreground">
                                  {p.minPrice === p.maxPrice ? formatMoney(p.minPrice) : `${formatMoney(p.minPrice)}–${formatMoney(p.maxPrice)}`}
                                  {" · "}{t("sell.inStock", { count: p.left })}
                                </span>
                              </span>
                              {p.held > 0 && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-brand-mint px-2 py-0.5 text-xs font-semibold tabular-nums text-primary">
                                  <ShoppingCart className="size-5" strokeWidth={1.5} /> {p.held}
                                </span>
                              )}
                              {p.status !== "OK" && <StockBadge status={p.status} />}
                              <button type="button" disabled={p.left === 0} onClick={() => pick(p)}
                                aria-label={`${t("cart.addItems")}: ${p.name}`}
                                className="press grid size-11 shrink-0 place-items-center rounded-full bg-brand-yellow text-brand-deep disabled:bg-brand-sand disabled:text-brand-meta">
                                <Plus className="size-5" strokeWidth={2} />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
              {cart.length > 0 && (
                <Button size="lg" variant="success" className="w-full" onClick={() => setView("cart")}>
                  <ShoppingCart className="size-5" strokeWidth={1.5} /> {t("cart.review", { count: units, total: formatMoney(total) })}
                  <ArrowLeft className="ms-auto size-5 rtl:rotate-0 ltr:rotate-180" strokeWidth={1.5} />
                </Button>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      <SellDialog item={picking?.item ?? null} variants={picking?.variants ?? []} mode="cart" onClose={donePicking} />
      <SellDialog item={directSell?.item ?? null} variants={directSell?.variants ?? []} onClose={() => setDirectSell(null)} />
    </>
  );
}
