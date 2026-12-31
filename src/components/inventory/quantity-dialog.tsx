"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import { useRequestId } from "@/lib/request-id";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

import type { Item } from "@/lib/types";
import { useT } from "@/i18n/client";
import { useNames } from "@/lib/use-names";

/**
 * Set the stock for one variation (one color of one size). Increases are
 * added right away; decreases follow the usual rule (direct for the owner or
 * during setup, otherwise sent to the owner for approval).
 */
export function QuantityDialog({ item, onClose, needsApproval }: { item: Item | null; onClose: () => void; needsApproval: boolean }) {
  const names = useNames();
  const actions = useActions();
  const [qty, setQty] = useState(0);
  const [reason, setReason] = useState("");
  const t = useT();
  const [pending, startTransition] = useTransition();
  const addRequest = useRequestId();
  const saveBusy = useRef(false);

  useEffect(() => {
    if (item) { setQty(item.quantity); setReason(""); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id]);
  if (!item) return null;

  const delta = qty - item.quantity;
  const label = names.variant(item.size, item.color) || t("common.standard");

  const save = () => {
    if (saveBusy.current) return;
    saveBusy.current = true;
    startTransition(async () => {
      try {
        if (delta === 0) { onClose(); return; }
        const res = delta > 0
          ? await actions.addStock({
              itemId: item.id, quantity: delta,
              requestId: addRequest.idFor(`${item.id}|${item.quantity}|${delta}`),
            })
          : await actions.removeStock({ itemId: item.id, quantity: -delta, reason });
        if (!res.ok) { toast.error(res.error); return; }
        addRequest.reset();
        toast.success(res.message);
        onClose();
      } finally { saveBusy.current = false; }
    });
  };

  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{item.name} · {label}</DialogTitle>
          <DialogDescription>{t("qty.currently", { count: item.quantity })}</DialogDescription>
        </DialogHeader>
        <div className="flex items-center justify-center gap-3">
          <Button type="button" variant="outline" size="icon-lg" aria-label={t("common.decrease")} disabled={qty <= 0}
            onClick={() => setQty((q) => Math.max(0, q - 1))}><Minus className="size-5" strokeWidth={1.5} /></Button>
          <input
            inputMode="numeric" pattern="[0-9]*"
            aria-label={t("qty.newQuantity")}
            className="h-12 w-24 rounded-md border bg-card text-center text-2xl font-semibold tabular-nums"
            value={qty}
            onChange={(e) => {
              const n = parseInt(e.target.value.replace(/\D/g, ""), 10);
              setQty(Number.isFinite(n) ? Math.min(100000, n) : 0);
            }}
          />
          <Button type="button" variant="outline" size="icon-lg" aria-label={t("common.increase")} onClick={() => setQty((q) => q + 1)}><Plus className="size-5" strokeWidth={1.5} /></Button>
        </div>
        <p className="border-y py-2 text-center text-sm tabular-nums text-muted-foreground">
          {delta === 0 ? t("qty.noChange") : delta > 0 ? t("qty.adds", { count: delta }) : `${t("qty.removes", { count: -delta })}${needsApproval ? ` ${t("qty.needsOwnerApproval")}` : ""}`}
        </p>
        {delta < 0 && needsApproval && (
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder={t("qty.reasonPlaceholder")} />
        )}
        <Button size="lg" className="w-full" disabled={pending || delta === 0} onClick={save}>
          {pending ? t("common.saving") : delta < 0 && needsApproval ? t("common.requestApproval") : t("qty.save")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
