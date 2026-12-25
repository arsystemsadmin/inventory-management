"use client";

import { useState, useTransition } from "react";
import { CopyPlus, Lock, LockOpen, Pencil, Users } from "lucide-react";
import { toast } from "sonner";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Banner } from "@astryxdesign/core/Banner";
import { useActions } from "@/lib/actions-context";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StoreFormDialog } from "./store-form-dialog";
import { CopyInventoryDialog } from "./copy-inventory-dialog";
import { SetupToggle } from "./setup-toggle";
import type { Store } from "@/lib/types";
import { useT } from "@/i18n/client";

export function SetupBanner({ store, isOwner, itemCount }: { store: Store; isOwner: boolean; itemCount: number }) {
  const [pending, startTransition] = useTransition();
  const actions = useActions();
  const t = useT();
  const [confirming, setConfirming] = useState(false);
  const locked = !!store.inventory_locked_at;
  const run = (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) =>
    startTransition(async () => {
      const res = await fn();
      if (res.ok) { toast.success(res.message); setConfirming(false); } else toast.error(res.error);
    });

  // Owners: one switch for both states (In setup / Live).
  if (isOwner && store.status !== "closed") {
    return locked ? (
      <Banner
        status="info"
        title={t("setup.lockedNote")}
        icon={<Lock className="size-5" strokeWidth={1.5} aria-hidden />}
        endContent={<SetupToggle storeId={store.id} live={locked} />}
      />
    ) : (
      <Banner
        status="warning"
        title={t("setup.modeTitle")}
        description={t("setup.modeBody")}
        icon={<LockOpen className="size-5" strokeWidth={1.5} aria-hidden />}
        endContent={<SetupToggle storeId={store.id} live={locked} />}
      />
    );
  }
  if (locked) return null;
  return (
    <>
      <Banner
        status="warning"
        title={t("setup.modeTitle")}
        description={t("setup.modeBody")}
        icon={<LockOpen className="size-5" strokeWidth={1.5} aria-hidden />}
        collapsible={false}
      >
        <Button size="lg" className="w-full sm:w-auto" disabled={itemCount === 0} onClick={() => setConfirming(true)}>
          <Lock strokeWidth={1.5} /> {t("setup.finish")}
        </Button>
      </Banner>
      <AlertDialog
        isOpen={confirming}
        onOpenChange={setConfirming}
        title={t("setup.confirmTitle")}
        description={t("setup.confirmBody", { count: itemCount })}
        actionLabel={t("setup.confirmYes")}
        cancelLabel={t("common.cancel")}
        actionVariant="primary"
        isActionLoading={pending}
        onAction={() => run(() => actions.finishSetup(store.id))}
      />
    </>
  );
}

export function StoreOwnerActions({
  store, employees, memberIds,
}: {
  store: Store;
  employees: { id: string; full_name: string; active: boolean }[];
  memberIds: string[];
}) {
  const [editOpen, setEditOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [staffOpen, setStaffOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set(memberIds));
  const [pending, startTransition] = useTransition();
  const actions = useActions();
  const t = useT();

  const save = () =>
    startTransition(async () => {
      const res = await actions.setStoreMembers(store.id, [...selected]);
      if (res.ok) { toast.success(res.message); setStaffOpen(false); } else toast.error(res.error);
    });

  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => setEditOpen(true)}><Pencil strokeWidth={1.5} /> {t("common.edit")}</Button>
      <Button variant="outline" onClick={() => setCopyOpen(true)}>
        <CopyPlus strokeWidth={1.5} /> {t("stores.copyInventory")}
      </Button>
      <CopyInventoryDialog
        open={copyOpen}
        onClose={() => setCopyOpen(false)}
        target={{ id: store.id, name: store.name }}
        stores={[]}
      />
      <Button variant="outline" onClick={() => { setSelected(new Set(memberIds)); setStaffOpen(true); }}>
        <Users strokeWidth={1.5} /> {t("stores.staff", { count: memberIds.length })}
      </Button>
      <StoreFormDialog open={editOpen} onClose={() => setEditOpen(false)} store={store} />
      <Dialog open={staffOpen} onOpenChange={setStaffOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("stores.staffFor", { name: store.name })}</DialogTitle>
            <DialogDescription>{t("stores.staffNote")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1">
            {employees.length === 0 && <p className="text-sm text-muted-foreground">{t("employees.empty")}</p>}
            {employees.map((e) => (
              <label key={e.id} className="flex min-h-11 items-center gap-3 rounded-md px-2 transition-colors hover:bg-muted">
                <Checkbox
                  checked={selected.has(e.id)}
                  onCheckedChange={(c) => setSelected((s) => {
                    const n = new Set(s);
                    if (c) n.add(e.id); else n.delete(e.id);
                    return n;
                  })}
                />
                <span className={e.active ? "" : "text-muted-foreground line-through"}><bdi>{e.full_name}</bdi></span>
              </label>
            ))}
          </div>
          <Button size="lg" disabled={pending} onClick={save} className="w-full">{t("common.save")}</Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
