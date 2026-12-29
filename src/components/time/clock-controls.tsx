"use client";

import { useActiveStore, useWorkingStoreId } from "@/lib/active-store";
import { useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";

export function ClockControls({ isOpen, stores }: { isOpen: boolean; stores: { id: string; name: string }[] }) {
  const { setActiveStore } = useActiveStore();
  // Follows the top-nav store selector; no second picker here. Clocking
  // in also makes that store the active one (relevant when "All stores"
  // was picked and the first open store is the fallback).
  const storeId = useWorkingStoreId(stores);
  const storeName = stores.find((s) => s.id === storeId)?.name ?? "";
  const [pending, startTransition] = useTransition();
  const actions = useActions();
  const t = useT();
  const run = (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) =>
    startTransition(async () => {
      const res = await fn();
      if (res.ok) toast.success(res.message); else toast.error(res.error);
    });

  // The label stays put while pending: a spinner joins it instead of
  // replacing it, so the button keeps its accessible name.
  const spinner = <Loader2 className="size-5 animate-spin" strokeWidth={1.5} aria-hidden />;

  if (isOpen) {
    return (
      <div aria-busy={pending || undefined}>
        <Button size="xl" className="w-full rounded-[15px] bg-white font-bold text-brand-green-deep hover:bg-brand-mint" disabled={pending} onClick={() => run(actions.clockOut)}>
          {pending ? spinner : null}
          {t("time.clockOut")}
        </Button>
      </div>
    );
  }
  if (stores.length === 0) return <p className="text-sm text-brand-mint">{t("clock.noStores")}</p>;
  return (
    <div className="grid gap-3">
      <div aria-busy={pending || undefined}>
        <Button size="xl" className="w-full rounded-[15px] bg-brand-yellow font-bold text-brand-deep hover:bg-brand-yellow/90" disabled={pending || !storeId} onClick={() => { setActiveStore(storeId); run(() => actions.clockIn(storeId)); }}>
          {pending ? spinner : null}
          {t("clock.clockInAt", { store: storeName })}
        </Button>
      </div>
    </div>
  );
}
