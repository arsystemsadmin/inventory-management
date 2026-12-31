"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CopyPlus, Link2, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { useT } from "@/i18n/client";
import { formatMoney, isolate } from "@/lib/format";
import { useActions } from "@/lib/actions-context";
import { mergeCatalogRows } from "@/lib/catalog-cache";
import { useNames } from "@/lib/use-names";
import { searchableName } from "@/lib/color-names";
import { searchableCategory, searchableTags } from "@/lib/tags";
import { catalogKeyOf } from "@/lib/catalog";
import { matchesSearch } from "@/lib/normalize";
import type { Item } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ItemThumb } from "@/components/inventory/item-thumb";

export type UnknownStore = { id: string; name: string };

/**
 * A scanned code no item in the active store carries. Three ways forward:
 * copy it here when another store of the business already has it, add it
 * as a new item (Quick setup, code prefilled as the SKU), or link the
 * code to an existing item so it scans as that item from now on.
 * The active store is the only store involved — no picker.
 */
export function UnknownBarcodeSheet({ code, items, stores, storeId, onClose, onLinked, onCopied, copyNote }: {
  code: string | null;
  items: Item[];
  stores: UnknownStore[];
  storeId: string;
  onClose: () => void;
  /** Link applied: the caller can put the item in the cart. */
  onLinked: (item: Item) => void;
  /** Copied here with quantity 1 (the scanned piece). Count mode tallies it. */
  onCopied?: (item: Item) => void;
  /** Toast note after a copy; defaults to the Sell wording. */
  copyNote?: string;
}) {
  const t = useT();
  const names = useNames();
  const actions = useActions();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<"copy" | "link" | null>(null);
  const busyRef = useRef(false);
  const [sourceId, setSourceId] = useState<string | null>(null);

  const norm = (code ?? "").trim().toLowerCase();
  const elsewhere = useMemo(
    () => (norm
      ? items.filter((i) => i.store_id !== storeId && !i.archived && (i.sku ?? "").toLowerCase() === norm)
      : []),
    [items, storeId, norm],
  );
  // Same code on different items in other stores (BIN-18): never pick
  // silently — the person chooses which item this code means here.
  const distinctElsewhere = useMemo(() => {
    const byKey = new Map<string, Item>();
    for (const i of elsewhere) if (!byKey.has(catalogKeyOf(i))) byKey.set(catalogKeyOf(i), i);
    return [...byKey.values()];
  }, [elsewhere]);
  const ambiguous = distinctElsewhere.length > 1;
  const source = ambiguous
    ? distinctElsewhere.find((i) => i.id === sourceId) ?? null
    : elsewhere[0] ?? null;
  const sourceStore = source ? stores.find((s) => s.id === source.store_id)?.name ?? "" : "";

  const candidates = useMemo(() => items
    .filter((i) => i.store_id === storeId && !i.archived)
    .filter((i) => matchesSearch(q, [
      i.name, i.alt_name, searchableCategory(i.category), i.sku, searchableName(i.size),
      searchableName(i.color), searchableTags(i.tags), i.brand,
    ]))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 30), [items, storeId, q]);
  const selected = candidates.find((i) => i.id === selectedId)
    ?? items.find((i) => i.id === selectedId && i.store_id === storeId) ?? null;

  const label = (i: Item) => {
    const v = names.variant(i.size, i.color);
    return `${isolate(i.name)}${v ? ` (${v})` : ""}`;
  };

  const copyHere = async () => {
    if (!source || !code || busyRef.current) return;
    busyRef.current = true;
    setBusy("copy");
    // Quantity 1: the physical piece that was just scanned is here now.
    const res = await actions.addFromCatalog({
      toStoreId: storeId,
      entries: [{ sourceItemId: source.id, quantity: 1 }],
    });
    busyRef.current = false;
    setBusy(null);
    if (!res.ok) { toast.error(res.error); return; }
    if (!res.data?.added) { toast.warning(t("scan.copyAlreadyHere")); return; }
    mergeCatalogRows(res.data.items ?? []);
    toast.success(t("scan.copied", { name: label(source) }), { description: copyNote ?? t("scan.rescanToSell") });
    onClose();
    onCopied?.(source);
    router.refresh();
  };

  const link = async () => {
    if (!selected || !code || busyRef.current) return;
    busyRef.current = true;
    setBusy("link");
    const res = await actions.saveItemEdit({ itemId: selected.id, changes: { sku: code.trim() } });
    busyRef.current = false;
    setBusy(null);
    if (!res.ok) { toast.error(res.error); return; }
    if (res.data === "requested") {
      toast.success(t("scan.linkRequested", { name: label(selected) }));
      onClose();
      return;
    }
    toast.success(t("scan.linked", { code: code.trim(), name: label(selected) }));
    onClose();
    onLinked(selected);
    router.refresh();
  };

  return (
    <Dialog open={code !== null} onOpenChange={(o) => { if (!o) { setQ(""); setSelectedId(null); setSourceId(null); onClose(); } }}>
      <DialogContent data-testid="unknown-barcode-sheet">
        <DialogHeader>
          <DialogTitle>{t("scan.unknownTitle")}</DialogTitle>
          <DialogDescription>
            {t("scan.unknownBody", { code: code ?? "" })}
          </DialogDescription>
        </DialogHeader>

        {ambiguous && (
          <div className="grid gap-2 rounded-2xl bg-brand-pale p-3" data-testid="unknown-choose">
            <p className="text-sm font-medium">{t("scan.unknownChoose")}</p>
            <ul className="grid gap-1.5">
              {distinctElsewhere.map((i) => {
                const on = sourceId === i.id;
                const storeName = stores.find((x) => x.id === i.store_id)?.name ?? "";
                return (
                  <li key={i.id}>
                    <button type="button" aria-pressed={on}
                      onClick={() => setSourceId(on ? null : i.id)}
                      className={cn("press flex min-h-14 w-full items-center gap-3 rounded-xl bg-card px-3 py-2 text-start",
                        on && "ring-2 ring-primary")}>
                      <ItemThumb path={i.image_path} alt={i.name} className="size-10 shrink-0" />
                      <span className="min-w-0 flex-1">
                        <bdi className="block truncate font-semibold">{label(i)}</bdi>
                        <span className="block text-sm text-brand-meta">
                          {t("scan.unknownInStore", { store: isolate(storeName) })}
                          {" · "}{formatMoney(i.price_cents)}
                        </span>
                      </span>
                      <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-full border-2",
                        on ? "border-primary bg-primary text-primary-foreground" : "border-brand-sand")}>
                        {on && <span className="size-2 rounded-full bg-current" />}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <Button size="lg" className="w-full" disabled={!source || busy !== null} onClick={copyHere} aria-busy={busy === "copy"}>
              <CopyPlus className="size-5" strokeWidth={1.5} /> {t("scan.copyHere")}
            </Button>
          </div>
        )}

        {source && !ambiguous && (
          <div className="grid gap-2 rounded-2xl bg-brand-pale p-3">
            <div className="flex items-center gap-3">
              <ItemThumb path={source.image_path} alt={source.name} className="size-12 shrink-0" />
              <div className="min-w-0 flex-1">
                <bdi className="block truncate font-semibold">{label(source)}</bdi>
                <span className="block text-sm text-brand-meta">
                  {t("scan.unknownOtherStore", { name: isolate(source.name), store: isolate(sourceStore) })}
                  {" · "}{formatMoney(source.price_cents)}
                </span>
              </div>
            </div>
            <Button size="lg" className="w-full" disabled={busy !== null} onClick={copyHere} aria-busy={busy === "copy"}>
              <CopyPlus className="size-5" strokeWidth={1.5} /> {t("scan.copyHere")}
            </Button>
          </div>
        )}

        <div className="grid gap-1">
          <Button size="lg" variant={elsewhere.length ? "outline" : "default"} className="w-full"
            onClick={() => { onClose(); router.push(`/inventory/setup?code=${encodeURIComponent(code ?? "")}`); }}>
            <Plus className="size-5" strokeWidth={1.5} /> {t("scan.addNewItem")}
          </Button>
          <p className="text-center text-xs text-muted-foreground">{t("scan.addNewHint")}</p>
        </div>

        <div className="grid gap-2 border-t pt-3">
          <div>
            <h3 className="flex items-center gap-1.5 font-semibold">
              <Link2 className="size-5 text-primary" strokeWidth={1.5} aria-hidden /> {t("scan.linkExisting")}
            </h3>
            <p className="text-sm text-muted-foreground">{t("scan.linkHint")}</p>
          </div>
          <div className="flex min-h-12 items-center gap-2 rounded-xl bg-brand-sand/60 px-3">
            <Search className="size-5 shrink-0 text-brand-meta" strokeWidth={1.5} aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("scan.linkSearch")}
              aria-label={t("scan.linkSearch")} type="search" enterKeyHint="search"
              autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-base outline-none" />
          </div>
          <ul className="max-h-[38dvh] divide-y overflow-y-auto rounded-xl border">
            {candidates.map((i) => {
              const on = selectedId === i.id;
              return (
                <li key={i.id}>
                  <button type="button" aria-pressed={on} onClick={() => setSelectedId(on ? null : i.id)}
                    className={cn("press flex min-h-14 w-full items-center gap-3 px-3 py-2 text-start", on && "bg-brand-pale")}>
                    <ItemThumb path={i.image_path} alt={i.name} className="size-10 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <bdi className="block truncate font-medium">{label(i)}</bdi>
                      <span className="block truncate text-xs tabular-nums text-brand-meta">
                        {formatMoney(i.price_cents)}
                        {i.sku ? ` · ${t("scan.currentCode", { code: i.sku })}` : ""}
                      </span>
                    </span>
                    <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-full border-2",
                      on ? "border-primary bg-primary text-primary-foreground" : "border-brand-sand")}>
                      {on && <span className="size-2 rounded-full bg-current" />}
                    </span>
                  </button>
                </li>
              );
            })}
            {candidates.length === 0 && (
              <li className="py-6 text-center text-sm text-brand-meta">{t("bulk.noProductsFound")}</li>
            )}
          </ul>
          <Button size="lg" variant="success" className="w-full" disabled={!selected || busy !== null}
            onClick={link} aria-busy={busy === "link"}>
            {t("scan.linkExisting")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
