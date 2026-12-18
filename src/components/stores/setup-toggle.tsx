"use client";

import { useState, useTransition } from "react";
import { Lock, Wrench } from "lucide-react";
import { toast } from "sonner";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { useActions } from "@/lib/actions-context";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";

/**
 * Owner switch for a store: In setup (staff edit and remove stock freely) or
 * Live (edits and stock removal need owner approval). Picking the other
 * segment asks first; the control stays on the current value until the
 * owner confirms and the change succeeds.
 */
export function SetupToggle({ storeId, live, className }: {
  storeId: string; live: boolean; size?: "sm" | "md"; className?: string;
}) {
  const t = useT();
  const actions = useActions();
  const [target, setTarget] = useState<"setup" | "live" | null>(null);
  const [pending, startTransition] = useTransition();
  const current = live ? "live" : "setup";

  const apply = () => startTransition(async () => {
    const res = target === "live" ? await actions.finishSetup(storeId) : await actions.reopenSetup(storeId);
    if (res.ok) { toast.success(res.message); setTarget(null); } else toast.error(res.error);
  });

  return (
    <>
      {/* stopPropagation: the toggle can sit inside a tappable store row. */}
      <span className={cn("inline-flex", className)} onClick={(e) => e.stopPropagation()}>
        <SegmentedControl
          value={current}
          onChange={(v) => { if (v !== current) setTarget(v as "setup" | "live"); }}
          label={t("storeSetup.label")}
          size="md"
          isDisabled={pending}
        >
          <SegmentedControlItem value="setup" label={t("storeSetup.inSetup")} icon={<Wrench className="size-5" strokeWidth={1.5} aria-hidden />} />
          <SegmentedControlItem value="live" label={t("storeSetup.live")} icon={<Lock className="size-5" strokeWidth={1.5} aria-hidden />} />
        </SegmentedControl>
      </span>
      <AlertDialog
        isOpen={!!target}
        onOpenChange={(o) => { if (!o) setTarget(null); }}
        title={target === "live" ? t("storeSetup.toLiveTitle") : t("storeSetup.toSetupTitle")}
        description={target === "live" ? t("storeSetup.toLiveBody") : t("storeSetup.toSetupBody")}
        actionLabel={target === "live" ? t("storeSetup.toLiveYes") : t("storeSetup.toSetupYes")}
        cancelLabel={t("common.cancel")}
        actionVariant="primary"
        isActionLoading={pending}
        onAction={apply}
      />
    </>
  );
}
