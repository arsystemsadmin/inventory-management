"use client";

import Link from "next/link";
import { Barcode, Camera, Check, ChevronRight, Plus, Rows3, Shirt } from "lucide-react";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Switch } from "@astryxdesign/core/Switch";
import { hasTag, tagKey, tagLabel } from "@/lib/tags";
import { cn } from "@/lib/utils";
import { useLang, useT } from "@/i18n/client";
import type { InventoryStore } from "./inventory-view";

/**
 * Apple-style sheets for the Inventory screen: a grabber and drag-to-dismiss
 * from Astryx BottomSheet, a centered title with Done, and inset grouped
 * rows with checkmarks — the iOS picker pattern, in Binventory colors.
 */

function SheetHeader({ title, onDone }: { title: string; onDone: () => void }) {
  const t = useT();
  return (
    <div className="flex items-center px-4 pb-2 pt-1">
      <span className="min-w-16" aria-hidden />
      <h2 className="flex-1 text-center text-base font-semibold tracking-tight text-brand-deep">{title}</h2>
      <button
        type="button"
        onClick={onDone}
        className="press min-h-11 min-w-16 text-end text-base font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
      >
        {t("common.done")}
      </button>
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-2 mt-5 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground first:mt-1">
      {children}
    </p>
  );
}

function PickerRow({
  label, detail, selected, onClick,
}: {
  label: React.ReactNode;
  detail?: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-start text-base transition-colors hover:bg-muted active:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span className="min-w-0 flex-1">
        <bdi className="block truncate">{label}</bdi>
        {detail && <span className="block text-sm text-muted-foreground">{detail}</span>}
      </span>
      {selected && <Check className="size-5 shrink-0 text-primary" strokeWidth={2} aria-hidden />}
    </button>
  );
}

export function FiltersSheet({
  open, onOpenChange,
  categories, category, onCategory,
  tags, tagFilter, onToggleTag,
  stores, storeId, onStore, showStores,
  isOwner, showArchived, onShowArchived,
  onClear, hasActive,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: { key: string; label: string }[];
  category: string;
  onCategory: (key: string) => void;
  tags: { tag: string; n: number }[];
  tagFilter: string[];
  onToggleTag: (tag: string) => void;
  stores: InventoryStore[];
  storeId: string;
  onStore: (id: string) => void;
  showStores: boolean;
  isOwner: boolean;
  showArchived: boolean;
  onShowArchived: (v: boolean) => void;
  onClear: () => void;
  hasActive: boolean;
}) {
  const t = useT();
  const lang = useLang();
  return (
    <BottomSheet isOpen={open} onOpenChange={onOpenChange} label={t("inventory.filters")} height="capped" padding={0}>
      <SheetHeader title={t("inventory.filters")} onDone={() => onOpenChange(false)} />
      <div className="px-4 pb-8">
        <SectionLabel>{t("fields.category")}</SectionLabel>
        <div className="divide-y overflow-hidden rounded-xl border bg-card" role="radiogroup" aria-label={t("fields.category")}>
          <PickerRow label={t("inventory.allCategories")} selected={category === ""} onClick={() => onCategory("")} />
          {categories.map((c) => (
            <PickerRow key={c.key} label={c.label} selected={category === c.key} onClick={() => onCategory(c.key)} />
          ))}
        </div>

        {tags.length > 0 && (
          <>
            <SectionLabel>{t("tags.title")}</SectionLabel>
            <div className="divide-y overflow-hidden rounded-xl border bg-card" role="group" aria-label={t("tags.filter")}>
              {tags.slice(0, 30).map(({ tag, n }) => (
                <PickerRow
                  key={tagKey(tag)}
                  label={tagLabel(tag, lang)}
                  detail={n > 0 ? String(n) : undefined}
                  selected={hasTag(tagFilter, tag)}
                  onClick={() => onToggleTag(tag)}
                />
              ))}
            </div>
          </>
        )}

        {showStores && (
          <>
            <SectionLabel>{t("dashboard.store")}</SectionLabel>
            <div className="divide-y overflow-hidden rounded-xl border bg-card" role="radiogroup" aria-label={t("dashboard.store")}>
              <PickerRow label={t("common.allStores")} selected={storeId === ""} onClick={() => onStore("")} />
              {stores.map((s) => (
                <PickerRow key={s.id} label={s.name} selected={storeId === s.id} onClick={() => onStore(s.id)} />
              ))}
            </div>
          </>
        )}

        {isOwner && (
          <>
            <SectionLabel>{t("common.owner")}</SectionLabel>
            <div className="overflow-hidden rounded-xl border bg-card">
              <div className="flex min-h-12 items-center gap-3 px-4 py-2">
                <span className="min-w-0 flex-1 text-base">{t("inventory.removedItems")}</span>
                <Switch
                  label={t("inventory.removedItems")}
                  isLabelHidden
                  value={showArchived}
                  onChange={(checked) => onShowArchived(checked)}
                />
              </div>
            </div>
          </>
        )}

        {hasActive && (
          <button
            type="button"
            onClick={onClear}
            className="press mt-5 min-h-12 w-full rounded-xl border bg-card text-base font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t("sales.clearFilters")}
          </button>
        )}
      </div>
    </BottomSheet>
  );
}

function ToolRow({
  href, onClick, icon, tint, title, description,
}: {
  href?: string;
  onClick?: () => void;
  icon: React.ReactNode;
  tint: string;
  title: string;
  description: string;
}) {
  const inner = (
    <>
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-md", tint)} aria-hidden>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-medium">{title}</span>
        <span className="block text-sm text-muted-foreground">{description}</span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-muted-foreground rtl:-scale-x-100" strokeWidth={1.5} aria-hidden />
    </>
  );
  const cls = "flex min-h-14 w-full items-center gap-3 px-4 py-2 text-start transition-colors hover:bg-muted active:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
  return href ? (
    <Link href={href} className={cls}>{inner}</Link>
  ) : (
    <button type="button" onClick={onClick} className={cls}>{inner}</button>
  );
}

export function ToolsSheet({
  open, onOpenChange, piecesStore, onAddProduct,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  piecesStore: boolean;
  onAddProduct: () => void;
}) {
  const t = useT();
  return (
    <BottomSheet isOpen={open} onOpenChange={onOpenChange} label={t("inventory.tools")} height="hug" padding={0}>
      <SheetHeader title={t("inventory.tools")} onDone={() => onOpenChange(false)} />
      <div className="px-4 pb-8">
        <div className="divide-y overflow-hidden rounded-xl border bg-card">
          {piecesStore ? (
            <ToolRow
              onClick={() => { onOpenChange(false); onAddProduct(); }}
              icon={<Plus className="size-5" strokeWidth={1.5} />}
              tint="bg-brand-mint text-primary"
              title={t("inventory.addProduct")}
              description={t("inventory.toolAddProductDesc")}
            />
          ) : (
            <ToolRow
              href="/inventory/add"
              icon={<Camera className="size-5" strokeWidth={1.5} />}
              tint="bg-brand-mint text-primary"
              title={t("pieces.button")}
              description={t("inventory.toolAddPiecesDesc")}
            />
          )}
          <ToolRow
            href="/inventory/racks"
            icon={<Shirt className="size-5" strokeWidth={1.5} />}
            tint="bg-brand-pale text-brand-olive"
            title={t("racks.title")}
            description={t("inventory.toolRackPhotosDesc")}
          />
          <ToolRow
            href="/inventory/setup"
            icon={<Rows3 className="size-5" strokeWidth={1.5} />}
            tint="bg-brand-mint text-brand-green-deep"
            title={t("bulk.open")}
            description={t("inventory.toolQuickSetupDesc")}
          />
          <ToolRow
            href="/inventory/labels"
            icon={<Barcode className="size-5" strokeWidth={1.5} />}
            tint="bg-brand-pale text-brand-olive"
            title={t("labels.title")}
            description={t("inventory.toolLabelsDesc")}
          />
        </div>
        <div className="mt-4 overflow-hidden rounded-xl border bg-card">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="press min-h-12 w-full text-base font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {t("common.cancel")}
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}
