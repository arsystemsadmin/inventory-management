"use client";

import { useEffect, useState, useTransition } from "react";
import { Gem, Shirt, Sparkles, Tags, X, Package } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useActions } from "@/lib/actions-context";
import { useActiveStore, useStoreType, storeTypeOf } from "@/lib/active-store";
import { NativeSelect } from "@/components/ui/native-select";
import { useRefresh } from "@/lib/nav-progress";
import { useLang, useT } from "@/i18n/client";
import { STORE_TYPES, tagGroups, tagLabel, type StoreType } from "@/lib/tags";
import { forgetCustomTags } from "@/components/inventory/tag-picker";
import type { TagOption } from "@/app/actions/tags";
import { cn } from "@/lib/utils";

const ICONS: Record<StoreType, React.ComponentType<{ className?: string }>> = {
  catalog: Package, jewelry: Gem, vintage: Shirt, pieces: Sparkles,
};

/**
 * Owner: what each store sells. It decides that store's screens: how stock
 * is added and shown, the tabs, and the reports.
 */
export function StoreTypeCard() {
  const t = useT();
  const actions = useActions();
  const { stores, activeStoreId } = useActiveStore();
  const [storeId, setStoreId] = useState(activeStoreId || stores[0]?.id || "");
  useEffect(() => { if (activeStoreId) setStoreId(activeStoreId); }, [activeStoreId]);
  const current = storeTypeOf(stores, storeId);
  const [chosen, setChosen] = useState<StoreType>(current);
  const [pending, start] = useTransition();
  const [refresh] = useRefresh();
  useEffect(() => { setChosen(current); }, [current]);

  const choose = (type: StoreType) => {
    if (type === chosen || !storeId) return;
    const before = chosen;
    setChosen(type);
    start(async () => {
      const r = await actions.setStoreType(type, storeId);
      if (!r.ok) { setChosen(before); toast.error(r.error); return; }
      toast.success(r.message);
      refresh();
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Sparkles className="size-4" /> {t("storeType.title")}</CardTitle>
        <CardDescription>{t("storeType.hint")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        {stores.length > 1 && (
          <label className="grid gap-1 text-sm">
            <span className="text-muted-foreground">{t("storeType.forStore")}</span>
            <NativeSelect value={storeId} onChange={(e) => setStoreId(e.target.value)} aria-label={t("storeType.forStore")}>
              {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </NativeSelect>
          </label>
        )}
        <div className="grid gap-2" role="radiogroup" aria-label={t("storeType.title")}>
        {STORE_TYPES.map((type) => {
          const Icon = ICONS[type];
          const on = chosen === type;
          return (
            <button key={type} type="button" role="radio" aria-checked={on} disabled={pending} onClick={() => choose(type)}
              className={cn(
                "flex items-start gap-3 rounded-lg border p-3 text-start transition-colors active:scale-[0.99]",
                on ? "border-foreground bg-foreground text-background" : "hover:bg-muted",
              )}>
              <Icon className="mt-0.5 size-5 shrink-0" />
              <span className="grid gap-0.5">
                <span className="font-medium">{t(`storeType.${type}`)}</span>
                <span className={cn("text-xs", on ? "opacity-80" : "text-muted-foreground")}>{t(`storeType.${type}Hint`)}</span>
              </span>
            </button>
          );
        })}
        </div>
      </CardContent>
    </Card>
  );
}

/** Owner: tags people typed in, to remove ones that aren't wanted. */
export function CustomTagsCard() {
  const t = useT();
  const lang = useLang();
  const actions = useActions();
  const type = useStoreType();
  const [rows, setRows] = useState<TagOption[] | null>(null);
  useEffect(() => {
    void actions.getTagOptions().then((r) => setRows(r.ok ? r.data ?? [] : []));
  }, [actions]);
  const groupTitle = (grp: string) => tagGroups(type).find((g) => g.key === grp)?.[lang] ?? (grp === "other" ? t("tags.other") : grp);

  const remove = async (row: TagOption) => {
    setRows((r) => r?.filter((x) => x.id !== row.id) ?? r);
    const res = await actions.removeTagOption(row.id);
    if (!res.ok) { toast.error(res.error); setRows((r) => (r ? [...r, row] : r)); return; }
    forgetCustomTags();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Tags className="size-4" /> {t("tags.yours")}</CardTitle>
        <CardDescription>{t("tags.yoursHint")}</CardDescription>
      </CardHeader>
      <CardContent>
        {rows === null ? null : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("tags.noneYours")}</p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {rows.map((r) => (
              <li key={r.id}>
                <span className="flex items-center gap-1 rounded-full border py-1 ps-3 pe-1 text-sm">
                  <span className="text-xs text-muted-foreground"><bdi>{groupTitle(r.grp)}</bdi> ·</span>
                  <bdi>{tagLabel(r.name, lang)}</bdi>
                  <button type="button" onClick={() => void remove(r)} aria-label={t("tags.removeTag", { name: r.name })}
                    className="grid size-6 place-items-center rounded-full hover:bg-muted"><X className="size-3.5" /></button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
