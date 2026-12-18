"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StoreFormDialog } from "./store-form-dialog";
import { UpgradeDialog } from "@/components/plan/plan-ui";
import { usePlan } from "@/lib/plan-context";
import { useT } from "@/i18n/client";

export function NewStoreButton() {
  const [open, setOpen] = useState(false);
  const t = useT();
  const { canAddStore } = usePlan();
  return (
    <>
      <Button size="lg" onClick={() => setOpen(true)}><Plus strokeWidth={1.5} /> {t("stores.newStore")}</Button>
      {/* Plan full: explain the limit and how to upgrade instead of an empty form. */}
      {canAddStore
        ? <StoreFormDialog open={open} onClose={() => setOpen(false)} />
        : <UpgradeDialog open={open} onClose={() => setOpen(false)} kind="stores" />}
    </>
  );
}
