"use client";

import { ChevronDown, Layers, Settings2, Store } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@astryxdesign/core/DropdownMenu";
import { useActiveStore, type ActiveStoreOption } from "@/lib/active-store";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";

const dot = (s: ActiveStoreOption | null) =>
  !s ? "bg-muted-foreground/50" : s.status === "closed" ? "bg-muted-foreground/50" : s.live ? "bg-primary" : "bg-violet-500";

/**
 * Header store picker: the store you're working in, with a dropdown of the
 * open stores (In setup / Live). Owners and employees alike; closed stores
 * only appear in Settings.
 */
export function StoreSwitcher({ isOwner, className }: { isOwner: boolean; className?: string }) {
  const { activeStoreId, stores, setActiveStore } = useActiveStore();
  const t = useT();

  const openStores = stores.filter((s) => s.status !== "closed");
  const current = stores.find((s) => s.id === activeStoreId) ?? null;
  const showAll = openStores.length > 1;

  if (stores.length === 0) return null;

  const statusLine = (s: ActiveStoreOption) => (
    <span className={cn("inline-flex items-center gap-1.5", s.live ? "text-primary" : "text-violet-700")}>
      <span className={cn("size-1.5 rounded-full", dot(s))} aria-hidden />
      {s.live ? t("storeSetup.live") : t("storeSetup.inSetup")}
    </span>
  );

  return (
    <div className={className}>
      <DropdownMenu
        placement="below"
        alignment="end"
        menuWidth={288}
        menuMaxHeight={480}
        header={
          <p className="px-3 pt-2 pb-1 text-sm font-medium text-muted-foreground">{t("storePicker.workingIn")}</p>
        }
        renderTrigger={(props) => (
          <button
            type="button"
            {...props}
            aria-label={`${t("storePicker.label")}: ${current ? current.name : t("common.allStores")}`}
            className="flex h-11 max-w-[11rem] items-center gap-2 rounded-md border border-border bg-card px-3 text-sm font-medium transition-colors hover:bg-muted sm:max-w-[15rem]"
          >
            <span className="relative shrink-0">
              <Store className="size-5 text-muted-foreground" strokeWidth={1.5} aria-hidden />
              <span className={cn("absolute -end-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-card", dot(current))} aria-hidden />
            </span>
            <bdi className="min-w-0 truncate">{current ? current.name : t("common.allStores")}</bdi>
            <ChevronDown className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden />
          </button>
        )}
      >
        <DropdownMenuRadioGroup
          value={activeStoreId}
          onChange={(id) => setActiveStore(id)}
          label={t("storePicker.label")}
        >
          {showAll && (
            <DropdownMenuRadioItem
              value=""
              label={<bdi>{t("common.allStores")}</bdi>}
              description={t("storePicker.allCount", { count: openStores.length })}
              icon={<Layers className="size-5" strokeWidth={1.5} aria-hidden />}
            />
          )}
          {openStores.map((s) => (
            <DropdownMenuRadioItem
              key={s.id}
              value={s.id}
              label={<bdi>{s.name}</bdi>}
              description={statusLine(s)}
              icon={<Store className="size-5" strokeWidth={1.5} aria-hidden />}
            />
          ))}
        </DropdownMenuRadioGroup>
        {openStores.length === 0 && (
          <DropdownMenuItem label={t("storePicker.noneOpen")} isDisabled />
        )}
        {isOwner && (
          <>
            <DropdownMenuDivider />
            <DropdownMenuItem
              href="/stores"
              label={t("storePicker.manage")}
              icon={<Settings2 className="size-5" strokeWidth={1.5} aria-hidden />}
            />
          </>
        )}
      </DropdownMenu>
    </div>
  );
}
