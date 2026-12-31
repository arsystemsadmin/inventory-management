"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Search } from "lucide-react";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import { mergeCatalogRows } from "@/lib/catalog-cache";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ItemThumb } from "@/components/inventory/item-thumb";
import { formatMoney } from "@/lib/format";
import { useNames } from "@/lib/use-names";
import type { CatalogEntry } from "@/lib/types";
import { useT } from "@/i18n/client";

/**
 * Add from catalog: variations the shop's other stores carry that this store
 * doesn't yet. Multi-select with a starting quantity per item; the new rows
 * link to the catalog, so product edits propagate and stock stays per store.
 */
export function CatalogDialog({
  open, onClose, store,
}: {
  open: boolean;
  onClose: () => void;
  store: { id: string; name: string } | null;
}) {
  const actions = useActions();
  const t = useT();
  const names = useNames();
  const [pending, startTransition] = useTransition();
  const [entries, setEntries] = useState<CatalogEntry[] | null>(null);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [q, setQ] = useState("");

  useEffect(() => {
    if (!open || !store) return;
    setEntries(null);
    setPicked({});
    setQ("");
    let live = true;
    void actions.listCatalog(store.id).then((res) => {
      if (!live) return;
      if (res.ok) setEntries(res.data ?? []);
      else { toast.error(res.error); setEntries([]); }
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, store?.id]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (entries ?? []).filter((e) => !needle
      || `${e.name} ${e.size ?? ""} ${e.color ?? ""}`.toLowerCase().includes(needle));
  }, [entries, q]);
  const pickedIds = Object.keys(picked);

  const submit = () => {
    if (!store || !pickedIds.length) return;
    startTransition(async () => {
      const res = await actions.addFromCatalog({
        toStoreId: store.id,
        entries: pickedIds.map((id) => ({ sourceItemId: id, quantity: Number(picked[id] || 0) })),
      });
      if (!res.ok) { toast.error(res.error); return; }
      mergeCatalogRows(res.data?.items ?? []);
      toast.success(t("stores.catalogDone", { count: res.data?.added ?? pickedIds.length }));
      onClose();
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("stores.catalogTitle")}</DialogTitle>
          <DialogDescription>{t("stores.catalogNote", { name: store?.name ?? "" })}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="flex min-h-11 items-center gap-2 rounded-xl bg-brand-sand px-3">
            <Search className="size-5 shrink-0 text-brand-meta" strokeWidth={1.75} aria-hidden />
            <input
              value={q} onChange={(e) => setQ(e.target.value)}
              placeholder={t("stores.catalogSearch")} aria-label={t("stores.catalogSearch")}
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-brand-meta"
            />
          </div>
          {entries === null ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t("common.loading")}</p>
          ) : shown.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t("stores.catalogEmpty")}</p>
          ) : (
            <ul className="max-h-[50dvh] overflow-y-auto rounded-xl border">
              {shown.map((e) => {
                const on = e.sourceItemId in picked;
                const label = names.variant(e.size, e.color);
                return (
                  <li key={e.sourceItemId} className="flex min-h-14 items-center gap-3 border-b px-3 py-1.5 last:border-b-0">
                    <input
                      type="checkbox" checked={on} aria-label={e.name}
                      className="size-5 shrink-0 accent-primary"
                      onChange={(ev) => setPicked((p) => {
                        const next = { ...p };
                        if (ev.target.checked) next[e.sourceItemId] = next[e.sourceItemId] ?? "1";
                        else delete next[e.sourceItemId];
                        return next;
                      })}
                    />
                    <ItemThumb path={e.image_path} alt="" className="size-10 shrink-0 rounded-lg border-0 bg-brand-mint" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.9375rem] font-medium">
                        {e.name}{label ? ` · ${label}` : ""}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {formatMoney(e.price_cents)}
                        {e.carriedBy.length ? ` · ${t("stores.catalogCarriedBy", { stores: e.carriedBy.join(", ") })}` : ""}
                      </span>
                    </span>
                    <Input
                      inputMode="numeric" pattern="[0-9]*" disabled={!on}
                      value={picked[e.sourceItemId] ?? ""}
                      placeholder={t("stores.catalogQty")}
                      aria-label={`${e.name} ${t("stores.catalogQty")}`}
                      className="h-10 w-20 shrink-0 text-center"
                      onChange={(ev) => setPicked((p) => ({ ...p, [e.sourceItemId]: ev.target.value.replace(/[^0-9]/g, "") }))}
                    />
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" size="lg" onClick={onClose}>{t("common.cancel")}</Button>
            <Button type="button" size="lg" disabled={pending || !pickedIds.length} onClick={submit}>
              {pending ? t("common.saving") : t("stores.catalogAdd", { count: pickedIds.length })}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
