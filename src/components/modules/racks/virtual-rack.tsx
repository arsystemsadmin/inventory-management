"use client";

import { useStockT } from "@/lib/stock-words";
import { brandTitle } from "@/lib/brands";
import { itemImageUrl } from "@/lib/item-images";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useLang } from "@/i18n/client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { shortTagLabel, tagGroupOf } from "@/lib/tags";
import type { Item } from "@/lib/types";
import type { RackSpot } from "@/lib/rack-photos";

type Hung = { spot: RackSpot; item: Item };

const SLOT = 92; // px per hanger
const activeKey = (rackId: string) => `binventory-rack-active-${rackId}`;

/**
 * The rack drawn like the real one: a chrome rail on two posts with wheels,
 * and the items hanging from it in the same order as on the real rail. Swipe
 * to slide the items along the rail like browsing a real rack; the one in the
 * middle is the active item (shown bigger, with its details and a Sell
 * button underneath). Tap any item to open it.
 */
export function VirtualRack({ hung, onPick, onSell, rackId, style = "rack" }: {
  hung: Hung[];
  onPick: (item: Item) => void;
  /** Sell the active item straight away. */
  onSell?: (item: Item) => void;
  /** Remembers which item was active on this rack. */
  rackId?: string;
  /** "tray": jewelry laid out on a velvet board instead of hanging. */
  style?: "rack" | "tray";
}) {
  if (style === "tray") return <VirtualTray hung={hung} onPick={onPick} />;
  return <RackCarousel hung={hung} onPick={onPick} onSell={onSell} rackId={rackId} />;
}

function RackCarousel({ hung, onPick, onSell, rackId }: {
  hung: Hung[];
  onPick: (item: Item) => void;
  onSell?: (item: Item) => void;
  rackId?: string;
}) {
  const st = useStockT();
  const lang = useLang();
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const tallest = Math.max(...hung.map((h) => h.spot.h), 0.01);
  const ids = hung.map((h) => h.item.id).join(",");

  const centre = (i: number, smooth: boolean) => {
    const el = scroller.current;
    const slot = el?.querySelectorAll<HTMLElement>("[data-slot]")[i];
    if (!el || !slot) return;
    el.scrollTo({ left: slot.offsetLeft + slot.offsetWidth / 2 - el.clientWidth / 2, behavior: smooth ? "smooth" : "instant" });
  };

  // On load: the item that was active last time on this rack, else the first one.
  useLayoutEffect(() => {
    let i = 0;
    try {
      const saved = rackId ? window.localStorage.getItem(activeKey(rackId)) : null;
      const at = saved ? hung.findIndex((h) => h.item.id === saved) : -1;
      if (at >= 0) i = at;
    } catch { /* ignore */ }
    setActive(i);
    centre(i, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rackId, ids]);

  // The active item is whichever hanger is nearest the middle.
  const frame = useRef(0);
  const onScroll = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const el = scroller.current;
      if (!el) return;
      const mid = el.scrollLeft + el.clientWidth / 2;
      let best = 0, dist = Infinity;
      el.querySelectorAll<HTMLElement>("[data-slot]").forEach((s, i) => {
        const d = Math.abs(s.offsetLeft + s.offsetWidth / 2 - mid);
        if (d < dist) { dist = d; best = i; }
      });
      if (best !== active) {
        setActive(best);
        try { if (rackId && hung[best]) window.localStorage.setItem(activeKey(rackId), hung[best].item.id); } catch { /* ignore */ }
      }
    });
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const cur = hung[active]?.item;
  const step = (d: number) => centre(Math.min(hung.length - 1, Math.max(0, active + d)), true);
  const sizes = cur ? (cur.tags ?? []).filter((x) => tagGroupOf(x) === "size").map((x) => shortTagLabel(x, lang)) : [];

  return (
    <div className="grid gap-3">
      {/* The frame stays put; the hangers slide along the rail. Always left-to-right, like the real rack. */}
      <div dir="ltr" className="relative -mx-4 h-[22rem] overflow-hidden" data-testid="virtual-rack">
        <div aria-hidden className="absolute left-3 top-3 bottom-12 w-2.5 rounded-full bg-gradient-to-r from-zinc-300 via-zinc-100 to-zinc-400 shadow-sm dark:from-zinc-600 dark:via-zinc-400 dark:to-zinc-700" />
        <div aria-hidden className="absolute right-3 top-3 bottom-12 w-2.5 rounded-full bg-gradient-to-r from-zinc-300 via-zinc-100 to-zinc-400 shadow-sm dark:from-zinc-600 dark:via-zinc-400 dark:to-zinc-700" />
        <div aria-hidden className="absolute inset-x-2 top-4 h-2.5 rounded-full bg-gradient-to-b from-zinc-100 via-zinc-400 to-zinc-300 shadow dark:from-zinc-400 dark:via-zinc-600 dark:to-zinc-500" />
        <div aria-hidden className="absolute inset-x-2 bottom-10 h-3 rounded-sm bg-gradient-to-b from-zinc-100 to-zinc-300 shadow dark:from-zinc-500 dark:to-zinc-700" />
        {[0, 1].map((i) => (
          <div key={i} aria-hidden className={cn("absolute bottom-3 size-7 rounded-full border-4 border-zinc-700 bg-zinc-900 shadow-md", i ? "right-1.5" : "left-1.5")} />
        ))}
        <div aria-hidden className="absolute inset-x-14 bottom-1 h-3 rounded-[50%] bg-black/10 blur-md" />

        <div ref={scroller} onScroll={onScroll} data-testid="rack-scroller"
          className="@container absolute inset-x-5 top-2 bottom-14 snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <ul className="flex h-full w-max items-start" style={{ paddingInline: `calc(50cqw - ${SLOT / 2}px)` }}>
            {hung.map(({ spot, item }, i) => {
              const url = itemImageUrl(item.image_path);
              const height = Math.round(140 + 90 * (spot.h / tallest));
              const on = i === active;
              return (
                <li key={item.id} data-slot style={{ width: SLOT }} className="shrink-0 snap-center px-1">
                  <button type="button" onClick={() => (on ? onPick(item) : centre(i, true))} data-testid="rack-item" aria-current={on || undefined}
                    aria-label={`${brandTitle(item)} · ${formatMoney(item.price_cents)}`}
                    className={cn("group flex w-full origin-top flex-col items-center rounded-xl outline-none transition-[transform,opacity] duration-300 ease-out focus-visible:ring-2 focus-visible:ring-ring",
                      on ? "relative z-10 scale-[1.2]" : "scale-100 opacity-80")}>
                    <svg aria-hidden width="46" height="24" viewBox="0 0 44 24" className="relative z-10">
                      <path d="M22 2c3 0 4 2 4 4s-2 3-4 4v3" fill="none" stroke="#71717a" strokeWidth="2" strokeLinecap="round" />
                      <path d="M22 12 L3 22 h38 Z" fill="none" stroke="#a1a1aa" strokeWidth="2.2" strokeLinejoin="round" />
                    </svg>
                    <span style={{ height }}
                      className={cn("-mt-1 block w-full overflow-hidden rounded-t-2xl rounded-b-lg border border-black/5 bg-muted transition-shadow",
                        on ? "shadow-xl" : "shadow-md")}>
                      {url ? (
                        // eslint-disable-next-line @next/next/no-img-element -- cut-out photos; no optimizer on Workers
                        <img src={url} alt="" draggable={false} className="size-full object-cover object-[50%_8%]" />
                      ) : (
                        <span className="grid size-full place-items-center p-1 text-center text-[11px] text-muted-foreground">{item.name}</span>
                      )}
                    </span>
                    <span className="mt-1.5 rounded-sm border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-amber-950 shadow-sm">
                      {formatMoney(item.price_cents).replace(/\.00$/, "")}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        {hung.length === 0 && (
          <p className="absolute inset-x-10 top-1/3 text-center text-sm text-muted-foreground">{st("racks.emptyRack")}</p>
        )}
      </div>

      {cur && (
        <div className="flex items-center gap-2 rounded-xl border p-2" data-testid="rack-active">
          <Button variant="ghost" size="icon" onClick={() => step(-1)} disabled={active === 0} aria-label={st("racks.prev")}>
            <ChevronLeft className="rtl:rotate-180" />
          </Button>
          <button type="button" onClick={() => onPick(cur)} className="min-w-0 flex-1 text-start">
            {cur.brand && <span className="block truncate text-xs font-semibold uppercase tracking-wide text-muted-foreground"><bdi>{cur.brand}</bdi></span>}
            <span className="block truncate font-medium"><bdi>{cur.name}</bdi></span>
            <span className="block text-xs text-muted-foreground">
              {[...sizes, st("racks.position", { n: active + 1, count: hung.length })].join(" · ")}
            </span>
          </button>
          {onSell && (
            <Button variant="success" onClick={() => onSell(cur)} data-testid="rack-active-sell">
              {formatMoney(cur.price_cents).replace(/\.00$/, "")}
            </Button>
          )}
          <Button variant="ghost" size="icon" onClick={() => step(1)} disabled={active >= hung.length - 1} aria-label={st("racks.next1")}>
            <ChevronRight className="rtl:rotate-180" />
          </Button>
        </div>
      )}
    </div>
  );
}

/** Jewelry: pieces laid out on a dark velvet board, each a button. */
function VirtualTray({ hung, onPick }: { hung: Hung[]; onPick: (item: Item) => void }) {
  return (
    <div className="rounded-2xl border-8 border-amber-900/80 bg-[radial-gradient(ellipse_at_center,#3f3f46,#18181b)] p-4 shadow-inner" data-testid="virtual-rack">
      <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5">
        {hung.map(({ item }) => {
          const url = itemImageUrl(item.image_path);
          return (
            <li key={item.id}>
              <button type="button" onClick={() => onPick(item)} data-testid="rack-item" aria-label={`${brandTitle(item)} · ${formatMoney(item.price_cents)}`}
                className="group grid w-full justify-items-center gap-1 rounded-xl p-1 outline-none focus-visible:ring-2 focus-visible:ring-amber-300">
                <span className="grid aspect-square w-full place-items-center">
                  {url && (
                    // eslint-disable-next-line @next/next/no-img-element -- cut-out photos
                    <img src={url} alt="" draggable={false} className="max-h-full max-w-full object-contain drop-shadow-[0_6px_8px_rgba(0,0,0,0.6)] transition-transform group-hover:scale-105 group-active:scale-95" />
                  )}
                </span>
                <span className="rounded-sm bg-amber-50 px-1.5 text-[11px] font-bold tabular-nums text-amber-950">{formatMoney(item.price_cents).replace(/\.00$/, "")}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The real photo with a tappable box on each item (sold ones dimmed). */
export function PhotoHotspots({ src, spots, items, bagged, onPick }: {
  src: string;
  spots: RackSpot[];
  items: Map<string, Item>;
  /** Pieces in the cart right now. */
  bagged?: Set<string>;
  onPick: (item: Item) => void;
}) {
  const st = useStockT();
  return (
    <div className="relative overflow-hidden rounded-xl border" data-testid="rack-photo">
      {/* eslint-disable-next-line @next/next/no-img-element -- user photo */}
      <img src={src} alt="" className="block w-full select-none" draggable={false} />
      {spots.map((s) => {
        const i = [...spots].sort((a, b) => a.x - b.x).indexOf(s);
        const item = items.get(s.item_id);
        if (!item) return null;
        const sold = item.quantity <= 0 || item.archived;
        const inBag = !sold && !!bagged?.has(item.id);
        return (
          <button key={s.item_id} type="button" onClick={() => onPick(item)} data-testid="photo-spot"
            aria-label={`${brandTitle(item)} · ${sold ? st("rack.soldShort") : formatMoney(item.price_cents)}`}
            className={cn(
              "absolute rounded-lg ring-2 transition-colors focus-visible:ring-4",
              sold || inBag ? "bg-black/45 ring-white/40" : "ring-white/90 shadow-[0_0_0_1px_rgba(0,0,0,0.35)] hover:bg-white/15 active:bg-white/25",
            )}
            style={{ left: `${s.x * 100}%`, top: `${s.y * 100}%`, width: `${s.w * 100}%`, height: `${s.h * 100}%` }}>
            <span className={cn(
              "absolute start-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[11px] font-bold shadow rtl:translate-x-1/2",
              // Narrow neighbours on a dense rack: alternate label heights so they don't overlap.
              s.w < 0.12 && i % 2 ? "bottom-8" : "bottom-1",
              sold ? "bg-foreground text-background" : "bg-background/95 text-foreground",
            )}>
              {sold ? st("rack.soldShort") : inBag ? <ShoppingBag className="size-3.5" aria-label={st("cart.allInCart")} /> : formatMoney(item.price_cents).replace(/\.00$/, "")}
            </span>
          </button>
        );
      })}
    </div>
  );
}
