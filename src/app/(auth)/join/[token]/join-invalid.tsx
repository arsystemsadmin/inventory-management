"use client";

import { Unlink } from "lucide-react";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { useT } from "@/i18n/client";

/** Invalid-invite note, translated client-side so EN/HE flips in place. */
export function JoinInvalid({ reason }: { reason: string }) {
  const t = useT() as unknown as (key: string) => string;
  return (
    <div className="rounded-lg border bg-card px-4 py-2">
      <EmptyState
        title={t("invites.invalidTitle")}
        description={t(`invites.reason.${reason}`)}
        icon={<Unlink className="size-5" strokeWidth={1.5} aria-hidden />}
        headingLevel={1}
      />
    </div>
  );
}
