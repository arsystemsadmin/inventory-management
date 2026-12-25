"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useActions } from "@/lib/actions-context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { isoToDateInput } from "@/lib/format";
import type { Store } from "@/lib/types";
import { useT } from "@/i18n/client";

export function StoreFormDialog({ open, onClose, store, onCreated }: {
  open: boolean; onClose: () => void; store?: Store;
  /** Called with the new store when another store exists to copy items from. */
  onCreated?: (id: string, name: string) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const actions = useActions();
  const t = useT();
  const [f, setF] = useState({ name: "", type: "popup", address: "", starts_on: "", ends_on: "", status: "" });
  const [nameError, setNameError] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!open) return;
    setNameError(undefined);
    setF(store
      ? { name: store.name, type: store.type, address: store.address ?? "", starts_on: isoToDateInput(store.starts_at),
          ends_on: isoToDateInput(store.ends_at), status: store.status }
      : { name: "", type: "popup", address: "", starts_on: "", ends_on: "", status: "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, store?.id]);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF((s) => ({ ...s, [k]: e.target.value }));
  const setText = (k: "name" | "address", max: number) => (v: string) => {
    setF((s) => ({ ...s, [k]: v.slice(0, max) }));
    if (k === "name") setNameError(undefined);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    // TextInput has no native `required`; keep the same block on empty names.
    if (!f.name.trim()) { setNameError(t("form.required")); return; }
    startTransition(async () => {
      const payload = { ...f, status: f.status || undefined };
      const res = store ? await actions.updateStore(store.id, payload) : await actions.createStore(payload);
      if (!res.ok) { toast.error(res.error); return; }
      toast.success(res.message);
      onClose();
      if (!store && res.data) {
        const newId = res.data as string;
        // Another store to copy from? Offer the item picker before landing
        // on the empty store page.
        const list = await actions.listStores();
        if (onCreated && list.ok && (list.data ?? []).some((s) => s.id !== newId)) {
          onCreated(newId, f.name.trim());
        } else {
          router.push(`/stores/${newId}`);
        }
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{store ? t("stores.editStore") : t("stores.newStore")}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <TextInput
            label={t("fields.name")}
            value={f.name}
            onChange={setText("name", 200)}
            enterKeyHint="next"
            size="lg"
            width="100%"
            status={nameError ? { type: "error", message: nameError } : undefined}
          />
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="s-type">{t("stores.type")}</Label>
              <NativeSelect id="s-type" value={f.type} onChange={set("type")}>
                <option value="popup">{t("stores.popup")}</option>
                <option value="permanent">{t("stores.permanent")}</option>
              </NativeSelect>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="s-status">{t("stores.statusLabel")}</Label>
              <NativeSelect id="s-status" value={f.status} onChange={set("status")}>
                {!store && <option value="">{t("stores.autoStatus")}</option>}
                <option value="upcoming">{t("stores.status.upcoming")}</option>
                <option value="active">{t("stores.status.active")}</option>
                <option value="closed">{t("stores.status.closed")}</option>
              </NativeSelect>
            </div>
          </div>
          {f.type === "popup" && (
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="s-start">{t("stores.starts")} <span className="font-normal text-muted-foreground">{t("common.optional")}</span></Label>
                <Input id="s-start" type="date" value={f.starts_on} onChange={set("starts_on")} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="s-end">{t("stores.ends")} <span className="font-normal text-muted-foreground">{t("common.optional")}</span></Label>
                <Input id="s-end" type="date" value={f.ends_on} onChange={set("ends_on")} />
              </div>
            </div>
          )}
          <TextInput
            label={t("stores.address")}
            value={f.address}
            onChange={setText("address", 300)}
            enterKeyHint="done"
            size="lg"
            width="100%"
          />
          <Button type="submit" size="lg" disabled={pending} className="w-full">{pending ? t("common.saving") : t("common.save")}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
