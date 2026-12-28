"use client";

import { useStockT } from "@/lib/stock-words";
import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ExternalLink, MapPin, Pencil, Printer, ShoppingBag, Tag } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BrandInput } from "@/components/inventory/brand-input";
import { ItemThumb } from "@/components/inventory/item-thumb";
import { TagChips } from "@/components/inventory/tag-picker";
import { SellDialog } from "@/components/inventory/sell-dialog";
import { useActions } from "@/lib/actions-context";
import { addToCart, inCart, openCart, removeFromCart, useCart } from "@/lib/cart";
import { useRefresh } from "@/lib/nav-progress";
import { cn } from "@/lib/utils";
import { formatDate, formatMoney, isolate, parseMoneyToCents } from "@/lib/format";
import { categoryLabel } from "@/lib/tags";
import { ageBand, daysOut, storeModule } from "@/lib/store-modules";
import { useStoreType } from "@/lib/active-store";
import { productHref } from "@/lib/product-links";
import { useLang, useT } from "@/i18n/client";
import type { Item, Role } from "@/lib/types";
import { AGE_STYLE } from "./age-style";

const MARKDOWNS = [10, 20, 30, 50];

/** Price after taking a percentage off, to the whole shekel. */
export const markedDown = (cents: number, pct: number) => Math.max(100, Math.round((cents * (100 - pct)) / 100 / 100) * 100);

/**
 * One piece, big: everything needed at the rail or the counter. Sell it now,
 * put it in the bag with others, take money off, or note which rack it's on.
 */
export function PieceSheet({ item, role, sold, onClose, brands = [] }: {
  item: Item | null;
  role: Role;
  sold?: { at: string; cents: number };
  onClose: () => void;
  /** Brands already used, offered when editing. */
  brands?: string[];
}) {
  const t = useT();
  const st = useStockT();
  const lang = useLang();
  const actions = useActions();
  const mod = storeModule(useStoreType());
  const [refresh] = useRefresh();
  const [selling, setSelling] = useState<Item | null>(null);
  const [pending, start] = useTransition();
  const [location, setLocation] = useState("");
  const [customPrice, setCustomPrice] = useState("");
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [brand, setBrand] = useState("");
  useEffect(() => { setLocation(item?.location ?? ""); setCustomPrice(""); }, [item?.id, item?.location]);
  useEffect(() => { setTitle(item?.name ?? ""); setBrand(item?.brand ?? ""); setEditing(false); }, [item?.id, item?.name, item?.brand]);

  const cart = useCart();
  if (!item && !selling) return null;
  const days = item ? daysOut(item.created_at) : null;
  const inStock = !!item && item.quantity > 0;
  const bagged = !!item && inCart(cart, item.id) >= item.quantity;

  const setPrice = (cents: number) => {
    if (!item || cents === item.price_cents) return;
    start(async () => {
      const r = await actions.saveItemEdit({ itemId: item.id, changes: { price_cents: cents }, reason: st("rack.markdownReason") });
      if (!r.ok) { toast.error(r.error); return; }
      toast.success(r.data === "requested" ? r.message : st("rack.priceNow", { price: formatMoney(cents) }));
      setCustomPrice("");
      refresh();
    });
  };
  const saveLocation = () => {
    if (!item || location.trim() === (item.location ?? "")) return;
    start(async () => {
      const r = await actions.saveItemEdit({ itemId: item.id, changes: { location: location.trim() } });
      if (!r.ok) { toast.error(r.error); return; }
      toast.success(r.message);
      refresh();
    });
  };
  const saveDetails = () => {
    if (!item) return;
    const changes: { name?: string; brand?: string } = {};
    if (title.trim() && title.trim() !== item.name) changes.name = title.trim();
    if (brand.trim() !== (item.brand ?? "")) changes.brand = brand.trim();
    if (!Object.keys(changes).length) { setEditing(false); return; }
    start(async () => {
      const r = await actions.saveItemEdit({ itemId: item.id, changes });
      if (!r.ok) { toast.error(r.error); return; }
      toast.success(r.message);
      setEditing(false);
      refresh();
    });
  };
  const bag = () => {
    if (!item || bagged) return;
    addToCart(item, 1);
    toast.success(st("rack.inBag", { name: isolate(item.name) }), { action: { label: t("cart.view"), onClick: () => openCart() } });
    onClose();
  };

  return (
    <>
      <Dialog open={!!item && !selling} onOpenChange={(o) => { if (!o) onClose(); }}>
        {item && (
          <DialogContent className="max-h-[92dvh] gap-3 overflow-y-auto p-0 sm:max-w-md">
            <div className="relative">
              <ItemThumb path={item.image_path} alt={item.name} className="aspect-square w-full rounded-none border-0" />
              {mod.tracksAge && days !== null && inStock && (
                <span className={cn("absolute bottom-2 start-2 rounded-md px-2.5 py-1 text-xs font-semibold tabular-nums", AGE_STYLE[ageBand(days)])}>
                  {st("rack.onRackFor", { count: days })}
                </span>
              )}
            </div>
            <div className="grid gap-3 px-4 pb-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  {item.brand && <p className="truncate text-xs font-semibold text-muted-foreground" data-testid="piece-brand"><bdi>{item.brand}</bdi></p>}
                  <DialogTitle className="flex items-center gap-1 text-lg">
                    <bdi className="truncate">{item.name}</bdi>
                    <button type="button" onClick={() => setEditing((e) => !e)} aria-expanded={editing} aria-label={t("pieces.details")}
                      className="grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" data-testid="edit-details">
                      <Pencil className="size-5" strokeWidth={1.5} />
                    </button>
                  </DialogTitle>
                  <DialogDescription className="text-sm">
                    {[categoryLabel(item.category, lang), item.sku].filter(Boolean).join(" · ")}
                  </DialogDescription>
                </div>
                <span className="text-2xl font-semibold tabular-nums">{formatMoney(item.price_cents)}</span>
              </div>
              <TagChips tags={item.tags} max={20} />

              {editing && (
                <form className="grid gap-2 rounded-lg border bg-card p-3" onSubmit={(e) => { e.preventDefault(); saveDetails(); }}>
                  <div className="grid gap-1.5">
                    <Label htmlFor="sheet-title">{t("pieces.titleShort")}</Label>
                    <Input id="sheet-title" value={title} maxLength={200} dir="auto" onChange={(e) => setTitle(e.target.value)} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="sheet-brand">{t("pieces.brandShort")}</Label>
                    <BrandInput id="sheet-brand" value={brand} onChange={setBrand} brands={brands} placeholder={t("pieces.brandPlaceholder")} />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="ghost" onClick={() => setEditing(false)}>{t("common.cancel")}</Button>
                    <Button type="submit" disabled={pending || !title.trim()}>{t("common.save")}</Button>
                  </div>
                  {role !== "owner" && <p className="text-xs text-muted-foreground">{t("pieces.titleApproval")}</p>}
                </form>
              )}

              {inStock && bagged ? (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-brand-mint px-3 py-2 text-sm font-medium text-emerald-900 dark:bg-brand-deep dark:text-emerald-100" data-testid="piece-in-bag">
                  <ShoppingBag className="size-5 shrink-0" strokeWidth={1.5} /> <span className="flex-1">{t("cart.allInCart")}</span>
                  <Button size="sm" variant="ghost" onClick={() => { removeFromCart(item.id); }}>{t("cart.removeShort")}</Button>
                  <Button size="sm" variant="outline" onClick={() => { onClose(); openCart(); }}>{t("cart.view")}</Button>
                </div>
              ) : inStock ? (
                <div className="grid grid-cols-[1fr_auto] gap-2">
                  <Button size="lg" className="w-full" onClick={() => setSelling(item)} data-testid="piece-sell">
                    {st("rack.sellFor", { price: formatMoney(item.price_cents) })}
                  </Button>
                  <Button size="lg" variant="outline" onClick={bag} aria-label={st("rack.addToBag")} title={st("rack.addToBag")}>
                    <ShoppingBag className="size-5" strokeWidth={1.5} />
                  </Button>
                </div>
              ) : (
                <p className="rounded-lg border bg-card px-3 py-2 text-sm tabular-nums">
                  {sold ? st("rack.soldOn", { date: formatDate(sold.at, lang === "he" ? "he-IL" : "en-US"), price: formatMoney(sold.cents) }) : st("rack.soldShort")}
                </p>
              )}

              {inStock && (
                <section className="grid gap-1.5" aria-label={st("rack.markdown")}>
                  <span className="flex items-center gap-1.5 text-sm font-medium"><Tag className="size-5" strokeWidth={1.5} /> {st("rack.markdown")}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {MARKDOWNS.map((pct) => (
                      <button key={pct} type="button" disabled={pending} onClick={() => setPrice(markedDown(item.price_cents, pct))}
                        className="min-h-11 rounded-md border bg-card px-3 text-sm tabular-nums hover:bg-muted disabled:opacity-50">
                        −{pct}% <span className="text-muted-foreground">→ {formatMoney(markedDown(item.price_cents, pct))}</span>
                      </button>
                    ))}
                  </div>
                  <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const c = parseMoneyToCents(customPrice); if (c > 0) setPrice(c); }}>
                    <Input inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" value={customPrice} onChange={(e) => setCustomPrice(e.target.value)} placeholder={st("rack.newPrice")} aria-label={st("rack.newPrice")} />
                    <Button type="submit" variant="outline" disabled={pending || !(parseMoneyToCents(customPrice) > 0)}>{t("common.save")}</Button>
                  </form>
                  {role !== "owner" && <p className="text-xs text-muted-foreground">{st("rack.markdownApproval")}</p>}
                </section>
              )}

              {mod.tracksLocation && (
                <form className="grid gap-1.5" onSubmit={(e) => { e.preventDefault(); saveLocation(); }}>
                  <label htmlFor="piece-location" className="flex items-center gap-1.5 text-sm font-medium"><MapPin className="size-5" strokeWidth={1.5} /> {st("pieces.location")}</label>
                  <div className="flex gap-2">
                    <Input id="piece-location" value={location} maxLength={40} onChange={(e) => setLocation(e.target.value)} onBlur={saveLocation}
                      placeholder={st("pieces.locationPlaceholder")} />
                  </div>
                </form>
              )}

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t pt-3 text-sm">
                {item.created_at && <span className="text-muted-foreground">{st("rack.added", { date: formatDate(item.created_at, lang === "he" ? "he-IL" : "en-US") })}</span>}
                <Link href={`/inventory/labels?store=${item.store_id}&ids=${item.id}`} className="flex min-h-11 items-center gap-1 underline-offset-2 hover:underline">
                  <Printer className="size-5" strokeWidth={1.5} /> {st("rack.printTag")}
                </Link>
                <Link href={productHref(item.id)} className={cn(buttonVariants({ variant: "link", size: "sm" }), "min-h-11 px-0")}>
                  <ExternalLink className="size-5" strokeWidth={1.5} /> {st("rack.details")}
                </Link>
              </div>
            </div>
          </DialogContent>
        )}
      </Dialog>
      <SellDialog item={selling} variants={selling ? [selling] : []} onClose={() => { setSelling(null); onClose(); }} />
    </>
  );
}
