"use client";

import Link from "next/link";
import { AlertTriangle, CalendarDays, ChevronRight, MapPin, Store } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { NewStoreButton } from "@/components/stores/new-store-button";
import { SetupToggle } from "@/components/stores/setup-toggle";
import { SetupBadge, StoreStatusBadge, StoreTypeBadge } from "@/components/stores/store-badges";
import { formatMoney, formatStoreDate } from "@/lib/format";
import type { Store as StoreRow } from "@/lib/types";
import { useT, useLocale } from "@/i18n/client";

export type StoreTodaySummary = { store_id: string; today_cents: number; today_units: number; week_cents: number };

export function StoresView({
  stores, summary, alertCounts, isOwner,
}: {
  stores: StoreRow[]; summary: StoreTodaySummary[]; alertCounts: Record<string, number>; isOwner: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const sales = new Map(summary.map((s) => [s.store_id, s]));
  const order = { active: 0, upcoming: 1, closed: 2 } as const;
  const list = [...stores].sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name));

  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{isOwner ? t("nav.stores") : t("nav.myStores")}</h1>
        {isOwner && <NewStoreButton />}
      </div>
      {list.length === 0 ? (
        <div className="rounded-lg border bg-card px-4 py-2">
          <EmptyState
            title={isOwner ? t("stores.emptyOwner") : t("stores.emptyEmployee")}
            icon={<Store className="size-5" strokeWidth={1.5} aria-hidden />}
            actions={isOwner ? <NewStoreButton /> : undefined}
          />
        </div>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {list.map((s) => {
            const today = sales.get(s.id);
            const a = alertCounts[s.id] ?? 0;
            return (
              <li key={s.id}>
                <Link href={`/stores/${s.id}`}
                  className="grid gap-2 px-4 py-3 transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset">
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-base font-semibold"><bdi>{s.name}</bdi></span>
                    <ChevronRight className="size-5 shrink-0 text-muted-foreground rtl:rotate-180" strokeWidth={1.5} aria-hidden />
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    <StoreTypeBadge type={s.type} />
                    <StoreStatusBadge status={s.status} />
                    <SetupBadge locked={!!s.inventory_locked_at} />
                  </span>
                  {s.type === "popup" && (s.starts_at || s.ends_at) && (
                    <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                      <CalendarDays className="size-5 shrink-0" strokeWidth={1.5} aria-hidden />
                      <span className="tabular-nums">{formatStoreDate(s.starts_at, locale)} – {formatStoreDate(s.ends_at, locale)}</span>
                    </span>
                  )}
                  {s.address && (
                    <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                      <MapPin className="size-5 shrink-0" strokeWidth={1.5} aria-hidden /> <bdi>{s.address}</bdi>
                    </span>
                  )}
                  <span className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>
                      {t("stores.today")}: <b className="font-semibold tabular-nums">{formatMoney(today?.today_cents ?? 0)}</b>
                      {" · "}<span className="tabular-nums">{t("stores.soldCount", { count: today?.today_units ?? 0 })}</span>
                    </span>
                    {a > 0 && (
                      <Badge variant="warning" icon={<AlertTriangle className="size-4" strokeWidth={1.5} aria-hidden />} label={String(a)} />
                    )}
                  </span>
                </Link>
                {isOwner && s.status !== "closed" && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5">
                    <span className="text-sm text-muted-foreground">{t("storeSetup.label")}</span>
                    <SetupToggle storeId={s.id} live={!!s.inventory_locked_at} size="sm" />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
