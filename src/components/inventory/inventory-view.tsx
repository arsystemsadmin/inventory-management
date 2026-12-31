"use client";
import { matchesSearch } from "@/lib/normalize";

import { brandList } from "@/lib/brands";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Ellipsis, Plus, Search, Shirt, SlidersHorizontal, X } from "lucide-react";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { categoryKey, categoryLabel, hasTag, isPiecesStore, searchableCategory, searchableTags, tagKey, tagLabel, toggleTag } from "@/lib/tags";
import { TagChips } from "@/components/inventory/tag-picker";
import { useStoreType } from "@/lib/plan-context";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatMoney, STOCK_ORDER } from "@/lib/format";
import { groupProducts, sortVariants, type Product } from "@/lib/products";
import { type Item, type Role, type StockStatus } from "@/lib/types";
import { ItemFormDialog } from "./item-form-dialog";
import { CatalogDialog } from "./catalog-dialog";
import { ItemThumb } from "./item-thumb";
import { QuantityDialog } from "./quantity-dialog";
import { FiltersSheet, ToolsSheet } from "./inventory-sheets";
import { RestockExport } from "@/components/export/restock-export";
import { colorKey, productHref } from "@/lib/product-links";
import { useActiveStore } from "@/lib/active-store";
import { useCatalogItems } from "@/lib/catalog-cache";
import { useLang, useT } from "@/i18n/client";
import { useNames } from "@/lib/use-names";
import { searchableName } from "@/lib/color-names";
import { ProductName } from "./product-name";
import { ProductEditDialog } from "./product-edit-dialog";

export type InventoryStore = { id: string; business_id: string; name: string; inventory_locked_at: string | null; status: string };

/** Filter choices stick on this device: leaving and coming back keeps them. */
const FILTER_KEY = "binventory-inventory-filters";
type SavedFilters = { category?: string; tags?: string[]; showArchived?: boolean; storeId?: string };

const SECTION_ORDER = [
  { status: "OUT", labelKey: "inventory.sectionOut" },
  { status: "CRITICAL", labelKey: "inventory.sectionCritical" },
  { status: "LOW", labelKey: "inventory.sectionLow" },
  { status: "OK", labelKey: "inventory.sectionInStock" },
] as const;

/** Status dot on the thumb's bottom-end corner: red out, dark yellow low. */
const dotClass = (s: StockStatus) =>
  s === "OUT" ? "bg-brand-red" : s === "CRITICAL" ? "bg-orange-500" : s === "LOW" ? "bg-brand-amber" : "bg-primary";

function ThumbWithDot({ path, alt, status }: { path: string | null | undefined; alt: string; status: StockStatus }) {
  return (
    <span className="relative block size-12 shrink-0">
      <ItemThumb path={path} alt={alt} className="size-12 rounded-xl border-0 bg-brand-mint" />
      <span aria-hidden className={cn("absolute -bottom-0.5 -end-0.5 size-3.5 rounded-full ring-2 ring-card", dotClass(status))} />
    </span>
  );
}

/**
 * Inventory as an iOS grouped list (Rob's approved direction): large title,
 * store subtitle, yellow + Add, sand search, Products | Restock segmented,
 * then status sections (Out of stock, Critical, Low, In stock) that fold
 * and unfold. One white rounded group per section, hairline separators
 * inset past the thumb, a product image and a very visible Sell button in
 * every row. Filters and occasional tools live in bottom sheets.
 * Every count is in products, by worst-variation status, so the summary,
 * section headers and Restock badge always agree.
 */
export function InventoryView({
  items: initialItems, stores, role, fixedStoreId, initialStatus, showTitle = true,
}: {
  items: Item[];
  stores: InventoryStore[];
  role: Role;
  fixedStoreId?: string;
  initialStatus?: StockStatus | "ALERTS";
  /** The store page already names the store, so it hides the large title. */
  showTitle?: boolean;
}) {
  const names = useNames();
  const lang = useLang();
  // SWR catalog state: instant revisit, background refresh, merged
  // add/edit/sell results and realtime row patches (BIN-04/10).
  const [items] = useCatalogItems(
    initialItems, stores[0]?.business_id ?? initialItems[0]?.business_id ?? "",
    stores.map((x) => x.id));
  const piecesStore = isPiecesStore(useStoreType());
  const [q, setQ] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const [category, setCategory] = useState("");
  // Products = the full inventory; Restock = only what's out or running low.
  const [view, setView] = useState<"products" | "restock">(initialStatus === "ALERTS" ? "restock" : "products");
  // Opens on the store you're working in; switching stores in the top bar follows.
  const { activeStoreId } = useActiveStore();
  const startStore = fixedStoreId ?? (stores.some((s) => s.id === activeStoreId) ? activeStoreId : "");
  const [storeId, setStoreId] = useState(startStore);
  // Owner only: once a store is picked in Filters, the top-bar store no
  // longer overrides it for this visit; Reset hands control back.
  // Employees have no store filter and always follow the top bar.
  const storeChosen = useRef(false);
  useEffect(() => { if (!fixedStoreId && !storeChosen.current) setStoreId(startStore); }, [startStore, fixedStoreId]);
  const [showArchived, setShowArchived] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [settingQty, setSettingQty] = useState<Item | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  // Explicit fold choices; untouched sections default to Out/Critical/Low
  // open and In stock folded (all open while searching or filtering).
  const [sectionOpen, setSectionOpen] = useState<Partial<Record<StockStatus, boolean>>>({});
  // Explicit expand choices; untouched rows open while a search or filter is
  // narrowing the list, so matching variations show without another tap.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const t = useT();

  const isOwner = role === "owner";
  const storeById = useMemo(() => new Map(stores.map((s) => [s.id, s])), [stores]);
  const needsApproval = (sid: string) => !isOwner && !!storeById.get(sid)?.inventory_locked_at;
  const editableStores = stores.filter((s) => s.status !== "closed");
  const manyStores = !fixedStoreId && stores.length > 1;
  // The Filters store picker is an owner view (total inventory); employees
  // never see a second selector.
  const showStores = isOwner && manyStores;

  const scoped = useMemo(
    () => items.filter((i) => (storeId ? i.store_id === storeId : true) && i.archived === showArchived),
    [items, storeId, showArchived],
  );
  const scopedProducts = useMemo(() => groupProducts(scoped), [scoped]);
  // One entry per category in view, whichever language it was typed in,
  // with the product count behind it (same unit as the summary line).
  const categories = useMemo(() => {
    const m = new Map<string, { label: string; n: number }>();
    for (const p of scopedProducts) {
      if (!p.category) continue;
      const k = categoryKey(p.category);
      const e = m.get(k);
      if (e) e.n++; else m.set(k, { label: categoryLabel(p.category, lang), n: 1 });
    }
    return [...m.entries()].map(([key, v]) => ({ key, ...v })).sort((a, b) => a.label.localeCompare(b.label, lang));
  }, [scopedProducts, lang]);
  // Label for the active category chip even when it has no products in the
  // current store scope.
  const categoryChipLabel = useMemo(() => {
    if (!category) return "";
    const hit = categories.find((c) => c.key === category);
    if (hit) return hit.label;
    const raw = items.find((i) => i.category && categoryKey(i.category) === category)?.category;
    return raw ? categoryLabel(raw, lang) : category;
  }, [category, categories, items, lang]);
  // Products per store, for the Filters sheet store rows.
  const storeCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of groupProducts(items.filter((i) => i.archived === showArchived))) {
      counts[p.store_id] = (counts[p.store_id] ?? 0) + 1;
    }
    return counts;
  }, [items, showArchived]);
  // Tags on the items in view, most used first.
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

  // Multi-token name+color search (BIN-17): every word must match this
  // variation (or its product), with geresh/niqqud/final-letter folding.
  const matches = (p: Product, v: Item) => tagOk(v) && matchesSearch(q, [
    p.name, p.alt_name, searchableCategory(p.category), v.sku, searchableName(v.size),
    searchableName(v.color), searchableTags(v.tags), v.brand,
  ]);

  const products = useMemo(() => {
    return scopedProducts
      .filter((p) => !category || categoryKey(p.category) === category)
      .map((p) => ({ product: p, variants: p.variants.filter((v) => matches(p, v)) }))
      .filter((x) => x.variants.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopedProducts, q, category, tagFilter]);

  // Counts from the products actually listed, per product by worst-variation
  // status: summary, section headers and the Restock badge share one unit.
  const productCounts = useMemo(() => {
    const c: Record<StockStatus, number> = { OUT: 0, CRITICAL: 0, LOW: 0, OK: 0 };
    for (const { product: p } of products) c[p.status]++;
    return c;
  }, [products]);
  const totalProducts = products.length;


  // Restock list: alert variations grouped under their product's worst-status
  // section, so section counts are products and sum to the Restock badge.
  // A product that's in stock overall but has a sold-out variation still
  // appears, under that variation's level. Removed items never restock.
  // Store, category, search and tags apply.
  const restockSections = useMemo(() => {
    const active = items.filter((i) => (storeId ? i.store_id === storeId : true) && !i.archived);
    const grouped = groupProducts(active)
      .filter((p) => !category || categoryKey(p.category) === category)
      .map((p) => ({
        product: p,
        variants: p.variants
          .filter((v) => v.stock_status !== "OK" && matches(p, v))
          .sort((a, b) => STOCK_ORDER[a.stock_status] - STOCK_ORDER[b.stock_status] || sortVariants(a, b)),
      }))
      .filter((x) => x.variants.length > 0)
      .map((x) => ({
        ...x,
        section: (x.product.status !== "OK" ? x.product.status : x.variants[0].stock_status) as StockStatus,
      }));
    return SECTION_ORDER
      .filter((s) => s.status !== "OK")
      .map((s) => ({ ...s, rows: grouped.filter((x) => x.section === s.status) }))
      .filter((s) => s.rows.length > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, storeId, category, q, tagFilter]);
  const restockEmpty = restockSections.length === 0;
  // Badge = products needing restock (out + critical + low), the same unit
  // as the summary and section headers.
  const restockCount = restockSections.reduce((n, s) => n + s.rows.length, 0);

  // Per color count for the expanded detail line.
  const colorCount = (variants: Item[]) => new Set(variants.map((v) => colorKey(v.color))).size;


  const filtering = q.trim() !== "" || category !== "" || tagFilter.length > 0;
  const storeWidened = showStores && storeId === "" && !!activeStoreId && stores.some((s) => s.id === activeStoreId);
  const storeDeviation = showStores && (storeWidened || (storeId !== "" && storeId !== startStore));
  // Non-default choices, shown as removable chips; the badge counts these.
  const deviations: { key: string; label: string; clear: () => void }[] = [
    ...(category ? [{ key: "category", label: categoryChipLabel, clear: () => setCategory("") }] : []),
    ...tagFilter.map((tg) => ({
      key: `tag-${tagKey(tg)}`, label: tagLabel(tg, lang),
      clear: () => setTagFilter((f) => toggleTag(f, tg)),
    })),
    ...(storeDeviation ? [{
      key: "store",
      label: storeId ? storeById.get(storeId)?.name ?? "" : t("common.allStores"),
      clear: () => { storeChosen.current = false; setStoreId(startStore); },
    }] : []),
    ...(showArchived ? [{ key: "removed", label: t("inventory.removedItems"), clear: () => setShowArchived(false) }] : []),
  ];
  const filtersActive = deviations.length > 0;
  const clearFilters = () => {
    setCategory(""); setTagFilter([]); setShowArchived(false);
    storeChosen.current = false; setStoreId(startStore);
  };

  // Restore saved filter choices once (validated against what's here);
  // first-ever visit keeps the defaults.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    let saved: SavedFilters = {};
    try { saved = JSON.parse(window.localStorage.getItem(FILTER_KEY) ?? "{}") as SavedFilters; } catch { /* ignore */ }
    if (saved.category && items.some((i) => i.category && categoryKey(i.category) === saved.category)) setCategory(saved.category);
    if (Array.isArray(saved.tags)) {
      const known = saved.tags.filter((tg) => typeof tg === "string" && items.some((i) => hasTag(i.tags ?? [], tg)));
      if (known.length) setTagFilter(known);
    }
    if (saved.showArchived && isOwner) setShowArchived(true);
    // A saved store choice is deliberately not restored: inventory opens
    // on the top-bar store (the owner filter can diverge from there).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Persist every choice for the next visit.
  useEffect(() => {
    if (!restored.current) return;
    try {
      window.localStorage.setItem(FILTER_KEY, JSON.stringify({
        category, tags: tagFilter, showArchived,
      } satisfies SavedFilters));
    } catch { /* ignore */ }
  }, [category, tagFilter, showArchived]);
  const subtitleStore = storeId ? storeById.get(storeId)?.name ?? "" : t("common.allStores");

  const isSectionOpen = (s: StockStatus) =>
    sectionOpen[s] ?? (filtering || s !== "OK" || initialStatus === "OK");
  const toggleSection = (s: StockStatus) =>
    setSectionOpen((o) => ({ ...o, [s]: !isSectionOpen(s) }));

  // Stock in plain words for the meta line: "Out · ₪85", "2 left · ₪140",
  // "24 in stock · ₪60".
  const stockWords = (p: Product) => {
    if (p.status === "OUT") return t("stock.OUT");
    if (p.status === "OK") return t("sell.inStock", { count: p.quantity });
    return t("common.left", { count: p.quantity });
  };

  const sectionHeader = (status: StockStatus, labelKey: (typeof SECTION_ORDER)[number]["labelKey"], count: number) => {
    const open = isSectionOpen(status);
    return (
      <button
        type="button"
        aria-expanded={open}
        data-testid={`section-${status}`}
        onClick={() => toggleSection(status)}
        className="press flex min-h-11 w-full items-center justify-between gap-3 rounded-md px-1 pt-2 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="text-[0.8125rem] font-semibold uppercase tracking-wide text-brand-section">
          {t(labelKey)} · <span className="tabular-nums">{count}</span>
        </span>
        <ChevronDown
          aria-hidden
          strokeWidth={2.25}
          className={cn(
            "size-5 shrink-0 text-primary transition-transform duration-300 ease-[cubic-bezier(.32,.72,0,1)] motion-reduce:transition-none",
            !open && "-rotate-90 rtl:rotate-90",
          )}
        />
      </button>
    );
  };

  // Accordion fold: grid rows spring (~damping 0.8 / response 0.3), instant
  // under reduced motion.
  const fold = (status: StockStatus, children: React.ReactNode) => (
    <div className={cn(
      "grid transition-[grid-template-rows] duration-350 ease-[cubic-bezier(.32,.72,0,1)] motion-reduce:transition-none",
      isSectionOpen(status) ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
    )}>
      <div className="min-h-0 overflow-hidden" inert={!isSectionOpen(status)}>{children}</div>
    </div>
  );

  const headerControls = (
    <div className="flex shrink-0 items-center gap-1">
      <button
        type="button"
        aria-label={t("inventory.filters")}
        data-testid="inventory-filter-button"
        onClick={() => setFiltersOpen(true)}
        className="press relative grid size-11 place-items-center rounded-full text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <SlidersHorizontal className="size-5" strokeWidth={1.75} aria-hidden />
        {deviations.length > 0 && (
          <span data-testid="inventory-filter-badge"
            className="absolute -end-0.5 -top-0.5 grid size-5 place-items-center rounded-full bg-brand-ink text-xs font-extrabold tabular-nums text-brand-yellow ring-2 ring-background">
            {deviations.length}
          </span>
        )}
      </button>
      {editableStores.length > 0 && (
        <>
          <button
            type="button"
            aria-label={t("inventory.tools")}
            onClick={() => setToolsOpen(true)}
            className="press grid size-11 place-items-center rounded-full text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Ellipsis className="size-5" strokeWidth={1.75} aria-hidden />
          </button>
          {piecesStore ? (
            <Link
              href="/inventory/add"
              aria-label={t("pieces.button")}
              className="press ms-1 flex min-h-11 items-center gap-1 rounded-full bg-brand-yellow px-4 text-[0.9375rem] font-semibold text-brand-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="size-4" strokeWidth={2.25} aria-hidden /> {t("common.add")}
            </Link>
          ) : (
            <button
              type="button"
              aria-label={t("inventory.addProduct")}
              onClick={() => setAdding(true)}
              className="press ms-1 flex min-h-11 items-center gap-1 rounded-full bg-brand-yellow px-4 text-[0.9375rem] font-semibold text-brand-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="size-4" strokeWidth={2.25} aria-hidden /> {t("common.add")}
            </button>
          )}
        </>
      )}
    </div>
  );

  return (
    <div className="grid gap-3 pb-6">
      {showTitle ? (
        <div className="grid gap-0.5">
          <div className="flex items-start justify-between gap-2">
            <h1 className="min-w-0 text-[2.125rem] font-bold leading-tight tracking-tight text-brand-ink">{t("nav.inventory")}</h1>
            {headerControls}
          </div>
          <button
            type="button"
            onClick={() => setFiltersOpen(true)}
            className="press flex min-h-8 w-fit max-w-full items-center gap-0.5 rounded-md text-[0.9375rem] font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <bdi className="min-w-0 truncate">{subtitleStore}</bdi>
            <ChevronRight className="size-4 shrink-0 rtl:-scale-x-100" strokeWidth={2.25} aria-hidden />
          </button>
        </div>
      ) : (
        <div className="flex justify-end">{headerControls}</div>
      )}

      <div className="flex items-center gap-2">
        <div className="flex min-h-11 flex-1 items-center gap-2 rounded-xl bg-brand-sand px-3">
          <Search className="size-5 shrink-0 text-brand-meta" strokeWidth={1.75} aria-hidden />
          <input
            ref={searchRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
            placeholder={t("inventory.searchPlaceholder")}
            aria-label={t("inventory.searchPlaceholder")}
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-brand-meta"
          />
          {q && (
            <button
              type="button"
              aria-label={t("inventory.clearSearch")}
              onClick={() => setQ("")}
              className="press grid size-8 shrink-0 place-items-center rounded-full text-brand-meta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-4" strokeWidth={2} aria-hidden />
            </button>
          )}
        </div>
        {(searchFocused || q) && (
          <button
            type="button"
            onPointerDown={(e) => { e.preventDefault(); setQ(""); searchRef.current?.blur(); }}
            className="press min-h-11 shrink-0 rounded-md px-1 text-base font-medium text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t("common.cancel")}
          </button>
        )}
      </div>

      {/* Active filters as removable chips + reset (Sales pattern). */}
      {deviations.length > 0 && (
        <div className="flex flex-wrap items-center gap-2" data-testid="inventory-active-chips">
          {deviations.map((d) => (
            <button key={d.key} type="button" onClick={d.clear} data-testid={`inventory-chip-${d.key}`}
              aria-label={`${t("inventory.resetFilters")}: ${d.label}`}
              className="press flex min-h-9 items-center gap-1.5 rounded-full bg-brand-ink px-3 text-sm font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <bdi>{d.label}</bdi>
              <X className="size-3.5 text-brand-yellow" strokeWidth={2.5} aria-hidden />
            </button>
          ))}
          <button type="button" onClick={clearFilters} data-testid="inventory-reset-chips"
            className="press min-h-9 rounded-full px-2 text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t("inventory.resetFilters")}
          </button>
        </div>
      )}

      {/* Segmented Products | Restock with a sliding white thumb on sand. */}
      <div className="relative grid grid-cols-2 rounded-xl bg-brand-sand p-[0.1875rem]" role="group" aria-label={t("nav.inventory")}>
        <span
          aria-hidden
          className={cn(
            "absolute bottom-[0.1875rem] start-[0.1875rem] top-[0.1875rem] w-[calc(50%-0.1875rem)] rounded-[0.625rem] bg-card shadow-sm transition-transform duration-350 ease-[cubic-bezier(.32,.72,0,1)] motion-reduce:transition-none",
            view === "restock" && "translate-x-full rtl:-translate-x-full",
          )}
        />
        {(["products", "restock"] as const).map((v) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            data-testid={`tab-${v}`}
            onClick={() => setView(v)}
            className={cn(
              "press relative z-10 flex min-h-10 items-center justify-center rounded-[0.625rem] px-2 text-[0.9375rem] font-semibold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              view === v ? "text-brand-ink" : "text-brand-section",
            )}
          >
            {v === "products"
              ? t("inventory.productsTab")
              : restockCount > 0 ? `${t("inventory.restockTab")} · ${restockCount}` : t("inventory.restockTab")}
          </button>
        ))}
      </div>

      {storeId && editableStores.length > 1 && !piecesStore && (
        <button
          type="button" onClick={() => setCatalogOpen(true)}
          className="press min-h-11 w-fit rounded-full border border-primary/40 px-4 text-[0.9375rem] font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t("stores.catalogTitle")}
        </button>
      )}

      <p className="px-1 text-sm tabular-nums text-brand-meta" data-testid="inventory-summary">
        {productCounts.CRITICAL > 0
          ? t("inventory.summaryCritical", { count: totalProducts, out: productCounts.OUT, critical: productCounts.CRITICAL, low: productCounts.LOW, ok: productCounts.OK })
          : t("inventory.summary", { count: totalProducts, out: productCounts.OUT, low: productCounts.LOW, ok: productCounts.OK })}
      </p>

      {view === "restock" ? (
        restockEmpty ? (
          <div className="rounded-2xl bg-card px-4 py-6">
            <EmptyState
              title={filtering ? t("inventory.noMatch") : t("inventory.restockEmpty")}
              icon={<Shirt className="size-8" strokeWidth={1.5} />}
              actions={(
                <Button variant="outline" onClick={() => { setQ(""); clearFilters(); setView("products"); }}>
                  {filtering ? t("sales.clearFilters") : t("inventory.showAll")}
                </Button>
              )}
            />
          </div>
        ) : (
          <div className="grid gap-1" data-testid="restock">
            <div className="flex flex-wrap items-center gap-2 px-1 pb-1">
              <p className="w-full text-sm text-brand-meta sm:w-auto sm:flex-1">{t("inventory.restockTap")}</p>
              <RestockExport items={restockSections.flatMap((s) => s.rows.flatMap((r) => r.variants))}
                storeNames={new Map(stores.map((x) => [x.id, x.name]))}
                scope={storeId ? storeById.get(storeId)?.name ?? "" : t("common.allStores")} />
              <Button asChild variant="outline" size="sm" className="min-h-11">
                <Link href={`/sales/restock?${new URLSearchParams({ store: storeId ?? "", period: "shift" })}`}>{t("soldRestock.button")}</Link>
              </Button>
            </div>
            {restockSections.map((sec) => (
              <section key={sec.status}>
                {sectionHeader(sec.status, sec.labelKey, sec.rows.length)}
                {fold(sec.status, (
                  <ul className="overflow-hidden rounded-2xl bg-card">
                    {sec.rows.flatMap(({ product: p, variants }) => variants.map((v) => {
                      const store = storeById.get(p.store_id);
                      const closed = store?.status === "closed";
                      const vLabel = names.variant(v.size, v.color) || t("common.standard");
                      return (
                        <li
                          key={v.id}
                          data-testid="restock-product"
                          className="relative after:absolute after:bottom-0 after:end-0 after:start-[4.5rem] after:h-px after:bg-brand-sand/70 last:after:hidden"
                        >
                          <div className="grid min-h-16 grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5">
                            <Link href={productHref(v.id)} aria-label={t("product.open", { name: p.name })} className="press block">
                              <ThumbWithDot
                                path={v.variation_image_path ?? v.variant_image_path ?? v.image_path ?? p.image_path}
                                alt={p.name}
                                status={v.stock_status}
                              />
                            </Link>
                            <div className="min-w-0">
                              <ProductName name={p.name} altName={p.alt_name} href={productHref(v.id)}
                                onAddTranslation={() => setEditingProduct(p)}
                                nameClassName="text-[1.0625rem] font-semibold leading-snug text-brand-ink" />
                              <p className="flex items-baseline gap-1 text-sm tabular-nums text-brand-meta">
                                <bdi className="min-w-0 truncate">{vLabel}</bdi>
                                <span aria-hidden>·</span>
                                <span className={cn("shrink-0 font-semibold", v.stock_status === "OUT" ? "text-brand-red" : v.stock_status === "CRITICAL" ? "text-orange-700" : "text-brand-olive")}>
                                  {v.quantity <= 0 ? t("stock.OUT") : t("common.left", { count: v.quantity })}
                                </span>
                                {manyStores && !storeId && store && <bdi className="min-w-0 truncate">· {store.name}</bdi>}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={closed}
                              data-testid="restock-chip"
                              aria-label={`${t("inventory.addStock")}: ${p.name} ${vLabel}`}
                              title={t("inventory.leftOf", { count: v.quantity, threshold: v.low_stock_threshold })}
                              onClick={() => setSettingQty(v)}
                              className="press flex h-11 shrink-0 items-center justify-center rounded-xl bg-brand-mint px-3 text-[0.9375rem] font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:bg-brand-sand disabled:text-brand-meta"
                            >
                              {t("inventory.addStock")}
                            </button>
                          </div>
                        </li>
                      );
                    }))}
                  </ul>
                ))}
              </section>
            ))}
          </div>
        )
      ) : products.length === 0 ? (
        <div className="rounded-2xl bg-card px-4 py-6">
          <EmptyState
            title={items.length === 0 ? t("inventory.empty") : t("inventory.noMatch")}
            icon={<Shirt className="size-8" strokeWidth={1.5} />}
            actions={items.length === 0 && editableStores.length > 0 ? (
              <Button onClick={() => setAdding(true)}><Plus className="size-5" strokeWidth={1.5} /> {t("inventory.addProduct")}</Button>
            ) : items.length > 0 ? (
              <Button variant="outline" onClick={() => { setQ(""); clearFilters(); }}>
                {t("sales.clearFilters")}
              </Button>
            ) : undefined}
          />
        </div>
      ) : (
        <div className="grid gap-1">
                <ul className="overflow-hidden rounded-2xl bg-card">
                  {[...products].sort((a, b) => a.product.name.localeCompare(b.product.name)).map(({ product: p, variants }) => {
                    const store = storeById.get(p.store_id);
                    const closed = store?.status === "closed";
                    const price = p.minPrice === p.maxPrice ? formatMoney(p.minPrice) : `${formatMoney(p.minPrice)}–${formatMoney(p.maxPrice)}`;
                    const single = p.variants.length === 1 && !p.variants[0].size && !p.variants[0].color;
                    const productTags = [...new Map(p.variants.flatMap((v) => v.tags ?? []).map((tg) => [tagKey(tg), tg])).values()];
                    const open = expanded[p.key] ?? filtering;
                    const toggleRow = () => setExpanded((e) => ({ ...e, [p.key]: !open }));
                    return (
                      <li
                        key={p.key}
                        data-testid="product-row"
                        className="relative after:absolute after:bottom-0 after:end-0 after:start-[4.5rem] after:h-px after:bg-brand-sand/70 last:after:hidden"
                      >
                        <div
                          className="grid min-h-16 cursor-pointer grid-cols-[3rem_minmax(0,1fr)_1.5rem] items-center gap-3 px-3 py-2.5"
                          onClick={toggleRow}
                        >
                          <Link
                            href={productHref(p.variants[0].id)}
                            aria-label={t("product.open", { name: p.name })}
                            className="press block"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <ThumbWithDot path={p.image_path} alt={p.name} status={p.status} />
                          </Link>
                          <div className="min-w-0">
                            <ProductName name={p.name} altName={p.alt_name}
                              href={productHref(p.variants[0].id)}
                              onAddTranslation={() => setEditingProduct(p)}
                              nameClassName="text-[1.0625rem] font-semibold leading-snug text-brand-ink" />
                            <button
                              type="button"
                              aria-expanded={open}
                              aria-label={open ? t("inventory.hideVariations", { name: p.name }) : t("inventory.showVariations", { name: p.name })}
                              onClick={(e) => { e.stopPropagation(); toggleRow(); }}
                              className="block w-full truncate rounded-sm text-start text-sm tabular-nums text-brand-meta focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              <bdi>{stockWords(p)}</bdi>
                              {p.status !== "OUT" && p.outCount > 0 && (
                                <bdi className="font-semibold text-brand-red"> · {t("inventory.soldOutCount", { count: p.outCount })}</bdi>
                              )}
                              {" · "}
                              <bdi>{price}</bdi>
                            </button>
                          </div>
<ChevronDown aria-hidden className={cn("size-5 justify-self-end text-brand-meta transition-transform", open && "rotate-180")} strokeWidth={1.5} />
                        </div>
                        {open && (
                          <div className="pb-3 pe-3 ps-[4.5rem] motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200">
                            <p className="py-1 text-sm text-brand-meta">
                              {!single && <>{t("inventory.colors", { count: colorCount(p.variants) })} · {t("product.variationsCount", { count: p.variants.length })}</>}
                              {p.category && <>{!single ? " · " : ""}<bdi>{categoryLabel(p.category, lang)}</bdi></>}
                              {manyStores && !storeId && store && <>{!single || p.category ? " · " : ""}<bdi>{store.name}</bdi></>}
                            </p>
                            {productTags.length > 0 && <TagChips tags={productTags} max={5} className="mb-1" />}
                            <ul className="divide-y divide-brand-sand/70">
                              {variants.map((v) => (
                                <li key={v.id} className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 py-1.5">
                                  <bdi className="min-w-0 truncate text-sm">{names.variant(v.size, v.color) || t("common.standard")}</bdi>
                                  <span className={cn("shrink-0 text-sm font-semibold tabular-nums",
                                    v.stock_status === "OUT" ? "text-brand-red" : v.stock_status === "CRITICAL" ? "text-orange-700" : v.stock_status === "LOW" ? "text-brand-olive" : "text-brand-meta")}>
                                    {v.quantity <= 0 ? t("stock.OUT") : t("common.left", { count: v.quantity })}
                                  </span>
                                  {!showArchived ? (
                                    <button
                                      type="button"
                                      disabled={closed}
                                      aria-label={`${t("inventory.addStock")}: ${p.name} ${names.variant(v.size, v.color) || t("common.standard")}`}
                                      onClick={() => setSettingQty(v)}
                                      className="press flex h-11 shrink-0 items-center justify-center rounded-xl bg-brand-mint px-3 text-[0.9375rem] font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:bg-brand-sand disabled:text-brand-meta"
                                    >
                                      {t("inventory.addStock")}
                                    </button>
                                  ) : (
                                    <span aria-hidden />
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
        </div>
      )}

      <FiltersSheet
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        categories={categories}
        allCount={scopedProducts.length}
        category={category}
        onCategory={setCategory}
        tags={tagCounts}
        tagFilter={tagFilter}
        onToggleTag={(tg) => setTagFilter((f) => toggleTag(f, tg))}
        stores={stores}
        storeCounts={storeCounts}
        storeId={storeId}
        onStore={(id) => { storeChosen.current = true; setStoreId(id); }}
        showStores={showStores}
        isOwner={isOwner}
        showArchived={showArchived}
        onShowArchived={setShowArchived}
        onClear={clearFilters}
        hasActive={filtersActive}
      />
      <ToolsSheet
        open={toolsOpen}
        onOpenChange={setToolsOpen}
        piecesStore={piecesStore}
        onAddProduct={() => setAdding(true)}
      />

      <ItemFormDialog
        open={adding}
        onClose={() => setAdding(false)}
        stores={editableStores}
        defaultStoreId={fixedStoreId || storeId || undefined}
        needsApproval={needsApproval}
        categories={categoryNames}
        brands={brandList(items)}
        isOwner={isOwner}
      />
      <ProductEditDialog
        product={editingProduct}
        onClose={() => setEditingProduct(null)}
        needsApproval={editingProduct ? needsApproval(editingProduct.store_id) : false}
        categories={categoryNames}
      />
      <CatalogDialog
        open={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        store={storeId ? { id: storeId, name: storeById.get(storeId)?.name ?? "" } : null}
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
