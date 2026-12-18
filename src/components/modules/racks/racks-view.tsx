"use client";

import { useStockT } from "@/lib/stock-words";
import { brandList } from "@/lib/brands";
import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Camera, Image as ImageIcon, Shirt, Trash2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { PieceSheet } from "@/components/modules/pieces/piece-sheet";
import { useActions } from "@/lib/actions-context";
import { useActiveStore, useStoreType } from "@/lib/active-store";
import { useRefresh } from "@/lib/nav-progress";
import { itemImageUrl } from "@/lib/item-images";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";
import type { Item, Role } from "@/lib/types";
import type { RackPhoto } from "@/lib/rack-photos";
import { PhotoHotspots, VirtualRack } from "./virtual-rack";
import { SellDialog } from "@/components/inventory/sell-dialog";
import { useCart } from "@/lib/cart";

const VIEW_KEY = "binventory-rack-view";

/**
 * Rack photos of the store you're working in: each one drawn as a rack with
 * its items hanging on it (or the real photo with a box on each item). Tap an
 * item to sell it, bag it or mark it down.
 */
export function RacksView({ photos, items, role, userId, initialId, needsUpdate }: {
  photos: RackPhoto[];
  items: Item[];
  role: Role;
  userId: string;
  initialId?: string;
  /** Migration 29 hasn't run yet. */
  needsUpdate?: boolean;
}) {
  const t = useT();
  const st = useStockT();
  const router = useRouter();
  const actions = useActions();
  const [refresh] = useRefresh();
  const type = useStoreType();
  const { activeStoreId } = useActiveStore();
  const shown = useMemo(() => photos.filter((p) => !activeStoreId || p.store_id === activeStoreId), [photos, activeStoreId]);
  const [id, setId] = useState(initialId && shown.some((p) => p.id === initialId) ? initialId : shown[0]?.id ?? "");
  useEffect(() => { if (!shown.some((p) => p.id === id)) setId(shown[0]?.id ?? ""); }, [shown, id]);
  const [view, setView] = useState<"rack" | "photo">("rack");
  useEffect(() => { try { if (window.localStorage.getItem(VIEW_KEY) === "photo") setView("photo"); } catch { /* ignore */ } }, []);
  const pickView = (v: "rack" | "photo") => { setView(v); try { window.localStorage.setItem(VIEW_KEY, v); } catch { /* ignore */ } };
  const [openId, setOpenId] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const brands = useMemo(() => brandList(items), [items]);
  const [selling, setSelling] = useState<Item | null>(null);
  const photo = shown.find((p) => p.id === id);
  // Pieces in the bag (cart) are off the rack until the sale is done or they're put back.
  const cart = useCart();
  const bagged = useMemo(() => new Set(cart.filter((l) => l.quantity >= (byId.get(l.item.id)?.quantity ?? l.item.quantity)).map((l) => l.item.id)), [cart, byId]);
  const onRack = (p: RackPhoto) => p.spots.filter((s) => { const i = byId.get(s.item_id); return i && !i.archived && i.quantity > 0 && !bagged.has(i.id); });
  const hung = photo ? onRack(photo).map((spot) => ({ spot, item: byId.get(spot.item_id)! })) : [];
  const soldCount = photo ? photo.spots.filter((s) => { const i = byId.get(s.item_id); return !i || i.archived || i.quantity <= 0; }).length : 0;
  const open = openId ? byId.get(openId) ?? null : null;
  const canDelete = !!photo && (role === "owner" || photo.created_by === userId);

  const remove = () => {
    if (!photo || !window.confirm(st("racks.deleteConfirm", { name: photo.name || st("racks.untitled") }))) return;
    start(async () => {
      const r = await actions.deleteRackPhoto(photo.id);
      if (!r.ok) { toast.error(r.error); return; }
      toast.success(r.message);
      refresh();
    });
  };

  return (
    <div className="grid gap-3">
      <div className="flex items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">{st("racks.title")}</h1>
          <p className="text-sm text-muted-foreground">{st("racks.hint")}</p>
        </div>
        <Link href="/inventory/racks/new" className={buttonVariants({ size: "sm" })}>
          <Camera className="size-4" /> {st("racks.new")}
        </Link>
      </div>

      {needsUpdate ? (
        <p className="rounded-lg border border-brand-yellow/70 bg-brand-pale px-3 py-2 text-sm text-brand-olive">{st("racks.needsUpdate")}</p>
      ) : shown.length === 0 ? (
        <div className="grid justify-items-center gap-3 rounded-2xl border border-dashed px-6 py-12 text-center">
          <Shirt className="size-10 text-muted-foreground" />
          <p className="max-w-sm text-sm text-muted-foreground">{st("racks.empty")}</p>
          <Link href="/inventory/racks/new" className={buttonVariants({ size: "lg" })}><Camera className="size-5" /> {st("racks.snapFirst")}</Link>
        </div>
      ) : (
        <>
          <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none]" role="tablist" aria-label={st("racks.title")}>
            {shown.map((p) => (
              <button key={p.id} type="button" role="tab" aria-selected={p.id === id} onClick={() => setId(p.id)}
                className={cn("flex shrink-0 items-center gap-2 rounded-md border py-1 ps-1 pe-3 text-sm",
                  p.id === id ? "border-brand-olive/50 bg-brand-yellow text-brand-deep" : "bg-background hover:bg-muted")}>
                {/* eslint-disable-next-line @next/next/no-img-element -- small thumbnail */}
                <img src={itemImageUrl(p.image_path) ?? ""} alt="" className="size-7 rounded-full object-cover" />
                <bdi>{p.name || st("racks.untitled")}</bdi> <span className="opacity-60">{onRack(p).length}</span>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 rounded-lg bg-muted p-1 text-sm font-medium" role="tablist" aria-label={st("racks.view")}>
            {(["rack", "photo"] as const).map((v) => (
              <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => pickView(v)}
                className={cn("flex items-center justify-center gap-1.5 rounded-md py-2", view === v ? "bg-brand-pale font-medium" : "text-muted-foreground")}>
                {v === "rack" ? <Shirt className="size-4" /> : <ImageIcon className="size-4" />}
                {t(v === "rack" ? "racks.viewRack" : "racks.viewPhoto")}
              </button>
            ))}
          </div>

          {photo && (view === "rack" ? (
            <VirtualRack key={photo.id} rackId={photo.id} hung={hung} onPick={(i) => setOpenId(i.id)} onSell={setSelling}
              style={type === "jewelry" ? "tray" : "rack"} />
          ) : (
            <PhotoHotspots src={itemImageUrl(photo.image_path) ?? ""} spots={photo.spots} items={byId} bagged={bagged} onPick={(i) => setOpenId(i.id)} />
          ))}

          {photo && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
              <span>
                {st("racks.count", { count: hung.length, value: formatMoney(hung.reduce((n, h) => n + h.item.price_cents, 0)) })}
                {soldCount > 0 && ` · ${st("racks.soldCount", { count: soldCount })}`}
              </span>
              <span className="flex gap-1">
                <Button variant="ghost" size="sm" onClick={() => router.push(`/inventory/racks/new?add=${photo.id}`)}>
                  <Camera className="size-4" /> {st("racks.addMore")}
                </Button>
                {canDelete && (
                  <Button variant="ghost" size="sm" disabled={pending} onClick={remove} aria-label={st("racks.delete")}>
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </span>
            </div>
          )}
        </>
      )}

      <PieceSheet item={open} role={role} onClose={() => setOpenId(null)} brands={brands} />
      <SellDialog item={selling} variants={selling ? [selling] : []} onClose={() => setSelling(null)} />
    </div>
  );
}
