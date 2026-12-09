"use client";

import { useState, useTransition } from "react";
import { Lock, Wrench } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useActions } from "@/lib/actions-context";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";

/**
 * Owner switch for a store: In setup (staff edit and remove stock freely) or
 * Live (edits and stock removal need owner approval). Asks before switching.
 */
export function SetupToggle({ storeId, live, size = "md", className }: {
  storeId: string; live: boolean; size?: "sm" | "md"; className?: string;
}) {
  const t = useT();
  const actions = useActions();
  const [target, setTarget] = useState<"setup" | "live" | null>(null);
  const [pending, startTransition] = useTransition();

  const apply = () => startTransition(async () => {
    const res = target === "live" ? await actions.finishSetup(storeId) : await actions.reopenSetup(storeId);
    if (res.ok) { toast.success(res.message); setTarget(null); } else toast.error(res.error);
  });

  const seg = (value: "setup" | "live", on: boolean, label: string, Icon: typeof Lock) => (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      disabled={pending}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); if (!on) setTarget(value); }}
      className={cn(
        "flex items-center justify-center gap-1.5 rounded-md font-semibold transition-colors",
        size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm",
        on ? (value === "live" ? "bg-emerald-600 text-white shadow-sm" : "bg-violet-600 text-white shadow-sm")
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      <Icon className={size === "sm" ? "size-3.5" : "size-4"} /> {label}
    </button>
  );

  return (
    <>
      <div role="radiogroup" aria-label={t("storeSetup.label")} className={cn("inline-grid grid-cols-2 gap-0.5 rounded-lg border bg-muted/60 p-0.5", className)}>
        {seg("setup", !live, t("storeSetup.inSetup"), Wrench)}
        {seg("live", live, t("storeSetup.live"), Lock)}
      </div>
      <Dialog open={!!target} onOpenChange={(o) => !o && setTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{target === "live" ? t("storeSetup.toLiveTitle") : t("storeSetup.toSetupTitle")}</DialogTitle>
            <DialogDescription>{target === "live" ? t("storeSetup.toLiveBody") : t("storeSetup.toSetupBody")}</DialogDescription>
          </DialogHeader>
          <Button size="lg" disabled={pending} onClick={apply}
            className={target === "live" ? "bg-emerald-600 hover:bg-emerald-700" : "bg-violet-600 hover:bg-violet-700"}>
            {target === "live" ? t("storeSetup.toLiveYes") : t("storeSetup.toSetupYes")}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}
