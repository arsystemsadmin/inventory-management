"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Minus, Pencil, Plus, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import { useRequestId } from "@/lib/request-id";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { StockBadge } from "@/components/stock-badge";

import type { Item, RemovePreview, RemoveScope } from "@/lib/types";
import { useT } from "@/i18n/client";
import { useNames } from "@/lib/use-names";

type Mode = "menu" | "add" | "remove" | "delete";

export function ItemActionsDialog({
  item, onClose, onEdit, needsApproval, isOwner,
}: {
  item: Item | null;
  onClose: () => void;
  onEdit: (item: Item) => void;
  needsApproval: boolean;
  isOwner: boolean;
}) {
  const names = useNames();
  const [mode, setMode] = useState<Mode>("menu");
  const [scope, setScope] = useState<RemoveScope>("variation-store");
  const [preview, setPreview] = useState<RemovePreview | null>(null);
  const [clashRestore, setClashRestore] = useState(false);
  const [qty, setQty] = useState("1");
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();
  const actions = useActions();
  const addRequest = useRequestId();
  const runBusy = useRef(false);
  const t = useT();

  const itemId = item?.id;
  useEffect(() => {
    if (itemId) {
      setMode("menu"); setQty("1"); setReason("");
      setScope("variation-store"); setPreview(null); setClashRestore(false);
    }
  }, [itemId]);
  useEffect(() => {
    if (mode !== "delete" || !item || preview) return;
    let live = true;
    void actions.removeScopePreview(item.id).then((res) => {
      if (live && res.ok && res.data) setPreview(res.data);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, item?.id]);
  if (!item) return null;

  const run = (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) => {
    if (runBusy.current) return;
    runBusy.current = true;
    startTransition(async () => {
      try {
        const res = await fn();
        if (!res.ok) { toast.error(res.error); return; }
        addRequest.reset();
        toast.success(res.message);
        onClose();
      } finally { runBusy.current = false; }
    });
  };
  const undoRemove = async (ids: string[]) => {
    let failed = 0;
    for (const id of ids) {
      const res = await actions.restoreItem(id);
      if (!res.ok) failed++;
    }
    if (failed) toast.error(t("errors.UPDATE_NO_ROW"));
    else toast.success(t("toasts.itemRestored"));
  };
  const doRemove = async () => {
    const res = await actions.removeItem({ itemId: item.id, reason, scope });
    if (!res.ok) { toast.error(res.error); return; }
    onClose();
    const removedIds = res.data?.removedIds ?? [];
    if (removedIds.length) {
      toast.success(res.message, {
        duration: 12000,
        action: { label: t("actions.undo"), onClick: () => void undoRemove(removedIds) },
      });
    } else {
      toast.success(res.message);
    }
  };
  const doRestore = async (newCode = false) => {
    const res = await actions.restoreItem(item.id, newCode ? { newCode: true } : undefined);
    if (!res.ok) {
      if (res.code === "BARCODE_CLASH") { setClashRestore(true); return; }
      toast.error(res.error);
      return;
    }
    toast.success(res.message);
    onClose();
  };
  const n = Math.max(1, parseInt(qty, 10) || 1);
  const tooMany = mode === "remove" && n > item.quantity;
  // Removing an item always needs approval for employees; stock removal only after setup.
  const deleteNeedsApproval = !isOwner;

  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{item.name}</DialogTitle>
          <DialogDescription className="flex items-center gap-2">
            {names.variant(item.size, item.color) || t("common.standard")} · {t("sell.inStock", { count: item.quantity })} <StockBadge status={item.stock_status} />
          </DialogDescription>
        </DialogHeader>

        {mode === "menu" && (
          <div className="grid gap-2">
            {item.archived ? (
              isOwner && (
                <>
                  <Button size="lg" variant="outline" onClick={() => void doRestore()} disabled={pending}>
                    <Undo2 /> {t("actions.restoreVariation")}
                  </Button>
                  {clashRestore && (
                    <>
                      <p role="alert" className="text-sm text-muted-foreground">
                        {t("actions.barcodeClashRestore")}
                      </p>
                      <Button size="lg" onClick={() => void doRestore(true)} disabled={pending}>
                        {t("actions.restoreWithNewCode")}
                      </Button>
                      <Button size="lg" variant="outline" onClick={() => setClashRestore(false)}>
                        {t("common.cancel")}
                      </Button>
                    </>
                  )}
                </>
              )
            ) : (
              <>
                <Button size="lg" onClick={() => setMode("add")}><Plus /> {t("actions.addStock")}</Button>
                <Button size="lg" variant="outline" disabled={item.quantity === 0} onClick={() => setMode("remove")}>
                  <Minus /> {t("actions.removeStock")}{needsApproval && ` ${t("actions.needsApproval")}`}
                </Button>
                <Button size="lg" variant="outline" onClick={() => { onClose(); onEdit(item); }}>
                  <Pencil /> {t("actions.editVariation")}{needsApproval && ` ${t("actions.needsApproval")}`}
                </Button>
                <Button size="lg" variant="ghost" className="text-destructive"
                  onClick={() => { setScope("variation-store"); setMode("delete"); }}>
                  <Trash2 /> {t("actions.removeVariation")}{deleteNeedsApproval && ` ${t("actions.needsApproval")}`}
                </Button>
                <Button size="lg" variant="ghost" className="text-destructive"
                  onClick={() => { setScope("product-store"); setMode("delete"); }}>
                  <Trash2 /> {t("actions.removeProductFromStore")}{deleteNeedsApproval && ` ${t("actions.needsApproval")}`}
                </Button>
              </>
            )}
          </div>
        )}

        {(mode === "add" || mode === "remove") && (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => mode === "add"
                ? actions.addStock({ itemId: item.id, quantity: n, requestId: addRequest.idFor(`${item.id}|${n}`) })
                : actions.removeStock({ itemId: item.id, quantity: n, reason }));
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="qty">{mode === "add" ? t("actions.howManyArrived") : t("actions.howManyRemove")}</Label>
              <Input id="qty" inputMode="numeric" pattern="[0-9]*" autoFocus value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ""))}
                aria-invalid={tooMany} />
              {mode === "remove" && (
                <p className={tooMany ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"}>
                  {tooMany ? t("errors.removeTooMany", { count: item.quantity }) : t("actions.upTo", { count: item.quantity })}
                </p>
              )}
            </div>
            {mode === "remove" && needsApproval && (
              <div className="grid gap-1.5">
                <Label htmlFor="reason">{t("common.reason")}</Label>
                <Textarea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder={t("actions.reasonPlaceholder")} />
              </div>
            )}
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="lg" className="flex-1" onClick={() => setMode("menu")}>{t("common.back")}</Button>
              <Button type="submit" size="lg" className="flex-1" disabled={pending || tooMany}>
                {mode === "add" ? t("actions.addN", { count: n }) : needsApproval ? t("common.requestApproval") : t("actions.removeN", { count: n })}
              </Button>
            </div>
          </form>
        )}

        {mode === "delete" && (
          <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void doRemove(); }}>
            <p className="text-sm font-semibold">{t("actions.removeScopeTitle")}</p>
            <div className="grid gap-1" role="radiogroup" aria-label={t("actions.removeScopeTitle")}>
              {([
                ["variation-store", t("actions.scopeVariationStore", { store: preview?.storeName ?? "" })],
                ["product-store", t("actions.scopeProductStore", {
                  store: preview?.storeName ?? "", count: preview?.scopes["product-store"].count ?? 1,
                })],
                ["variation-everywhere", t("actions.scopeVariationEverywhere")],
                ["product-everywhere", t("actions.scopeProductEverywhere")],
              ] as [RemoveScope, string][]).map(([value, label]) => (
                <label key={value} className="flex min-h-11 items-center gap-2.5 rounded-xl border px-3 text-sm font-medium">
                  <input type="radio" name="remove-scope" checked={scope === value}
                    onChange={() => setScope(value)}
                    className="size-6 shrink-0 accent-brand-green-deep" />
                  <span className="min-w-0 flex-1">{label}</span>
                  {preview && (
                    <span className="shrink-0 text-xs tabular-nums text-brand-meta">
                      {preview.scopes[value].count} · {t("sell.inStock", { count: preview.scopes[value].units })}
                    </span>
                  )}
                </label>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              {preview
                ? scope.endsWith("everywhere")
                  ? t("actions.removeConfirmEverywhere", {
                      count: preview.scopes[scope].count, units: preview.scopes[scope].units,
                    })
                  : t("actions.removeConfirmStore", {
                      store: preview.storeName,
                      count: preview.scopes[scope].count, units: preview.scopes[scope].units,
                    })
                : t("common.loading")}
              {deleteNeedsApproval ? ` ${t("actions.removeConfirmEmployee")}` : ""}
            </p>
            {deleteNeedsApproval && (
              <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder={t("common.reasonOptional")} />
            )}
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="lg" className="flex-1" onClick={() => setMode("menu")}>{t("common.back")}</Button>
              <Button type="submit" variant="destructive" size="lg" className="flex-1" disabled={pending || !preview}>
                {deleteNeedsApproval ? t("actions.requestRemoval") : t("actions.removeVariation")}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
