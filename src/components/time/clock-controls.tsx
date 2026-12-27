"use client";

import { useActiveStore } from "@/lib/active-store";
import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { useT } from "@/i18n/client";

export function ClockControls({ isOpen, stores }: { isOpen: boolean; stores: { id: string; name: string }[] }) {
  const { activeStoreId, setActiveStore } = useActiveStore();
  const [storeId, setStoreId] = useState(stores.some((s) => s.id === activeStoreId) ? activeStoreId : stores[0]?.id ?? "");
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
        <Button size="xl" variant="destructive" className="w-full" disabled={pending} onClick={() => run(actions.clockOut)}>
          {pending ? spinner : null}
          {t("time.clockOut")}
        </Button>
      </div>
    );
  }
  if (stores.length === 0) return <p className="text-sm text-muted-foreground">{t("clock.noStores")}</p>;
  return (
    <div className="grid gap-3">
      {stores.length > 1 && (
        <NativeSelect value={storeId} onChange={(e) => { setStoreId(e.target.value); setActiveStore(e.target.value); }} aria-label={t("dashboard.store")} className="h-12">
          {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </NativeSelect>
      )}
      <div aria-busy={pending || undefined}>
        <Button size="xl" variant="success" className="w-full" disabled={pending || !storeId} onClick={() => { setActiveStore(storeId); run(() => actions.clockIn(storeId)); }}>
          {pending ? spinner : null}
          {stores.length === 1 ? t("clock.clockInAt", { store: stores[0].name }) : t("time.clockIn")}
        </Button>
      </div>
    </div>
  );
}
