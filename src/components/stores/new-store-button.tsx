"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StoreFormDialog } from "./store-form-dialog";
import { CopyInventoryDialog } from "./copy-inventory-dialog";
import { UpgradeDialog } from "@/components/plan/plan-ui";
import { usePlan } from "@/lib/plan-context";
import { useT } from "@/i18n/client";

export function NewStoreButton() {
  const [open, setOpen] = useState(false);
  // After creating a store: offer to copy items in from the main inventory.
  // Kept here, not in the form dialog: hitting the plan limit right after
  // creating a store unmounts the form, which would take the picker with it.
  const [copyInto, setCopyInto] = useState<{ id: string; name: string } | null>(null);
  const router = useRouter();
  const t = useT();
  const { canAddStore } = usePlan();
  return (
    <>
      <Button size="lg" onClick={() => setOpen(true)}><Plus strokeWidth={1.5} /> {t("stores.newStore")}</Button>
      {/* Plan full: explain the limit and how to upgrade instead of an empty form. */}
      {canAddStore
        ? <StoreFormDialog open={open} onClose={() => setOpen(false)} onCreated={(id, name) => setCopyInto({ id, name })} />
        : <UpgradeDialog open={open} onClose={() => setOpen(false)} kind="stores" />}
      <CopyInventoryDialog
        open={!!copyInto}
        target={copyInto}
        stores={[]}
        onClose={() => {
          const id = copyInto?.id;
          setCopyInto(null);
          if (id) router.push(`/stores/${id}`);
        }}
      />
    </>
  );
}
