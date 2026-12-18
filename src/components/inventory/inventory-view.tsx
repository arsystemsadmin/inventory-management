"use client";

import { brandList } from "@/lib/brands";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Camera, Plus, Rows3, Search, Barcode, Shirt } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Tab, TabList } from "@astryxdesign/core/TabList";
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
import { colorKey, productHref } from "@/lib/product-links";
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
  LOW: "border-brand-yellow/70 bg-brand-pale text-brand-olive dark:bg-amber-950 dark:text-amber-100",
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
          className="flex min-h-12 items-center gap-3 rounded-lg border border-brand-yellow/70 bg-brand-pale px-3 py-2.5 text-start text-sm text-brand-olive"
        >
          <AlertTriangle className="size-5 shrink-0 text-brand-olive" strokeWidth={1.5} />
          <span className="flex-1">
            <span className="font-semibold">{t("inventory.needRestocking", { count: alerts })}</span>
            {" — "}{t("inventory.alertBreakdown", { out: counts.OUT, critical: counts.CRITICAL, low: counts.LOW })}
          </span>
          <span className="underline shrink-0">{view === "restock" ? t("inventory.showAll") : t("inventory.show")}</span>
        </button>
      )}

      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto] sm:items-center">
        <div className="relative">
          <Search className="absolute start-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("inventory.searchPlaceholder")} className="ps-10" />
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
                <Button size="lg" asChild><Link href="/inventory/add"><Camera className="size-5" strokeWidth={1.5} /> {t("pieces.button")}</Link></Button>
                <Button size="lg" variant="outline" onClick={() => setAdding(true)}><Plus className="size-5" strokeWidth={1.5} /> {t("inventory.addProduct")}</Button>
              </>
            ) : (
              <>
                <Button size="lg" onClick={() => setAdding(true)}><Plus className="size-5" strokeWidth={1.5} /> {t("inventory.addProduct")}</Button>
                <Button size="lg" variant="outline" asChild><Link href="/inventory/add"><Camera className="size-5" strokeWidth={1.5} /> {t("pieces.button")}</Link></Button>
              </>
            )}
            <Button size="lg" variant="outline" asChild>
              <Link href="/inventory/racks"><Shirt className="size-5" strokeWidth={1.5} /> {t("racks.title")}</Link>
            </Button>
            <Button size="lg" variant="outline" asChild>
              <Link href="/inventory/setup"><Rows3 className="size-5" strokeWidth={1.5} /> {t("bulk.open")}</Link>
            </Button>
            <Button size="lg" variant="outline" asChild>
              <Link href="/inventory/labels"><Barcode className="size-5" strokeWidth={1.5} /> {t("labels.title")}</Link>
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
                  "flex min-h-11 shrink-0 items-center gap-1 rounded-md border px-3 text-sm font-medium whitespace-nowrap transition-colors",
                  on ? "border-brand-olive/50 bg-brand-yellow text-brand-deep" : "bg-card hover:bg-muted",
                )}>
                <bdi>{tagLabel(tag, lang)}</bdi>
                {n > 0 && <span className={cn("text-xs tabular-nums", on ? "opacity-70" : "text-muted-foreground")}>{n}</span>}
              </button>
            );
          })}
        </div>
      )}

      <TabList value={view} onChange={(v) => setView(v as "products" | "restock")} size="lg" layout="fill" hasDivider>
        <Tab value="products" label={t("inventory.productsTab")} />
        <Tab value="restock" label={t("inventory.restockTab")}
          endContent={restockCount > 0 ? <Badge variant="error" label={String(restockCount)} /> : undefined} />
      </TabList>

      {view === "restock" ? (
        restockAll.length === 0 ? (
          <div className="rounded-lg border bg-card px-4 py-6">
            <EmptyState
              title={q.trim() || category ? t("inventory.noMatch") : t("inventory.restockEmpty")}
              icon={<Shirt className="size-8" strokeWidth={1.5} />}
              actions={(
                <Button variant="outline" onClick={() => { setQ(""); setCategory(""); setTagFilter([]); setView("products"); }}>
                  {q.trim() || category ? t("sales.clearFilters") : t("inventory.showAll")}
                </Button>
              )}
            />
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
                    className={cn("grid min-h-12 justify-items-start rounded-lg border px-3 py-2 text-start transition-colors disabled:opacity-40",
                      LEVEL_TILE[lv], restockLevel === lv ? "border-2 border-foreground" : "")}>
                    <span className="text-2xl font-semibold tabular-nums leading-tight">{n}</span>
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
                  <li key={p.key} className="rounded-lg border bg-card" data-testid="restock-product">
                    <div className="flex items-start gap-3 p-3 pb-2">
                      <ItemThumb path={p.image_path} alt={p.name} className="size-12 shrink-0" />
                      <div className="grid min-w-0 flex-1 gap-1">
                        <Link href={productHref(p.variants[0].id)} className="break-words font-semibold hover:underline"><bdi>{p.name}</bdi></Link>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          {outN > 0 && <Badge variant="error" label={t("inventory.outCount", { count: outN })} />}
                          {lowN > 0 && <Badge variant="warning" label={t("inventory.lowCount", { count: lowN })} />}
                          {!fixedStoreId && !storeId && stores.length > 1 && store && <span className="text-muted-foreground">{store.name}</span>}
                        </div>
                      </div>
                    </div>
                    <ul className="divide-y border-t">
                      {colors.flatMap((vs) => vs.map((v) => {
                        const label = `${names.variant(v.size, v.color) || t("common.standard")} · ${t("common.left", { count: v.quantity })}`;
                        return (
                          <li key={v.id}>
                            <button type="button" disabled={closed} onClick={() => setSettingQty(v)}
                              aria-label={`${t("inventory.addStock")}: ${p.name} ${label}`} title={t("inventory.leftOf", { count: v.quantity, threshold: v.low_stock_threshold })}
                              data-testid="restock-chip"
                              className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-start transition-colors hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent">
                              <bdi className="min-w-0 flex-1 break-words text-sm font-medium">{names.variant(v.size, v.color) || t("common.standard")}</bdi>
                              <StockBadge status={v.stock_status} />
                              <span className="shrink-0 text-sm font-semibold tabular-nums">{t("common.left", { count: v.quantity })}</span>
                              <span className="shrink-0 text-sm font-medium text-primary">{t("inventory.addStock")}</span>
                            </button>
                          </li>
                        );
                      }))}
                    </ul>
                  </li>
                );
              })}
            </ul>
          </div>
        )
      ) : (<>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 max-w-full overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
          <div className="w-max">
          <SegmentedControl
            label={t("sales.statusFilter")}
            size="lg"
            value={status === "" ? "all" : status}
            onChange={(v) => setStatus(v === "all" ? "" : (v as StockStatus))}
          >
            <SegmentedControlItem value="all" label={`${t("inventory.all")} (${totalProducts})`} />
            {STOCK_STATUSES.map((s) => (
              <SegmentedControlItem key={s} value={s} label={`${t(`stock.${s}`)} (${counts[s]})`} />
            ))}
          </SegmentedControl>
          </div>
        </div>
        {isOwner && (
          <button type="button" aria-pressed={showArchived} onClick={() => setShowArchived((v) => !v)}
            className={cn("min-h-11 shrink-0 rounded-md border px-3 text-sm", showArchived ? "border-brand-olive/50 bg-brand-yellow font-medium text-brand-deep" : "bg-card hover:bg-muted")}>
            {showArchived ? t("inventory.showingRemoved") : t("inventory.removedItems")}
          </button>
        )}
      </div>

      {products.length === 0 ? (
        <div className="rounded-lg border bg-card px-4 py-6">
          <EmptyState
            title={items.length === 0 ? t("inventory.empty") : t("inventory.noMatch")}
            icon={<Shirt className="size-8" strokeWidth={1.5} />}
            actions={items.length === 0 && editableStores.length > 0 ? (
              <Button onClick={() => setAdding(true)}><Plus className="size-5" strokeWidth={1.5} /> {t("inventory.addProduct")}</Button>
            ) : items.length > 0 ? (
              <Button variant="outline" onClick={() => { setQ(""); setStatus(""); setCategory(""); setTagFilter([]); }}>
                {t("sales.clearFilters")}
              </Button>
            ) : undefined}
          />
        </div>
      ) : (
        <ul className="grid gap-2">
          {products.map(({ product: p, variants }) => {
            const store = storeById.get(p.store_id);
            const closed = store?.status === "closed";
            const price = p.minPrice === p.maxPrice ? formatMoney(p.minPrice) : `${formatMoney(p.minPrice)}–${formatMoney(p.maxPrice)}`;
            const colors = colorSummary(p.variants);
            // A single piece (no sizes or colours) reads by its category and tags instead.
            const single = p.variants.length === 1 && !p.variants[0].size && !p.variants[0].color;
            const productTags = [...new Map(p.variants.flatMap((v) => v.tags ?? []).map((tg) => [tagKey(tg), tg])).values()];
            return (
              <li key={p.key} className="rounded-lg border bg-card">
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
                        <bdi className="tabular-nums text-muted-foreground">{t("sell.inStock", { count: p.quantity })}</bdi>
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
                    </div>
                  </Link>
                  {!showArchived && (
                    <Button size="lg" variant="success" className="min-w-20 shrink-0" disabled={p.quantity === 0 || closed} onClick={() => startSale(p)}>
                      {t("inventory.sell")}
                    </Button>
                  )}
                </div>
                <ul className="divide-y border-t">
                  {variants.map((v) => (
                    <li key={v.id} className="flex min-h-12 items-center gap-3 px-3 py-1.5">
                      <bdi className="min-w-0 flex-1 break-words text-sm">{names.variant(v.size, v.color) || t("common.standard")}</bdi>
                      <StockBadge status={v.stock_status} />
                      <span className="w-20 shrink-0 text-end text-sm font-semibold tabular-nums">{t("common.left", { count: v.quantity })}</span>
                      {!showArchived && (
                        <Button size="sm" variant="outline" className="shrink-0" disabled={closed}
                          aria-label={`${t("inventory.addStock")}: ${p.name} ${names.variant(v.size, v.color) || t("common.standard")}`}
                          onClick={() => setSettingQty(v)}>
                          {t("inventory.addStock")}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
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
