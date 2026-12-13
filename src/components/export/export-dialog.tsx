"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Download, FileImage, FileSpreadsheet, FileText, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";
import type { ExportFormat } from "@/lib/export/report";

/** A product and its variations, as they can be picked for an export. */
export type ExportGroup = {
  key: string;
  label: string;
  /** e.g. "3 sales · ₪360" */
  sub?: string;
  options: { id: string; label: string; sub?: string }[];
};

const FORMATS: { f: ExportFormat; Icon: typeof FileText }[] = [
  { f: "pdf", Icon: FileText }, { f: "image", Icon: FileImage }, { f: "csv", Icon: FileSpreadsheet },
];

/** A checkbox that can show "some" (indeterminate). */
function TriBox({ checked, some, onChange, label }: { checked: boolean; some: boolean; onChange: (v: boolean) => void; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = some && !checked; }, [some, checked]);
  return <input ref={ref} type="checkbox" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)}
    className="size-5 shrink-0 accent-foreground" />;
}

export function ExportDialog({ open, onOpenChange, title, description, groups, onExport, formats = ["pdf", "image", "csv"] }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  groups: ExportGroup[];
  /** Builds and downloads the file for the chosen variations. */
  onExport: (format: ExportFormat, ids: Set<string>) => Promise<void>;
  formats?: ExportFormat[];
}) {
  const t = useT();
  const all = useMemo(() => groups.flatMap((g) => g.options.map((o) => o.id)), [groups]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [format, setFormat] = useState<ExportFormat>(formats[0]);
  const [open_, setOpen_] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  // Everything is picked each time the dialog opens.
  useEffect(() => { if (open) { setPicked(new Set(all)); setQ(""); setOpen_(new Set()); } }, [open, all]);

  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    if (!n) return groups;
    return groups.filter((g) => g.label.toLowerCase().includes(n) || g.options.some((o) => o.label.toLowerCase().includes(n)));
  }, [groups, q]);

  const setMany = (ids: string[], on: boolean) => setPicked((p) => {
    const next = new Set(p);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    return next;
  });

  const run = async () => {
    if (!picked.size) return;
    setBusy(true);
    try {
      await onExport(format, picked);
      onOpenChange(false);
    } catch (e) {
      console.error(e);
      toast.error(t("export.failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="flex max-h-[92dvh] flex-col gap-3 sm:max-w-lg" data-testid="export-dialog">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : <DialogDescription className="sr-only">{title}</DialogDescription>}
        </DialogHeader>

        <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label={t("export.format")}>
          {FORMATS.filter((x) => formats.includes(x.f)).map(({ f, Icon }) => (
            <button key={f} type="button" role="radio" aria-checked={format === f} onClick={() => setFormat(f)}
              className={cn("flex min-h-11 items-center justify-center gap-1.5 rounded-lg border text-sm font-semibold",
                format === f ? "border-foreground bg-foreground text-background" : "hover:bg-muted")}>
              <Icon className="size-4" /> {t(`export.${f}`)}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("export.search")} className="ps-9" aria-label={t("export.search")} />
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={() => setMany(all, true)}>{t("export.all")}</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setMany(all, false)}>{t("export.none")}</Button>
        </div>

        <ul className="min-h-24 flex-1 divide-y overflow-y-auto rounded-lg border" data-testid="export-products">
          {shown.length === 0 && <li className="p-4 text-center text-sm text-muted-foreground">{t("export.nothing")}</li>}
          {shown.map((g) => {
            const ids = g.options.map((o) => o.id);
            const n = ids.filter((id) => picked.has(id)).length;
            const expanded = open_.has(g.key);
            const single = g.options.length === 1;
            return (
              <li key={g.key} data-testid="export-product">
                <div className="flex items-center gap-3 px-3 py-2">
                  <TriBox checked={n === ids.length} some={n > 0} onChange={(v) => setMany(ids, v)} label={g.label} />
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-start" disabled={single}
                    onClick={() => setOpen_((s) => { const x = new Set(s); if (x.has(g.key)) x.delete(g.key); else x.add(g.key); return x; })}>
                    <span className="min-w-0 flex-1">
                      <bdi className="block break-words font-medium">{g.label}</bdi>
                      <span className="block text-xs text-muted-foreground">
                        {single ? g.options[0].label : t("export.variations", { picked: n, count: ids.length })}{g.sub ? ` · ${g.sub}` : ""}
                      </span>
                    </span>
                    {!single && <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-180")} />}
                  </button>
                </div>
                {expanded && !single && (
                  <ul className="bg-muted/40 pb-1">
                    {g.options.map((o) => (
                      <li key={o.id}>
                        <label className="flex cursor-pointer items-center gap-3 py-1.5 pe-3 ps-11">
                          <input type="checkbox" className="size-4 shrink-0 accent-foreground" checked={picked.has(o.id)}
                            onChange={(e) => setMany([o.id], e.target.checked)} />
                          <span className="min-w-0 flex-1 text-sm"><bdi className="break-words">{o.label}</bdi>
                            {o.sub && <span className="text-xs text-muted-foreground"> · {o.sub}</span>}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>

        <div className="flex items-center gap-3">
          <span className="flex-1 text-xs text-muted-foreground" data-testid="export-count">{t("export.selected", { picked: picked.size, count: all.length })}</span>
          <Button type="button" size="lg" disabled={busy || picked.size === 0} onClick={run} data-testid="export-run">
            <Download /> {busy ? t("export.building") : t("export.download")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
