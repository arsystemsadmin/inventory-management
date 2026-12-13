"use client";

import { useStockT } from "@/lib/stock-words";
import { brandList } from "@/lib/brands";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Camera, Clock, Shirt, MapPin, Printer, Search, SlidersHorizontal, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { buttonVariants } from "@/components/ui/button";
import { ItemThumb } from "@/components/inventory/item-thumb";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/format";
import { categoryKey, categoryLabel, hasTag, searchableCategory, searchableTags, shortTagLabel, tagGroupOf, tagGroups, tagKey, toggleTag } from "@/lib/tags";
import { ageBand, daysOut, storeModule } from "@/lib/store-modules";
import { AGE_STYLE } from "./age-style";
import { useActiveStore, useStoreType } from "@/lib/active-store";
import { useLang, useT } from "@/i18n/client";
import type { Item, Role } from "@/lib/types";
import type { InventoryStore } from "@/components/inventory/inventory-view";
import { PieceSheet } from "./piece-sheet";
import { inCart, useCart } from "@/lib/cart";

/** When a piece sold (from its sales), for the Sold tab. */
export type SoldInfo = Record<string, { at: string; cents: number }>;

type Sort = "newest" | "oldest" | "priceHigh" | "priceLow";
type Shelf = "rack" | "sold";

/**
 * Stock for stores of one-off pieces (vintage, jewelry…): a photo grid, the
 * way people find things on a rail or in a case. Each photo shows its price,
 * the headline tags (size, era) and how long it's been out; tap it to sell,
 * mark it down or move it. Sold pieces move to their own tab.
 */
export function RackView({ items, stores, role, sold }: {
  items: Item[];
  stores: InventoryStore[];
  role: Role;
  sold: SoldInfo;
}) {
  const t = useT();
  const st = useStockT();
  const lang = useLang();
  const type = useStoreType();
  const mod = storeModule(type);
  const { activeStoreId } = useActiveStore();
  const storeId = stores.some((s) => s.id === activeStoreId) ? activeStoreId : "";
  const [shelf, setShelf] = useState<Shelf>("rack");
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [age, setAge] = useState<"" | "old">("");
  const [sort, setSort] = useState<Sort>("newest");
  const [showFilters, setShowFilters] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  // Re-rendered every minute or so is plenty for "days on the rack".
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 3_600_000); return () => clearInterval(id); }, []);

  const inStore = useMemo(() => items.filter((i) => !i.archived && (!storeId || i.store_id === storeId)), [items, storeId]);
  // Pieces in the bag (cart) are off the rack until the sale is done or they're put back.
  const cart = useCart();
  const onRack = useMemo(() => inStore.filter((i) => i.quantity - inCart(cart, i.id) > 0), [inStore, cart]);
  const gone = useMemo(() => inStore.filter((i) => i.quantity <= 0), [inStore]);
  const brands = useMemo(() => brandList(inStore), [inStore]);
  const pool = shelf === "rack" ? onRack : gone;

  const categories = useMemo(() => {
    const seen = new Map<string, { label: string; n: number }>();
    for (const i of pool) {
      if (!i.category) continue;
      const k = categoryKey(i.category);
      const e = seen.get(k);
      if (e) e.n++; else seen.set(k, { label: categoryLabel(i.category, lang), n: 1 });
    }
    return [...seen.entries()].sort((a, b) => b[1].n - a[1].n).map(([key, v]) => ({ key, ...v }));
  }, [pool, lang]);

  // One-tap filter rows (size, era…): only values that are actually on the rack.
  const filterRows = useMemo(() => {
    const groups = tagGroups(type);
    return mod.filterGroups.map((key) => {
      const counts = new Map<string, { tag: string; n: number }>();
      for (const i of pool) for (const tg of i.tags ?? []) {
        if (tagGroupOf(tg) !== key) continue;
        const k = tagKey(tg); const e = counts.get(k);
        if (e) e.n++; else counts.set(k, { tag: tg, n: 1 });
      }
      const group = groups.find((g) => g.key === key);
      // Keep the group's own order (XS, S, M…), then anything typed in.
      const order = (tg: string) => {
        const i = group?.tags.findIndex((d) => tagKey(d.en) === tagKey(tg)) ?? -1;
        return i < 0 ? 999 : i;
      };
      const tags = [...counts.values()].sort((a, b) => order(a.tag) - order(b.tag) || b.n - a.n);
      return { key, title: group?.[lang] ?? key, tags };
    }).filter((r) => r.tags.length > 0);
  }, [mod.filterGroups, pool, type, lang]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = pool.filter((i) => {
      if (category && categoryKey(i.category) !== category) return false;
      if (!tagFilter.every((tg) => hasTag(i.tags ?? [], tg))) return false;
      if (age === "old" && shelf === "rack") {
        const d = daysOut(i.created_at, now);
        if (d === null || ageBand(d) === "fresh" || ageBand(d) === "settling") return false;
      }
      if (!needle) return true;
      return [i.name.toLowerCase(), i.sku?.toLowerCase(), searchableCategory(i.category), searchableTags(i.tags), i.location?.toLowerCase(), i.brand?.toLowerCase()]
        .some((v) => v?.includes(needle));
    });
    const added = (i: Item) => Date.parse(i.created_at ?? i.updated_at) || 0;
    const soldAt = (i: Item) => Date.parse(sold[i.id]?.at ?? i.updated_at) || 0;
    return list.sort((a, b) => {
      if (shelf === "sold" && (sort === "newest" || sort === "oldest")) return sort === "newest" ? soldAt(b) - soldAt(a) : soldAt(a) - soldAt(b);
      switch (sort) {
        case "oldest": return added(a) - added(b);
        case "priceHigh": return b.price_cents - a.price_cents;
        case "priceLow": return a.price_cents - b.price_cents;
        default: return added(b) - added(a);
      }
    });
  }, [pool, q, category, tagFilter, age, shelf, sort, sold, now]);

  const rackValue = onRack.reduce((n, i) => n + i.price_cents * i.quantity, 0);
  const oldCount = onRack.filter((i) => { const d = daysOut(i.created_at, now); return d !== null && (ageBand(d) === "slow" || ageBand(d) === "stale"); }).length;
  const filtersOn = !!category || tagFilter.length > 0 || age === "old";
  const clearFilters = () => { setCategory(""); setTagFilter([]); setAge(""); };
  const open = items.find((i) => i.id === openId) ?? null;
  const labelsHref = `/inventory/labels?${new URLSearchParams({
    ...(storeId ? { store: storeId } : {}),
    ids: shown.slice(0, 200).map((i) => i.id).join(","),
  })}`;

  const headline = (i: Item) => {
    const out: string[] = [];
    for (const g of mod.cardGroups) {
      const tg = (i.tags ?? []).find((x) => tagGroupOf(x) === g);
      if (tg) out.push(shortTagLabel(tg, lang));
    }
    return out;
  };

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">{t(mod.stockLabel as never)}</h1>
          <p className="text-sm text-muted-foreground">
            {st("rack.summary", { count: onRack.length, value: formatMoney(rackValue) })}
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/inventory/racks" className={buttonVariants({ variant: "outline", size: "sm" })} data-testid="open-racks">
            <Shirt className="size-4" /> {st("racks.title")}
          </Link>
          <Link href={labelsHref} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Printer className="size-4" /> {st("rack.printTags")}
          </Link>
          <Link href="/inventory/add" className={buttonVariants({ size: "sm" })}>
            <Camera className="size-4" /> {t("nav.add")}
          </Link>
        </div>
      </div>

      {/* Rack / Sold */}
      <div role="tablist" aria-label={t(mod.stockLabel as never)} className="grid grid-cols-2 rounded-lg bg-muted p-1 text-sm font-medium">
        {(["rack", "sold"] as const).map((s) => (
          <button key={s} type="button" role="tab" aria-selected={shelf === s} onClick={() => { setShelf(s); setTagFilter([]); setCategory(""); }}
            className={cn("rounded-md py-2 transition-colors", shelf === s ? "bg-background shadow-sm" : "text-muted-foreground")}>
            {s === "rack" ? st("rack.onRack", { count: onRack.length }) : st("rack.sold", { count: gone.length })}
          </button>
        ))}
      </div>

      {shelf === "rack" && oldCount > 0 && age !== "old" && (
        <button type="button" onClick={() => { setAge("old"); setSort("oldest"); }}
          className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-start text-sm text-amber-900">
          <Clock className="size-4 shrink-0 text-amber-600" />
          <span className="flex-1">{st("rack.oldBanner", { count: oldCount })}</span>
          <span className="shrink-0 underline">{t("inventory.show")}</span>
        </button>
      )}

      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={st("rack.search")} className="ps-9" aria-label={st("rack.search")} />
        </div>
        <button type="button" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters} aria-label={st("rack.filters")}
          className={cn(buttonVariants({ variant: filtersOn ? "default" : "outline" }), "shrink-0")}>
          <SlidersHorizontal className="size-4" />
          <span className="hidden sm:inline">{st("rack.filters")}</span>
        </button>
        <NativeSelect value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label={st("rack.sort")} className="w-auto shrink-0">
          <option value="newest">{shelf === "sold" ? st("rack.recentlySold") : st("rack.newest")}</option>
          <option value="oldest">{shelf === "sold" ? st("rack.firstSold") : st("rack.oldest")}</option>
          <option value="priceHigh">{st("rack.priceHigh")}</option>
          <option value="priceLow">{st("rack.priceLow")}</option>
        </NativeSelect>
      </div>

      {/* Categories: always one tap away. */}
      {categories.length > 1 && (
        <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none]" role="group" aria-label={t("fields.category")}>
          <Chip on={!category} onClick={() => setCategory("")}>{st("rack.all")}</Chip>
          {categories.map((c) => (
            <Chip key={c.key} on={category === c.key} onClick={() => setCategory(category === c.key ? "" : c.key)}>
              <bdi>{c.label}</bdi> <span className="opacity-60">{c.n}</span>
            </Chip>
          ))}
        </div>
      )}

      {showFilters && (
        <div className="grid gap-2 rounded-lg border p-3" role="group" aria-label={st("rack.filters")}>
          {shelf === "rack" && (
            <FilterRow title={st("rack.timeOnRack")}>
              <Chip on={age === "old"} onClick={() => setAge(age === "old" ? "" : "old")}>{st("rack.over6Weeks")}</Chip>
            </FilterRow>
          )}
          {filterRows.map((row) => (
            <FilterRow key={row.key} title={row.title}>
              {row.tags.map(({ tag, n }) => (
                <Chip key={tagKey(tag)} on={hasTag(tagFilter, tag)} onClick={() => setTagFilter((f) => toggleTag(f, tag))}>
                  <bdi>{shortTagLabel(tag, lang)}</bdi> <span className="opacity-60">{n}</span>
                </Chip>
              ))}
            </FilterRow>
          ))}
          {filterRows.length === 0 && shelf === "sold" && <p className="text-sm text-muted-foreground">{st("rack.noFilters")}</p>}
        </div>
      )}

      {filtersOn && (
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          {age === "old" && <Removable onClick={() => setAge("")}>{st("rack.over6Weeks")}</Removable>}
          {tagFilter.map((tg) => <Removable key={tagKey(tg)} onClick={() => setTagFilter((f) => toggleTag(f, tg))}>{shortTagLabel(tg, lang)}</Removable>)}
          {category && <Removable onClick={() => setCategory("")}>{categories.find((c) => c.key === category)?.label ?? category}</Removable>}
          <button type="button" onClick={clearFilters} className="px-1 text-muted-foreground underline">{st("rack.clear")}</button>
        </div>
      )}

      {shown.length === 0 ? (
        <div className="grid place-items-center gap-3 rounded-xl border border-dashed py-14 text-center text-muted-foreground">
          <p>{pool.length === 0 ? (shelf === "rack" ? st("rack.emptyRack") : st("rack.emptySold")) : st("rack.noMatch")}</p>
          {pool.length === 0 && shelf === "rack" && (
            <Link href="/inventory/add" className={buttonVariants({ size: "lg" })}><Camera className="size-5" /> {st("rack.addFirst")}</Link>
          )}
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" data-testid="rack-grid">
          {shown.map((i) => {
            const days = daysOut(i.created_at, now);
            const band = days === null ? null : ageBand(days);
            const soldInfo = sold[i.id];
            const soldDays = soldInfo ? daysOut(i.created_at, Date.parse(soldInfo.at)) : null;
            return (
              <li key={i.id}>
                <button type="button" onClick={() => setOpenId(i.id)} data-testid="rack-piece"
                  className="group relative block w-full overflow-hidden rounded-xl border bg-card text-start transition-transform active:scale-[0.98]">
                  <ItemThumb path={i.image_path} alt={i.name} className={cn("aspect-[4/5] w-full rounded-none border-0", shelf === "sold" && "opacity-60 grayscale")} />
                  {shelf === "rack" && mod.tracksAge && days !== null && band && (
                    <span className={cn("absolute top-1.5 start-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold", AGE_STYLE[band])}>
                      {st("rack.days", { count: days })}
                    </span>
                  )}
                  {shelf === "sold" && (
                    <span className="absolute top-1.5 start-1.5 rounded-full bg-foreground px-2 py-0.5 text-[11px] font-semibold text-background">
                      {soldDays !== null ? st("rack.soldIn", { count: soldDays }) : st("rack.soldShort")}
                    </span>
                  )}
                  {headline(i).length > 0 && (
                    <span className="absolute top-1.5 end-1.5 flex gap-1">
                      {headline(i).map((h) => (
                        <span key={h} className="rounded-md bg-background/90 px-1.5 py-0.5 text-xs font-bold shadow-sm"><bdi>{h}</bdi></span>
                      ))}
                    </span>
                  )}
                  <span className="grid gap-0.5 p-2">
                    <span className="flex items-baseline justify-between gap-1">
                      <span className="text-base font-bold tabular-nums">{formatMoney(soldInfo && shelf === "sold" ? soldInfo.cents : i.price_cents)}</span>
                      {i.quantity > 1 && <span className="text-xs text-muted-foreground">×{i.quantity}</span>}
                    </span>
                    {i.brand && <span className="truncate text-xs font-semibold" data-testid="card-brand"><bdi>{i.brand}</bdi></span>}
                    <span className="truncate text-xs text-muted-foreground"><bdi>{i.name}</bdi></span>
                    {mod.tracksLocation && i.location && (
                      <span className="flex items-center gap-0.5 truncate text-[11px] text-muted-foreground">
                        <MapPin className="size-3 shrink-0" /><bdi>{i.location}</bdi>
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <PieceSheet item={open} role={role} sold={open ? sold[open.id] : undefined} onClose={() => setOpenId(null)} brands={brands} />
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} onClick={onClick}
      className={cn(
        "shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-sm transition-colors active:scale-95",
        on ? "border-foreground bg-foreground text-background" : "bg-background hover:bg-muted",
      )}>
      {children}
    </button>
  );
}

function FilterRow({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1">
      <span className="text-xs font-medium text-muted-foreground">{title}</span>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function Removable({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1 rounded-full bg-foreground py-0.5 ps-2.5 pe-1 text-background">
      <bdi>{children}</bdi>
      <button type="button" onClick={onClick} className="grid size-5 place-items-center rounded-full hover:bg-background/20" aria-label="✕">
        <X className="size-3" />
      </button>
    </span>
  );
}
