"use client";

import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { useActions } from "@/lib/actions-context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n/client";

export function SaleRowActions({ saleId, label, isOwner, pendingRequest }: {
  saleId: string; label: string; isOwner: boolean; pendingRequest: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();
  const actions = useActions();
  const t = useT();
  if (!isOwner && pendingRequest) return <span className="text-sm font-medium text-brand-olive">{t("sales.voidRequested")}</span>;

  const go = () => startTransition(async () => {
    const res = isOwner ? await actions.voidSale(saleId) : await actions.requestVoid(saleId, reason);
    if (res.ok) { toast.success(res.message); setOpen(false); } else toast.error(res.error);
  });

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => { setReason(""); setOpen(true); }}>
        {isOwner ? t("sales.void") : t("sales.requestVoid")}
      </Button>
      {isOwner ? (
        <AlertDialog
          isOpen={open}
          onOpenChange={setOpen}
          title={t("sales.voidTitleOwner")}
          description={t("sales.voidBody", { label })}
          actionLabel={t("sales.voidSale")}
          actionVariant="destructive"
          cancelLabel={t("common.cancel")}
          isActionLoading={pending}
          onAction={go}
        />
      ) : (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("sales.voidTitleEmployee")}</DialogTitle>
              <DialogDescription>{t("sales.voidBody", { label })}</DialogDescription>
            </DialogHeader>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder={t("sales.voidReasonPlaceholder")} />
            <div className="grid grid-cols-2 gap-2" aria-busy={pending || undefined}>
              <Button size="lg" variant="outline" disabled={pending} onClick={() => setOpen(false)}>
                {t("common.cancel")}
              </Button>
              <Button size="lg" disabled={pending} onClick={go}>
                {pending ? <Loader2 className="size-5 animate-spin" strokeWidth={1.5} aria-hidden /> : null}
                {t("sales.sendRequest")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
