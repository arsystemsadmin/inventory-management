"use client";

import { Badge } from "@astryxdesign/core/Badge";
import type { Store } from "@/lib/types";
import { useT } from "@/i18n/client";

/** Store state tags on Astryx Badge variants (Kitchen table tokens). */
export function StoreStatusBadge({ status }: { status: Store["status"] }) {
  const t = useT();
  const variant = { active: "success", upcoming: "info", closed: "neutral" } as const;
  return <Badge variant={variant[status]} label={t(`stores.status.${status}`)} />;
}

export function StoreTypeBadge({ type }: { type: Store["type"] }) {
  const t = useT();
  return <Badge variant="neutral" label={type === "popup" ? t("stores.popup") : t("stores.permanent")} />;
}

export function SetupBadge({ locked }: { locked: boolean }) {
  const t = useT();
  return locked ? null : <Badge variant="warning" label={t("stores.setupMode")} />;
}
