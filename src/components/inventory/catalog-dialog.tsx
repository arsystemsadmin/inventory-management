"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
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
import { matchesSearch } from "@/lib/normalize";
import { searchableName } from "@/lib/color-names";
import { ProductName } from "./product-name";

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
  const [newCodes, setNewCodes] = useState<Record<string, boolean>>({});
  const [q, setQ] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const submitBusy = useRef(false);

  useEffect(() => {
    if (!open || !store) return;
    setEntries(null);
    setLoadError(null);
    setPicked({});
    setNewCodes({});
    setQ("");
    let live = true;
    void actions.listCatalog(store.id).then((res) => {
      if (!live) return;
      // A failed load is an error with retry, never an empty catalog.
      if (res.ok) setEntries(res.data ?? []);
      else setLoadError(res.error);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, store?.id, reload]);

  const shown = useMemo(() => (entries ?? []).filter((e) =>
    matchesSearch(q, [e.name, e.alt_name, searchableName(e.size), searchableName(e.color)])), [entries, q]);
  const pickedIds = Object.keys(picked);

  const submit = () => {
    if (!store || !pickedIds.length || submitBusy.current) return;
    submitBusy.current = true;
    startTransition(async () => {
     try {
      const res = await actions.addFromCatalog({
        toStoreId: store.id,
        entries: pickedIds.map((id) => ({
          sourceItemId: id, quantity: Number(picked[id] || 0),
          newCode: !!newCodes[id],
        })),
      });
      if (!res.ok) { toast.error(res.error); return; }
      mergeCatalogRows(res.data?.items ?? []);
      const added = res.data?.added ?? pickedIds.length;
      const skipped = res.data?.skipped ?? 0;
      const clashes = res.data?.clashes ?? [];
      toast.success(t("stores.catalogDone", { count: added })
        + (skipped ? ` · ${t("stores.copySkipped", { count: skipped })}` : ""));
      if (clashes.length) {
        toast.warning(t("stores.catalogClashSkipped", { list: clashes.join(", ") }),
          { duration: 12000 });
        setReload((n) => n + 1);
        return;
      }
      onClose();
     } finally { submitBusy.current = false; }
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
          {loadError ? (
            <div className="grid justify-items-center gap-2 py-6 text-center">
              <p role="alert" className="text-sm text-muted-foreground">{loadError}</p>
              <Button type="button" variant="outline" onClick={() => setReload((n) => n + 1)}>
                {t("common.retry")}
              </Button>
            </div>
          ) : entries === null ? (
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
                      className="size-6 shrink-0 accent-brand-green-deep"
                      onChange={(ev) => setPicked((p) => {
                        const next = { ...p };
                        if (ev.target.checked) {
                          next[e.sourceItemId] = next[e.sourceItemId]
                            ?? String(e.frozenQuantity ?? 1);
                        } else delete next[e.sourceItemId];
                        return next;
                      })}
                    />
                    <ItemThumb path={e.image_path} alt="" className="size-10 shrink-0 rounded-lg border-0 bg-brand-mint" />
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <ProductName name={e.name} altName={e.alt_name} className="min-w-0 flex-1"
                          nameClassName="text-[0.9375rem] font-medium" />
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {e.removed && (
                          <span className="me-1 rounded-full bg-brand-pale px-2 py-0.5 text-[0.6875rem] font-bold text-brand-ink">
                            {t("stores.catalogRemoved")}
                          </span>
                        )}
                        {label ? `${label} · ` : ""}{formatMoney(e.price_cents)}
                        {e.carriedBy.length ? ` · ${t("stores.catalogCarriedBy", { stores: e.carriedBy.join(", ") })}` : ""}
                        {e.removed ? ` · ${t("stores.catalogRemovedNote")}` : ""}
                        {e.archivedItemId && !e.removed ? ` · ${t("stores.catalogWasHere")}` : ""}
                        {e.frozenQuantity !== undefined
                          ? ` · ${t("stores.catalogFrozenQty", { count: e.frozenQuantity })}` : ""}
                      </span>
                      {e.barcodeClash && on && (
                        <span className="mt-1 grid gap-1 text-xs">
                          <span className="font-medium text-brand-ink">{t("stores.catalogBarcodeClash")}</span>
                          <label className="flex min-h-11 items-center gap-2 font-semibold">
                            <input type="checkbox" checked={!!newCodes[e.sourceItemId]}
                              className="size-6 shrink-0 accent-brand-green-deep"
                              onChange={(ev) => setNewCodes((n) => ({
                                ...n, [e.sourceItemId]: ev.target.checked,
                              }))} />
                            {t("stores.catalogNewCode")}
                          </label>
                          {!newCodes[e.sourceItemId] && (
                            <span className="text-muted-foreground">{t("stores.catalogSkipClash")}</span>
                          )}
                        </span>
                      )}
                    </span>
                    <Input
                      inputMode="numeric" pattern="[0-9]*" disabled={!on}
                      value={picked[e.sourceItemId] ?? ""}
                      placeholder={t("stores.catalogQty")}
                      aria-label={`${e.name} ${t("stores.catalogQty")}`}
                      className="h-10 w-20 shrink-0 text-center"
                      onChange={(ev) => setPicked((p) => ({ ...p, [e.sourceItemId]: ev.target.value.replace(/[^0-9]/g, "").slice(0, 6) }))}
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
