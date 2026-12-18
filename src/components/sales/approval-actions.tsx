"use client";

import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";

export function ApprovalActions({ id }: { id: string }) {
  const [pending, startTransition] = useTransition();
  const [choice, setChoice] = useState<boolean | null>(null);
  const actions = useActions();
  const t = useT();
  const decide = (approve: boolean) => {
    setChoice(approve);
    startTransition(async () => {
      const res = await actions.decideApproval(id, approve);
      if (res.ok) toast.success(res.message); else toast.error(res.error);
    });
  };
  const spinner = <Loader2 className="size-5 animate-spin" strokeWidth={1.5} aria-hidden />;
  return (
    <div className="flex shrink-0 gap-2" aria-busy={pending || undefined}>
      <Button variant="ghost" size="lg" disabled={pending} onClick={() => decide(false)}>
        {pending && choice === false ? spinner : null}
        {t("approvals.reject")}
      </Button>
      <Button variant="default" size="lg" disabled={pending} onClick={() => decide(true)}>
        {pending && choice === true ? spinner : null}
        {t("approvals.approve")}
      </Button>
    </div>
  );
}
