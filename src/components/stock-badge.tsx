"use client";

import { Badge } from "@astryxdesign/core/Badge";
import type { StockStatus } from "@/lib/types";
import { useT } from "@/i18n/client";

/** Stock state as a flat Astryx Badge: error = out, warning = low, success = in stock. */
const VARIANTS: Record<StockStatus, "error" | "orange" | "warning" | "success"> = {
  OUT: "error",
  CRITICAL: "orange",
  LOW: "warning",
  OK: "success",
};
const LABELS = { OUT: "stock.OUT", CRITICAL: "stock.CRITICAL", LOW: "stock.LOW", OK: "stock.OK" } as const;

export function StockBadge({ status, className }: { status: StockStatus; className?: string }) {
  const t = useT();
  return (
    <span className={className}>
      <Badge variant={VARIANTS[status]} label={t(LABELS[status])} />
    </span>
  );
}
