"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Check, Plus, Search, X } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { useActions } from "@/lib/actions-context";
import { useLang, useT } from "@/i18n/client";
import { useStoreType } from "@/lib/plan-context";
import {
  hasTag, normalizeTagSearch, tagChipLabel, tagGroups, tagKey, tagLabel, toggleTag,
  type StoreType, type TagDef,
} from "@/lib/tags";
import type { TagOption } from "@/app/actions/tags";
import { cn } from "@/lib/utils";

// The business's own tags, loaded once and shared by every picker on the page.
let custom: TagOption[] | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
function useCustomTags(load: () => Promise<TagOption[]>) {
  useEffect(() => {
    if (custom || loading) return;
    loading = load().then((rows) => { custom = rows; emit(); }).finally(() => { loading = null; });
  }, [load]);
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    () => custom,
    () => null,
  ) ?? [];
}
/** After the tag list changed elsewhere (e.g. removed in Settings). */
export function forgetCustomTags() { custom = null; emit(); }

const OTHER = "other";
const SHOWN = 12; // chips per group before "+N more"

type Group = { key: string; title: string; tags: { stored: string; chip: string }[] };

/**
 * Tags as chips grouped by kind (Metal, Stone, Size…): tap to add, tap again
 * to remove. A tag typed once is saved and offered next time. Built-in tags
 * are shown in the app's language.
 */
export function TagPicker({ value, onChange, storeType: typeProp, className }: {
  value: string[];
  onChange: (tags: string[]) => void;
  storeType?: StoreType;
  className?: string;
}) {
  const t = useT();
  const lang = useLang();
  const actions = useActions();
  const ctxType = useStoreType();
  const storeType = typeProp ?? ctxType;
  const rows = useCustomTags(async () => {
    const r = await actions.getTagOptions();
    return r.ok ? r.data ?? [] : [];
  });
  const [find, setFind] = useState("");
  const [adding, setAdding] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const groups = useMemo<Group[]>(() => {
    const builtIn = tagGroups(storeType);
    const out: Group[] = builtIn.map((g) => ({
      key: g.key, title: g[lang],
      tags: g.tags.map((d: TagDef) => ({ stored: d.en, chip: tagChipLabel(d, lang) })),
    }));
    const byKey = new Map(out.map((g) => [g.key, g]));
    const ensure = (key: string, title: string) => {
      let g = byKey.get(key);
      if (!g) { g = { key, title, tags: [] }; byKey.set(key, g); out.push(g); }
      return g;
    };
    // The business's own tags join their group (or a group of their own).
    for (const r of rows) {
      const g = ensure(r.grp, r.grp === OTHER ? t("tags.other") : r.grp);
      if (!g.tags.some((x) => tagKey(x.stored) === tagKey(r.name))) g.tags.push({ stored: r.name, chip: tagLabel(r.name, lang) });
    }
    // Tags already on the item but in no group (e.g. from another store type).
    for (const v of value) {
      if (!out.some((g) => g.tags.some((x) => tagKey(x.stored) === tagKey(v)))) {
        ensure(OTHER, t("tags.other")).tags.push({ stored: v, chip: tagLabel(v, lang) });
      }
    }
    ensure(OTHER, t("tags.other"));
    return out;
  }, [storeType, lang, rows, value, t]);

  const needle = normalizeTagSearch(find);
  const matches = (x: { stored: string; chip: string }) =>
    !needle || normalizeTagSearch(`${x.chip} ${tagLabel(x.stored, "en")} ${tagLabel(x.stored, "he")}`).includes(needle);

  const toggle = (tag: string) => onChange(toggleTag(value, tag));

  const saveNew = async (grp: string) => {
    const name = draft.trim().replace(/\s+/g, " ");
    setAdding(null);
    setDraft("");
    if (!name) return;
    if (!hasTag(value, name)) onChange([...value, name]);
    // Built-in or already saved: nothing more to store.
    if (groups.some((g) => g.tags.some((x) => tagKey(x.stored) === tagKey(name)))) return;
    const r = await actions.addTagOption({ grp, name });
    if (!r.ok) { toast.error(r.error); return; }
    custom = [...(custom ?? []), r.data!];
    emit();
  };

  return (
    <div className={cn("grid gap-3", className)} data-testid="tag-picker">
      {value.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" aria-label={t("tags.selected")}>
          {value.map((v) => (
            <span key={tagKey(v)} className="flex items-center rounded-md border border-brand-olive/50 bg-brand-yellow text-sm font-medium text-brand-deep">
              <button type="button" onClick={() => toggle(v)} aria-label={t("tags.removeTag", { name: tagLabel(v, lang) })}
                className="flex min-h-11 items-center ps-3">
                <bdi>{tagLabel(v, lang)}</bdi>
              </button>
              <button type="button" onClick={() => toggle(v)} aria-label={t("tags.removeTag", { name: tagLabel(v, lang) })}
                className="grid size-11 place-items-center rounded-md">
                <X className="size-5" strokeWidth={1.5} />
              </button>
            </span>
          ))}
          <button type="button" onClick={() => onChange([])} className="min-h-11 px-2 text-sm text-muted-foreground underline-offset-2 hover:underline">
            {t("tags.clear")}
          </button>
        </div>
      )}
      <div className="relative">
        <Search className="absolute start-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
        <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder={t("tags.find")} className="ps-10" aria-label={t("tags.find")} />
      </div>
      {groups.map((g) => {
        const shown = g.tags.filter(matches);
        if (needle && !shown.length) return null;
        const count = g.tags.filter((x) => hasTag(value, x.stored)).length;
        const expanded = open[g.key] || !!needle;
        // Selected chips always show, even past the fold.
        const visible = expanded ? shown : shown.filter((x, i) => i < SHOWN || hasTag(value, x.stored));
        const hidden = shown.length - visible.length;
        return (
          <div key={g.key} className="grid gap-1.5">
            <div className="flex items-center gap-2 text-sm font-medium">
              <bdi>{g.title}</bdi>
              {count > 0 && <Badge variant="success" label={String(count)} />}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {visible.map((x) => {
                const on = hasTag(value, x.stored);
                return (
                  <button key={tagKey(x.stored)} type="button" role="checkbox" aria-checked={on} onClick={() => toggle(x.stored)}
                    className={cn(
                      "flex min-h-11 items-center gap-1 rounded-md border px-3 text-sm font-medium transition-colors [-webkit-tap-highlight-color:transparent]",
                      on ? "border-brand-olive/50 bg-brand-yellow text-brand-deep" : "bg-card hover:bg-muted",
                    )}>
                    {on && <Check className="size-5" strokeWidth={1.5} />}<bdi>{x.chip}</bdi>
                  </button>
                );
              })}
              {hidden > 0 && (
                <button type="button" onClick={() => setOpen((o) => ({ ...o, [g.key]: true }))}
                  className="min-h-11 rounded-md px-2 text-sm text-muted-foreground underline-offset-2 hover:underline">
                  {t("tags.more", { count: hidden })}
                </button>
              )}
              {open[g.key] && !needle && shown.length > SHOWN && (
                <button type="button" onClick={() => setOpen((o) => ({ ...o, [g.key]: false }))}
                  className="min-h-11 rounded-md px-2 text-sm text-muted-foreground underline-offset-2 hover:underline">
                  {t("tags.less")}
                </button>
              )}
              {adding === g.key ? (
                <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); void saveNew(g.key); }}>
                  <Input autoFocus value={draft} maxLength={40} dir="auto" onChange={(e) => setDraft(e.target.value)}
                    onBlur={() => void saveNew(g.key)} placeholder={t("tags.newTag")} aria-label={t("tags.addTo", { group: g.title })}
                    className="w-40" />
                </form>
              ) : (
                <button type="button" onClick={() => { setAdding(g.key); setDraft(find.trim()); }} aria-label={t("tags.addTo", { group: g.title })}
                  className="flex min-h-11 items-center gap-1 rounded-md border border-dashed bg-card px-3 text-sm text-muted-foreground hover:bg-muted">
                  <Plus className="size-5" strokeWidth={1.5} /> {t("tags.add")}
                </button>
              )}
            </div>
          </div>
        );
      })}
      {needle && !groups.some((g) => g.tags.some(matches)) && (
        <p className="text-sm text-muted-foreground">{t("tags.noMatch")}</p>
      )}
    </div>
  );
}

/** Small read-only tag chips, e.g. on an item card. */
export function TagChips({ tags, max = 6, className }: { tags?: string[] | null; max?: number; className?: string }) {
  const lang = useLang();
  if (!tags?.length) return null;
  const shown = tags.slice(0, max);
  return (
    <div className={cn("flex flex-wrap gap-1", className)}>
      {shown.map((tag) => (
        <span key={tagKey(tag)} className="rounded-sm bg-muted px-2 py-0.5 text-xs font-medium leading-5 text-muted-foreground">
          <bdi>{tagLabel(tag, lang)}</bdi>
        </span>
      ))}
      {tags.length > max && <span className="px-1 text-xs text-muted-foreground">+{tags.length - max}</span>}
    </div>
  );
}
