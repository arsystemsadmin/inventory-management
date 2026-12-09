"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Check, ChevronDown, Layers, Settings2, Store } from "lucide-react";
import { useActiveStore, type ActiveStoreOption } from "@/lib/active-store";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";

const dot = (s: ActiveStoreOption | null) =>
  !s ? "bg-zinc-400" : s.status === "closed" ? "bg-zinc-400" : s.live ? "bg-emerald-500" : "bg-violet-500";

/**
 * Header store picker: the store you're working in, with a dropdown of the
 * open stores (In setup / Live). Owners and employees alike; closed stores
 * only appear in Settings.
 */
export function StoreSwitcher({ isOwner, className }: { isOwner: boolean; className?: string }) {
  const { activeStoreId, stores, setActiveStore } = useActiveStore();
  const t = useT();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();

  const openStores = stores.filter((s) => s.status !== "closed");
  const current = stores.find((s) => s.id === activeStoreId) ?? null;
  const showAll = openStores.length > 1;

  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  if (stores.length === 0) return null;
  const choose = (id: string) => { setActiveStore(id); setOpen(false); };

  const option = (id: string, label: React.ReactNode, sub: React.ReactNode, icon: React.ReactNode) => {
    const selected = id === activeStoreId;
    return (
      <button key={id || "all"} type="button" role="option" aria-selected={selected} onClick={() => choose(id)}
        className={cn("flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-start transition-colors hover:bg-muted",
          selected && "bg-muted")}>
        {icon}
        <span className="grid min-w-0 flex-1">
          <bdi className="truncate text-sm font-medium">{label}</bdi>
          {sub}
        </span>
        {selected && <Check className="size-4 shrink-0 text-emerald-600" aria-hidden />}
      </button>
    );
  };

  return (
    <div ref={root} className={cn("relative", className)}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open} aria-controls={listId}
        aria-label={t("storePicker.label")}
        className={cn("flex h-9 max-w-[11rem] items-center gap-2 rounded-full border bg-background ps-2.5 pe-2 text-sm font-medium shadow-xs transition-colors hover:bg-muted sm:max-w-[15rem]",
          open && "bg-muted")}>
        <span className="relative shrink-0">
          <Store className="size-4 text-muted-foreground" />
          <span className={cn("absolute -end-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-background", dot(current))} aria-hidden />
        </span>
        <bdi className="min-w-0 truncate">{current ? current.name : t("common.allStores")}</bdi>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>

      {open && (
        <div className="absolute end-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] origin-top-right rounded-2xl border bg-background p-1.5 shadow-xl animate-in fade-in-0 zoom-in-95">
          <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t("storePicker.workingIn")}</div>
          <div id={listId} role="listbox" aria-label={t("storePicker.label")} className="grid max-h-[60dvh] gap-0.5 overflow-y-auto">
            {showAll && option("", t("common.allStores"),
              <span className="text-xs text-muted-foreground">{t("storePicker.allCount", { count: openStores.length })}</span>,
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted"><Layers className="size-4" /></span>)}
            {openStores.map((s) => option(s.id, s.name,
              <span className={cn("inline-flex w-fit items-center gap-1 text-xs font-medium", s.live ? "text-emerald-700" : "text-violet-700")}>
                <span className={cn("size-1.5 rounded-full", dot(s))} aria-hidden />
                {s.live ? t("storeSetup.live") : t("storeSetup.inSetup")}
              </span>,
              <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", s.live ? "bg-emerald-50 text-emerald-700" : "bg-violet-50 text-violet-700")}>
                <Store className="size-4" />
              </span>))}
            {openStores.length === 0 && <p className="px-2.5 py-3 text-sm text-muted-foreground">{t("storePicker.noneOpen")}</p>}
          </div>
          {isOwner && (
            <Link href="/stores" className="mt-1 flex items-center gap-2 rounded-lg border-t px-2.5 pt-2.5 pb-2 text-sm text-muted-foreground hover:text-foreground">
              <Settings2 className="size-4" /> {t("storePicker.manage")}
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
