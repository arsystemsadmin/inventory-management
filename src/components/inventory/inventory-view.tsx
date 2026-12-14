"use client";

import { brandList } from "@/lib/brands";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Camera, Plus, Rows3, Search, Barcode, Shirt } from "lucide-react";
import { categoryKey, categoryLabel, hasTag, isPiecesStore, searchableCategory, searchableTags, tagKey, tagLabel, toggleTag } from "@/lib/tags";
import { TagChips } from "@/components/inventory/tag-picker";
import { useStoreType } from "@/lib/plan-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { StockBadge } from "@/components/stock-badge";
import { cn } from "@/lib/utils";
import { formatMoney, STOCK_ORDER } from "@/lib/format";
import { groupProducts, sortVariants, type Product } from "@/lib/products";
import { STOCK_STATUSES, type Item, type Role, type StockStatus } from "@/lib/types";
import { SellDialog } from "./sell-dialog";
import { ItemFormDialog } from "./item-form-dialog";
import { ItemThumb } from "./item-thumb";
import { QuantityDialog } from "./quantity-dialog";
import { RestockExport } from "@/components/export/restock-export";
import { colorHref, colorKey, productHref } from "@/lib/product-links";
import { useActiveStore } from "@/lib/active-store";
import { useLang, useT } from "@/i18n/client";
import { useNames } from "@/lib/use-names";
import { searchableName } from "@/lib/color-names";

export type InventoryStore = { id: string; business_id: string; name: string; inventory_locked_at: string | null; status: string };

/**
 * Inventory grouped by product: each card is one product with all of its
 * variations (size/color) underneath. Selling starts from the product and
 * asks only which variation and how many.
 */
const LEVEL_TILE: Record<"OUT" | "CRITICAL" | "LOW", string> = {
  OUT: "border-red-600 bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-100",
  CRITICAL: "border-orange-400 bg-orange-50 text-orange-900 dark:bg-orange-950 dark:text-orange-100",
  LOW: "border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-100",
};
const LEVEL_CHIP: Record<StockStatus, string> = {
  OUT: "border-red-600 bg-red-600 text-white",
  CRITICAL: "border-orange-400 bg-orange-100 text-orange-900",
  LOW: "border-amber-300 bg-amber-50 text-amber-900",
  OK: "border-border bg-background",
};

export function InventoryView({
  items, stores, role, fixedStoreId, initialStatus,
}: {
  items: Item[];
  stores: InventoryStore[];
  role: Role;
  fixedStoreId?: string;
  initialStatus?: StockStatus | "ALERTS";
}) {
  const names = useNames();
  const lang = useLang();
  const piecesStore = isPiecesStore(useStoreType());
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState<StockStatus | "ALERTS" | "">(initialStatus === "ALERTS" ? "" : initialStatus ?? "");
  // Products = the full inventory; Restock = only what's out or running low.
  const [view, setView] = useState<"products" | "restock">(initialStatus === "ALERTS" ? "restock" : "products");
  // Opens on the store you're working in; switching stores in the top bar follows.
  const { activeStoreId } = useActiveStore();
  const startStore = fixedStoreId ?? (stores.some((s) => s.id === activeStoreId) ? activeStoreId : "");
  const [storeId, setStoreId] = useState(startStore);
  useEffect(() => { if (!fixedStoreId) setStoreId(startStore); }, [startStore, fixedStoreId]);
  const [showArchived, setShowArchived] = useState(false);
  const [selling, setSelling] = useState<{ item: Item; variants: Item[] } | null>(null);
  const [adding, setAdding] = useState(false);
  const [settingQty, setSettingQty] = useState<Item | null>(null);
  const t = useT();

  const isOwner = role === "owner";
  const storeById = useMemo(() => new Map(stores.map((s) => [s.id, s])), [stores]);
  const needsApproval = (sid: string) => !isOwner && !!storeById.get(sid)?.inventory_locked_at;
  const editableStores = stores.filter((s) => s.status !== "closed");

  const scoped = useMemo(
    () => items.filter((i) => (storeId ? i.store_id === storeId : true) && i.archived === showArchived),
    [items, storeId, showArchived],
  );
  // One entry per category, whichever language it was typed in.
  const categories = useMemo(() => {
    const seen = new Map<string, string>();
    for (const i of items) if (i.category && !seen.has(categoryKey(i.category))) seen.set(categoryKey(i.category), i.category);
    return [...seen.entries()].map(([key, c]) => ({ key, label: categoryLabel(c, lang) })).sort((a, b) => a.label.localeCompare(b.label, lang));
  }, [items, lang]);
  // Tags on the items in view, most used first: tap to narrow the list.
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const tagCounts = useMemo(() => {
    const m = new Map<string, { tag: string; n: number }>();
    for (const i of scoped) for (const tg of i.tags ?? []) {
      const k = tagKey(tg); const e = m.get(k);
      if (e) e.n++; else m.set(k, { tag: tg, n: 1 });
    }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }, [scoped]);
  // Raw category names for the add-item form's suggestions.
  const categoryNames = useMemo(() => Array.from(new Set(items.map((i) => i.category).filter(Boolean) as string[])).sort(), [items]);
  const tagOk = (v: Item) => tagFilter.every((tg) => hasTag(v.tags ?? [], tg));
  // Counts are per variation: that's what runs out.
  const counts = useMemo(() => {
    const c: Record<StockStatus, number> = { OUT: 0, CRITICAL: 0, LOW: 0, OK: 0 };
    scoped.forEach((i) => c[i.stock_status]++);
    return c;
  }, [scoped]);
  const alerts = counts.OUT + counts.CRITICAL + counts.LOW;

  const products = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const statusOk = (i: Item) => !status || (status === "ALERTS" ? i.stock_status !== "OK" : i.stock_status === status);
    return groupProducts(scoped)
      .filter((p) => !category || categoryKey(p.category) === category)
      .map((p) => {
        // Product name/category match shows all variations; otherwise only matching ones.
        const productMatch = !needle || [p.name.toLowerCase(), searchableCategory(p.category)].some((v) => v.includes(needle));
        const variants = p.variants.filter((v) => statusOk(v) && tagOk(v) &&
          (productMatch || [v.sku, searchableName(v.size), searchableName(v.color), searchableTags(v.tags), v.brand].some((x) => x?.toLowerCase().includes(needle))));
        return { product: p, variants };
      })
      .filter((x) => x.variants.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scoped, q, category, status, tagFilter]);

  const totalProducts = useMemo(() => groupProducts(scoped).length, [scoped]);

  // Restock list: every variation that's out, critical or low (never removed
  // items), grouped by product, worst first. Store, category and search apply.
  const restockAll = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const active = items.filter((i) => (storeId ? i.store_id === storeId : true) && !i.archived);
    return groupProducts(active)
      .filter((p) => !category || categoryKey(p.category) === category)
      .map((p) => {
        const productMatch = !needle || [p.name.toLowerCase(), searchableCategory(p.category)].some((v) => v.includes(needle));
        const variants = p.variants
          .filter((v) => v.stock_status !== "OK" && tagOk(v) &&
            (productMatch || [v.sku, searchableName(v.size), searchableName(v.color), searchableTags(v.tags), v.brand].some((x) => x?.toLowerCase().includes(needle))))
          .sort((a, b) => STOCK_ORDER[a.stock_status] - STOCK_ORDER[b.stock_status] || a.quantity - b.quantity);
        return { product: p, variants };
      })
      .filter((x) => x.variants.length > 0)
      .sort((a, b) => STOCK_ORDER[a.variants[0].stock_status] - STOCK_ORDER[b.variants[0].stock_status]
        || b.variants.filter((v) => v.quantity <= 0).length - a.variants.filter((v) => v.quantity <= 0).length
        || a.product.name.localeCompare(b.product.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, storeId, category, q, tagFilter]);
  const restockCount = restockAll.reduce((n, r) => n + r.variants.length, 0);
  // Tap a level tile (out / critical / low) to see only those.
  const [restockLevel, setRestockLevel] = useState<StockStatus | "">("");
  const restock = useMemo(() => !restockLevel ? restockAll
    : restockAll.map((r) => ({ ...r, variants: r.variants.filter((v) => v.stock_status === restockLevel) })).filter((r) => r.variants.length > 0),
  [restockAll, restockLevel]);

  // Per color: name, whether every size is out, whether some are, whether any are low.
  const colorSummary = (variants: Item[]) => {
    const map = new Map<string, Item[]>();
    for (const v of variants) {
      const k = colorKey(v.color);
      const list = map.get(k);
      if (list) list.push(v); else map.set(k, [v]);
    }
    return [...map.entries()].map(([key, vs]) => ({
      key,
      label: names.colorAmong(vs[0].color, variants.map((v) => v.color)) || t("common.noColor"),
      out: vs.every((v) => v.quantity <= 0),
      someOut: vs.some((v) => v.quantity <= 0),
      warn: vs.some((v) => v.stock_status !== "OK"),
    })).sort((x, y) => Number(x.out) - Number(y.out) || x.label.localeCompare(y.label));
  };

  const startSale = (p: Product) => {
    const active = items.filter((i) => i.store_id === p.store_id && !i.archived && i.name === p.name);
    const first = [...active].sort((a, b) => Number(b.quantity > 0) - Number(a.quantity > 0))[0];
    if (first) setSelling({ item: first, variants: active });
  };

  return (
    <div className="grid gap-4">
      {alerts > 0 && !showArchived && (
        <button
          type="button"
          onClick={() => { setStatus(""); setView(view === "restock" ? "products" : "restock"); }}
          className="flex items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-start text-sm text-amber-900"
        >
          <AlertTriangle className="size-5 shrink-0 text-amber-600" />
          <span className="flex-1">
            <b>{t("inventory.needRestocking", { count: alerts })}</b>
            {" — "}{t("inventory.alertBreakdown", { out: counts.OUT, critical: counts.CRITICAL, low: counts.LOW })}
          </span>
          <span className="underline shrink-0">{view === "restock" ? t("inventory.showAll") : t("inventory.show")}</span>
        </button>
      )}

      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-center">
        <div className="relative">
          <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("inventory.searchPlaceholder")} className="ps-9" />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          {!fixedStoreId && stores.length > 1 && (
            <NativeSelect value={storeId} onChange={(e) => setStoreId(e.target.value)} aria-label={t("dashboard.store")} className="sm:w-48">
              <option value="">{t("common.allStores")}</option>
              {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </NativeSelect>
          )}
          <NativeSelect value={category} onChange={(e) => setCategory(e.target.value)} aria-label={t("fields.category")} className="sm:w-40">
            <option value="">{t("inventory.allCategories")}</option>
            {categories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </NativeSelect>
        </div>
        {editableStores.length > 0 && (
          <div className="grid grid-cols-2 gap-2 sm:flex">
            {piecesStore ? (
              <>
                <Button size="lg" asChild><Link href="/inventory/add"><Camera /> {t("pieces.button")}</Link></Button>
                <Button size="lg" variant="outline" onClick={() => setAdding(true)}><Plus /> {t("inventory.addProduct")}</Button>
              </>
            ) : (
              <>
                <Button size="lg" onClick={() => setAdding(true)}><Plus /> {t("inventory.addProduct")}</Button>
                <Button size="lg" variant="outline" asChild><Link href="/inventory/add"><Camera /> {t("pieces.button")}</Link></Button>
              </>
            )}
            <Button size="lg" variant="outline" asChild>
              <Link href="/inventory/racks"><Shirt /> {t("racks.title")}</Link>
            </Button>
            <Button size="lg" variant="outline" asChild>
              <Link href="/inventory/setup"><Rows3 /> {t("bulk.open")}</Link>
            </Button>
            <Button size="lg" variant="outline" asChild>
              <Link href="/inventory/labels"><Barcode /> {t("labels.title")}</Link>
            </Button>
          </div>
        )}
      </div>

      {tagCounts.length > 0 && (
        <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none]" role="group" aria-label={t("tags.filter")}>
          {[...tagFilter.filter((tg) => !tagCounts.some((c) => tagKey(c.tag) === tagKey(tg))).map((tag) => ({ tag, n: 0 })), ...tagCounts].slice(0, 30).map(({ tag, n }) => {
            const on = hasTag(tagFilter, tag);
            return (
              <button key={tagKey(tag)} type="button" role="checkbox" aria-checked={on} onClick={() => setTagFilter((f) => toggleTag(f, tag))}
                className={cn(
                  "flex shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-sm font-medium whitespace-nowrap active:scale-95 transition-transform",
                  on ? "border-foreground bg-foreground text-background" : "bg-background",
                )}>
                <bdi>{tagLabel(tag, lang)}</bdi>
                {n > 0 && <span className={cn("text-xs", on ? "opacity-70" : "text-muted-foreground")}>{n}</span>}
              </button>
            );
          })}
        </div>
      )}

      <div role="tablist" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
        {(["products", "restock"] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            onClick={() => setView(v)}
            className={cn(
              "flex items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium",
              view === v ? "bg-background shadow-sm" : "text-muted-foreground",
            )}
          >
            {v === "products" ? t("inventory.productsTab") : t("inventory.restockTab")}
            {v === "restock" && restockCount > 0 && (
              <span className="rounded-full bg-red-600 px-1.5 text-xs font-semibold text-white">{restockCount}</span>
            )}
          </button>
        ))}
      </div>

      {view === "restock" ? (
        restockAll.length === 0 ? (
          <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
            {q.trim() || category ? t("inventory.noMatch") : t("inventory.restockEmpty")}
          </div>
        ) : (
          <div className="grid gap-3" data-testid="restock">
            {/* At a glance: how bad it is. Tap a level to see only that. */}
            <div className="grid grid-cols-3 gap-2" role="group" aria-label={t("inventory.restockTab")}>
              {(["OUT", "CRITICAL", "LOW"] as const).map((lv) => {
                const n = restockAll.reduce((k, r) => k + r.variants.filter((v) => v.stock_status === lv).length, 0);
                return (
                  <button key={lv} type="button" aria-pressed={restockLevel === lv} disabled={n === 0}
                    onClick={() => setRestockLevel(restockLevel === lv ? "" : lv)} data-testid={`restock-level-${lv}`}
                    className={cn("grid justify-items-start rounded-xl border-2 px-3 py-2 text-start transition-colors disabled:opacity-40",
                      LEVEL_TILE[lv], restockLevel === lv ? "ring-2 ring-foreground ring-offset-2 ring-offset-background" : "")}>
                    <span className="text-2xl font-bold tabular-nums leading-tight">{n}</span>
                    <span className="text-xs font-semibold">{t(`stock.${lv}`)}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="flex-1 text-sm text-muted-foreground">{t("inventory.restockTap")}</p>
              <RestockExport items={restock.flatMap((r) => r.variants)}
                storeNames={new Map(stores.map((x) => [x.id, x.name]))}
                scope={storeId ? storeById.get(storeId)?.name ?? "" : t("common.allStores")} />
              <Button asChild variant="outline" size="sm">
                <Link href={`/sales/restock?${new URLSearchParams({ store: storeId ?? "", period: "shift" })}`}>{t("soldRestock.button")}</Link>
              </Button>
            </div>
            <ul className="grid gap-2">
              {restock.map(({ product: p, variants }) => {
                const store = storeById.get(p.store_id);
                const closed = store?.status === "closed";
                const outN = variants.filter((v) => v.quantity <= 0).length;
                const lowN = variants.length - outN;
                // One line per color (worst first), sizes in size order.
                const colorMap = new Map<string, Item[]>();
                for (const v of variants) {
                  const k = colorKey(v.color);
                  const list = colorMap.get(k);
                  if (list) list.push(v); else colorMap.set(k, [v]);
                }
                const colors = [...colorMap.values()].map((vs) => [...vs].sort(sortVariants))
                  .sort((x, y) => Math.min(...x.map((v) => STOCK_ORDER[v.stock_status])) - Math.min(...y.map((v) => STOCK_ORDER[v.stock_status])));
                return (
                  <li key={p.key} className="rounded-xl border bg-card" data-testid="restock-product">
                    <div className="flex items-start gap-3 p-3 pb-2">
                      <ItemThumb path={p.image_path} alt={p.name} className="size-12 shrink-0" />
                      <div className="grid min-w-0 flex-1 gap-1">
                        <Link href={productHref(p.variants[0].id)} className="break-words font-semibold hover:underline"><bdi>{p.name}</bdi></Link>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          {outN > 0 && <span className="rounded bg-red-600 px-1.5 py-0.5 font-semibold text-white">{t("inventory.outCount", { count: outN })}</span>}
                          {lowN > 0 && <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900">{t("inventory.lowCount", { count: lowN })}</span>}
                          {!fixedStoreId && !storeId && stores.length > 1 && store && <span className="text-muted-foreground">{store.name}</span>}
                        </div>
                      </div>
                    </div>
                    <ul className="grid gap-2 px-3 pb-3">
                      {colors.map((vs) => {
                        const c = vs[0];
                        const hasColor = !!c.color;
                        return (
                          <li key={colorKey(c.color)} className="grid gap-1.5 sm:grid-cols-[9rem_1fr] sm:items-center">
                            {hasColor ? (
                              <Link href={colorHref(c.id)} className="flex min-w-0 items-center gap-1.5 text-sm font-medium hover:underline">
                                <ItemThumb path={c.variant_image_path ?? c.variation_image_path ?? p.image_path} alt="" className="size-6" />
                                <bdi className="break-words">{names.colorAmong(c.color, p.variants.map((v) => v.color))}</bdi>
                              </Link>
                            ) : <span className="hidden sm:block" />}
                            <div className="flex flex-wrap gap-1.5">
                              {vs.map((v) => {
                                const label = `${names.variant(v.size, v.color) || t("common.standard")} · ${t("common.left", { count: v.quantity })}`;
                                return (
                                  <button key={v.id} type="button" disabled={closed} onClick={() => setSettingQty(v)}
                                    aria-label={`${t("inventory.addStock")}: ${p.name} ${label}`} title={t("inventory.leftOf", { count: v.quantity, threshold: v.low_stock_threshold })}
                                    data-testid="restock-chip"
                                    className={cn("grid min-w-14 justify-items-center rounded-lg border-2 px-2 py-1 leading-tight transition-transform active:scale-95 disabled:cursor-default", LEVEL_CHIP[v.stock_status])}>
                                    <span className="text-sm font-bold">{v.size || t("inventory.oneSize")}</span>
                                    <span className="text-[11px] font-semibold tabular-nums">{t("common.left", { count: v.quantity })}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                );
              })}
            </ul>
          </div>
        )
      ) : (<>
      <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
        {(["", ...STOCK_STATUSES] as const).map((s) => (
          <button
            key={s || "all"}
            type="button"
            onClick={() => setStatus(s)}
            className={cn(
              "shrink-0 rounded-full border px-3 py-1.5 text-sm font-medium",
              status === s ? "bg-foreground text-background border-foreground" : "bg-background",
            )}
          >
            {s === "" ? `${t("inventory.all")} (${totalProducts})` : `${t(`stock.${s}`)} (${counts[s]})`}
          </button>
        ))}
        {isOwner && (
          <button type="button" onClick={() => setShowArchived((v) => !v)}
            className={cn("shrink-0 rounded-full border px-3 py-1.5 text-sm", showArchived && "bg-muted font-medium")}>
            {showArchived ? t("inventory.showingRemoved") : t("inventory.removedItems")}
          </button>
        )}
      </div>

      {products.length === 0 ? (
        <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
          {items.length === 0 ? t("inventory.empty") : t("inventory.noMatch")}
        </div>
      ) : (
        <ul className="grid gap-2">
          {products.map(({ product: p }) => {
            const store = storeById.get(p.store_id);
            const closed = store?.status === "closed";
            const price = p.minPrice === p.maxPrice ? formatMoney(p.minPrice) : `${formatMoney(p.minPrice)}–${formatMoney(p.maxPrice)}`;
            // One short line of colors: the first few, then "+N".
            const colors = colorSummary(p.variants);
            const shown = colors.slice(0, 2);
            // A single piece (no sizes or colours) reads by its category and tags instead.
            const single = p.variants.length === 1 && !p.variants[0].size && !p.variants[0].color;
            const productTags = [...new Map(p.variants.flatMap((v) => v.tags ?? []).map((tg) => [tagKey(tg), tg])).values()];
            return (
              <li key={p.key} className="rounded-xl border bg-card">
                <div className="flex items-start gap-3 p-3">
                  <Link href={productHref(p.variants[0].id)} aria-label={t("product.open", { name: p.name })}
                    className="flex min-w-0 flex-1 items-start gap-3">
                    <ItemThumb path={p.image_path} alt={p.name} className="size-16 shrink-0" />
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <bdi className="truncate font-semibold">{p.name}</bdi>
                        {p.status !== "OK" && <StockBadge status={p.status} className="shrink-0" />}
                      </div>
                      {/* Separate boxes so the price and stock count never run together in Hebrew. */}
                      <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                        <bdi className="font-semibold tabular-nums">{price}</bdi>
                        <bdi className="text-muted-foreground">{t("sell.inStock", { count: p.quantity })}</bdi>
                        {p.status !== "OUT" && p.outCount > 0 && (
                          <bdi className="text-xs font-semibold text-red-700">{t("inventory.soldOutCount", { count: p.outCount })}</bdi>
                        )}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {single
                          ? <bdi>{categoryLabel(p.category, lang) || t("inventory.colors", { count: colors.length })}</bdi>
                          : <>{t("inventory.colors", { count: colors.length })} · {t("product.variationsCount", { count: p.variants.length })}</>}
                        {!fixedStoreId && stores.length > 1 && store ? ` · ${store.name}` : ""}
                      </div>
                      <TagChips tags={productTags} max={5} className="mt-1" />
                      {colors.length > 1 && (
                        <div className="mt-1 flex min-w-0 gap-1 overflow-hidden">
                          {shown.map((c) => (
                            <span key={c.key} className={cn(
                              "inline-flex max-w-[45%] shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-border",
                              c.out ? "bg-red-50 text-red-700 line-through" : c.warn ? "bg-amber-50 text-amber-800" : "bg-background",
                            )}>
                              {!c.out && c.someOut && <span className="size-1.5 shrink-0 rounded-full bg-red-600" aria-hidden />}
                              <bdi className="truncate">{c.label}</bdi>
                            </span>
                          ))}
                          {colors.length > shown.length && (
                            <span className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground ring-1 ring-border">
                              {t("product.moreColors", { count: colors.length - shown.length })}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </Link>
                  {!showArchived && (
                    <Button size="lg" variant="success" className="min-w-20 shrink-0" disabled={p.quantity === 0 || closed} onClick={() => startSale(p)}>
                      {t("inventory.sell")}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      </>)}

      <SellDialog item={selling?.item ?? null} variants={selling?.variants ?? []} onClose={() => setSelling(null)} />
      <ItemFormDialog
        open={adding}
        onClose={() => setAdding(false)}
        stores={editableStores}
        defaultStoreId={fixedStoreId || storeId || undefined}
        needsApproval={needsApproval}
        categories={categoryNames}
        brands={brandList(items)}
      />
      <QuantityDialog
        item={settingQty}
        onClose={() => setSettingQty(null)}
        needsApproval={settingQty ? needsApproval(settingQty.store_id) : false}
      />
    </div>
  );
}

export function sortByUrgency(items: Item[]) {
  return [...items].sort((a, b) => STOCK_ORDER[a.stock_status] - STOCK_ORDER[b.stock_status]);
}
