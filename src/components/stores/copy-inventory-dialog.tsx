"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Search } from "lucide-react";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import { mergeCatalogRows } from "@/lib/catalog-cache";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { ItemThumb } from "@/components/inventory/item-thumb";
import { formatMoney } from "@/lib/format";
import { useNames } from "@/lib/use-names";
import type { Item, Store } from "@/lib/types";
import { useT } from "@/i18n/client";
import { catalogKeysOf } from "@/lib/catalog";
import { matchesSearch } from "@/lib/normalize";
import { searchableName } from "@/lib/color-names";
import { searchableCategory } from "@/lib/tags";

const isHere = (here: Set<string>, r: Item) => catalogKeysOf(r).some((k) => here.has(k));

/**
 * Copy selected items from one store (the shop's main inventory) into
 * another. Prices, photos and details come along; quantities start at 0
 * unless the toggle is on. Items already in the target store are marked
 * and cannot be picked again.
 */
export function CopyInventoryDialog({
  open, onClose, target, stores, onDone,
}: {
  open: boolean;
  onClose: () => void;
  /** The store items are copied into. */
  target: { id: string; name: string } | null;
  /** Stores items can be copied from (the target itself is filtered out). */
  stores: Pick<Store, "id" | "name">[];
  onDone?: () => void;
}) {
  const actions = useActions();
  const t = useT();
  const names = useNames();
  const [pending, startTransition] = useTransition();
  const [fromId, setFromId] = useState("");
  const [items, setItems] = useState<Item[] | null>(null);
  const [alreadyHere, setAlreadyHere] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [includeQuantities, setIncludeQuantities] = useState(false);
  const [loadedStores, setLoadedStores] = useState<Pick<Store, "id" | "name">[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const copyBusy = useRef(false);

  // Callers may pass the store list; otherwise load it when opened.
  useEffect(() => {
    if (!open || stores.length) return;
    let live = true;
    void actions.listStores().then((res) => {
      if (!live) return;
      if (res.ok && res.data) setLoadedStores(res.data);
      else if (!res.ok) setLoadError(res.error);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const sources = useMemo(
    () => (stores.length ? stores : loadedStores).filter((s) => s.id !== target?.id),
    [stores, loadedStores, target?.id],
  );

  useEffect(() => {
    if (!open) return;
    setQ("");
    setIncludeQuantities(false);
  }, [open, target?.id]);

  // Default source: the first (main) store, once the list has loaded.
  useEffect(() => {
    if (!open) return;
    setFromId((cur) => (sources.some((s) => s.id === cur) ? cur : sources[0]?.id ?? ""));
  }, [open, sources]);

  useEffect(() => {
    if (!open || !fromId || !target) return;
    let live = true;
    setItems(null);
    setLoadError(null);
    setPicked(new Set());
    void (async () => {
      const [src, dst] = await Promise.all([
        actions.listStoreItems(fromId),
        actions.listStoreItems(target.id),
      ]);
      if (!live) return;
      // A failed load is an error with retry, never an empty list.
      if (!src.ok) { setLoadError(src.error); return; }
      if (!dst.ok) { setLoadError(dst.error); return; }
      const here = new Set((dst.data as unknown as Item[]).flatMap((i) => catalogKeysOf(i)));
      const list = (src.data as unknown as Item[])
        .sort((a, b) => a.name.localeCompare(b.name)
          || (a.size ?? "").localeCompare(b.size ?? "", undefined, { numeric: true })
          || (a.color ?? "").localeCompare(b.color ?? ""));
      setAlreadyHere(here);
      setItems(list);
      // Start with everything copyable picked: the usual case is "bring my
      // main inventory over", then untick what this store doesn't need.
      setPicked(new Set(list.filter((i) => !isHere(here, i)).map((i) => i.id)));
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, fromId, target?.id, reload]);

  const visible = useMemo(() => {
    if (!items) return [];
    return items.filter((i) => matchesSearch(q, [
      i.name, i.alt_name, searchableName(i.size), searchableName(i.color), searchableCategory(i.category), i.sku,
    ]));
  }, [items, q]);

  if (!target) return null;

  const toggle = (id: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  const copy = () => {
    if (!picked.size || copyBusy.current) return;
    copyBusy.current = true;
    startTransition(async () => {
     try {
      const res = await actions.copyInventory({
        fromStoreId: fromId, toStoreId: target.id,
        itemIds: [...picked], includeQuantities,
      });
      if (!res.ok) { toast.error(res.error); return; }
      mergeCatalogRows(res.data?.items ?? []);
      const { copied, skipped } = res.data ?? { copied: 0, skipped: 0 };
      toast.success(
        t("stores.copyDone", { count: copied, name: target.name })
        + (skipped ? ` · ${t("stores.copySkipped", { count: skipped })}` : "")
        + (res.data?.codeChanged?.length
          ? ` · ${t("stores.catalogNewCode")}: ${res.data.codeChanged.join(", ")}` : ""),
        { duration: 10000 },
      );
      onClose();
      onDone?.();
     } finally { copyBusy.current = false; }
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("stores.copyTitle", { name: target.name })}</DialogTitle>
          <DialogDescription>{t("stores.copyNote")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          {sources.length > 1 && (
            <div className="grid gap-1.5">
              <Label htmlFor="copy-from">{t("stores.copyFrom")}</Label>
              <NativeSelect id="copy-from" value={fromId} onChange={(e) => setFromId(e.target.value)}>
                {sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </NativeSelect>
            </div>
          )}
          <div className="relative">
            <Search className="absolute start-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
            <Input
              value={q} onChange={(e) => setQ(e.target.value)}
              placeholder={t("stores.copySearch")} className="ps-10"
              enterKeyHint="search"
              onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
            />
          </div>
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="tabular-nums text-muted-foreground">
              {t("stores.copySelected", { count: picked.size })}
            </span>
            <span className="flex gap-3">
              <button type="button" className="font-medium text-primary underline"
                onClick={() => setPicked(new Set((items ?? []).filter((i) => !isHere(alreadyHere, i)).map((i) => i.id)))}>
                {t("stores.copySelectAll")}
              </button>
              <button type="button" className="font-medium text-primary underline"
                onClick={() => setPicked(new Set())}>
                {t("stores.copySelectNone")}
              </button>
            </span>
          </div>
          {loadError ? (
            <div className="grid justify-items-center gap-2 py-8 text-center">
              <p role="alert" className="text-sm text-muted-foreground">{loadError}</p>
              <Button type="button" variant="outline" onClick={() => setReload((n) => n + 1)}>
                {t("common.retry")}
              </Button>
            </div>
          ) : items === null ? (
            <p className="py-8 text-center text-sm text-muted-foreground" role="status">{t("common.loading")}</p>
          ) : visible.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("stores.copyEmpty")}</p>
          ) : (
            <ul className="max-h-[42dvh] divide-y overflow-y-auto rounded-lg border bg-card">
              {visible.map((i) => {
                const here = isHere(alreadyHere, i);
                const variant = names.variant(i.size, i.color);
                return (
                  <li key={i.id}>
                    <label className={`flex min-h-12 items-center gap-3 px-3 py-2 ${here ? "text-muted-foreground" : "cursor-pointer hover:bg-muted"}`}>
                      <Checkbox
                        checked={picked.has(i.id)}
                        disabled={here}
                        onCheckedChange={() => toggle(i.id)}
                        aria-label={i.name}
                      />
                      <ItemThumb
                        path={i.variation_image_path ?? i.variant_image_path ?? i.image_path}
                        alt={i.name} className="size-10"
                      />
                      <span className="min-w-0 flex-1">
                        <bdi className="block truncate font-medium">{i.name}</bdi>
                        {i.alt_name && <bdi className="block truncate text-xs text-muted-foreground">{i.alt_name}</bdi>}
                        <span className="block text-xs tabular-nums text-muted-foreground">
                          {[variant, formatMoney(i.price_cents), t("sell.inStock", { count: i.quantity })]
                            .filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      {here && <span className="shrink-0 text-xs text-muted-foreground">{t("stores.copyAlreadyHere")}</span>}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md border px-3 text-sm has-checked:border-primary has-checked:bg-brand-mint/40">
            <Checkbox
              checked={includeQuantities}
              onCheckedChange={(v) => setIncludeQuantities(v === true)}
              aria-label={t("stores.copyQuantities")}
            />
            <span>
              {t("stores.copyQuantities")}
              <span className="block text-xs text-muted-foreground">{t("stores.copyQuantitiesNote")}</span>
            </span>
          </label>
          <div className="sticky -bottom-5 -mx-5 grid gap-2 border-t bg-background px-5 pt-3 pb-5">
            <Button type="button" size="lg" className="w-full" disabled={pending || !picked.size} onClick={copy}>
              {pending ? t("common.saving") : t("stores.copyButton", { count: picked.size })}
            </Button>
            <Button type="button" variant="ghost" className="w-full" disabled={pending} onClick={onClose}>
              {t("stores.copySkip")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
