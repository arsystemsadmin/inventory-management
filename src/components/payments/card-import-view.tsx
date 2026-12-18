"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, FileUp } from "lucide-react";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import type { CardImportResult } from "@/app/actions/card-import";
import { findHeader, guessMapping, parseCsv, toRows, type Field, type Mapping, type Sheet } from "@/lib/card-report";
import { formatMoney } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { useT } from "@/i18n/client";

const FIELDS: Field[] = ["date", "time", "amount", "last4", "id", "brand", "type"];
const REQUIRED: Field[] = ["date", "amount"];

async function readFile(file: File): Promise<Sheet> {
  if (/\.(xlsx|xlsm)$/i.test(file.name)) {
    const { default: readXlsx } = await import("read-excel-file");
    return (await readXlsx(file)) as Sheet;
  }
  const buf = await file.arrayBuffer();
  let text = new TextDecoder("utf-8").decode(buf);
  // Older Israeli exports are Windows-1255.
  if (text.includes("�")) text = new TextDecoder("windows-1255").decode(buf);
  return parseCsv(text);
}

export function CardImportView({ stores, timeZone }: { stores: { id: string; name: string }[]; timeZone: string }) {
  const t = useT();
  const actions = useActions();
  const router = useRouter();
  const [store, setStore] = useState(stores[0]?.id ?? "");
  const [fileName, setFileName] = useState("");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [headerRow, setHeaderRow] = useState(0);
  const [mapping, setMapping] = useState<Mapping>({});
  const [result, setResult] = useState<CardImportResult | null>(null);
  const [pending, startTransition] = useTransition();

  const header = sheet?.[headerRow] ?? [];
  const parsed = useMemo(
    () => (sheet && REQUIRED.every((f) => mapping[f] != null) ? toRows(sheet, headerRow, mapping, timeZone) : null),
    [sheet, headerRow, mapping, timeZone],
  );
  const totalCents = parsed?.rows.reduce((n, r) => n + r.amount_cents, 0) ?? 0;

  async function onFile(file: File | undefined) {
    if (!file) return;
    setResult(null);
    try {
      const s = await readFile(file);
      if (s.length < 2) throw new Error("empty");
      const h = findHeader(s);
      setSheet(s); setHeaderRow(h); setMapping(guessMapping(s[h])); setFileName(file.name);
    } catch {
      setSheet(null); toast.error(t("cardImport.unreadable"));
    }
  }

  function submit() {
    if (!parsed?.rows.length || !store) return;
    startTransition(async () => {
      const res = await actions.importCardReport({ storeId: store, rows: parsed.rows });
      if (!res.ok) { toast.error(res.error); return; }
      setResult(res.data ?? null);
      toast.success(t("cardImport.done"));
      router.refresh();
    });
  }

  const colName = (i: number) => String(header[i] ?? "").trim() || t("cardImport.column", { n: i + 1 });

  return (
    <div className="grid max-w-3xl grid-cols-1 gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t("cardImport.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("cardImport.intro")}</p>
      </div>

      <Card>
        <CardContent className="grid gap-3 pt-6">
          {stores.length > 1 && (
            <div className="grid gap-1.5">
              <Label htmlFor="imp-store">{t("dashboard.store")}</Label>
              <NativeSelect id="imp-store" value={store} onChange={(e) => setStore(e.target.value)}>
                {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </NativeSelect>
            </div>
          )}
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed p-6 text-center hover:bg-muted/50">
            <FileUp className="size-8 text-muted-foreground" />
            <span className="font-medium">{fileName || t("cardImport.pick")}</span>
            <span className="text-xs text-muted-foreground">{t("cardImport.formats")}</span>
            <input type="file" accept=".csv,.txt,.xlsx,.xlsm,text/csv" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
          </label>
        </CardContent>
      </Card>

      {sheet && (
        <Card>
          <CardHeader><CardTitle className="text-base">{t("cardImport.columns")}</CardTitle></CardHeader>
          <CardContent className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="imp-header">{t("cardImport.headerRow")}</Label>
              <NativeSelect id="imp-header" value={headerRow} onChange={(e) => { const h = +e.target.value; setHeaderRow(h); setMapping(guessMapping(sheet[h])); }}>
                {sheet.slice(0, 10).map((r, i) => <option key={i} value={i}>{i + 1}: {r.filter((c) => c !== null && c !== "").slice(0, 4).map(String).join(" · ")}</option>)}
              </NativeSelect>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {FIELDS.map((f) => (
                <div key={f} className="grid gap-1.5">
                  <Label htmlFor={`imp-${f}`}>{t(`cardImport.field_${f}`)}{REQUIRED.includes(f) && " *"}</Label>
                  <NativeSelect id={`imp-${f}`} value={mapping[f] ?? ""}
                    onChange={(e) => setMapping((m) => ({ ...m, [f]: e.target.value === "" ? undefined : +e.target.value }))}>
                    <option value="">{t("cardImport.none")}</option>
                    {header.map((_, i) => <option key={i} value={i}>{colName(i)}</option>)}
                  </NativeSelect>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {parsed && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {t("cardImport.preview", { count: parsed.rows.length })} · {formatMoney(totalCents)}
            </CardTitle>
            {(parsed.skipped > 0 || parsed.refunds > 0) && (
              <p className="text-xs text-muted-foreground">
                {parsed.skipped > 0 && t("cardImport.skippedRows", { count: parsed.skipped })}{" "}
                {parsed.refunds > 0 && t("cardImport.refundRows", { count: parsed.refunds })}
              </p>
            )}
          </CardHeader>
          <CardContent className="grid gap-3">
            <div className="max-h-80 overflow-auto rounded border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted text-start">
                  <tr><th className="p-2 text-start">{t("cardImport.field_date")}</th><th className="p-2 text-start">{t("cardImport.field_amount")}</th><th className="p-2 text-start">{t("cardImport.field_last4")}</th><th className="p-2 text-start">{t("cardImport.field_id")}</th></tr>
                </thead>
                <tbody>
                  {parsed.rows.slice(0, 200).map((r, i) => (
                    <tr key={i} className="border-t">
                      <td className="p-2 tabular-nums">{new Date(r.occurred_at).toLocaleString(undefined, { timeZone, dateStyle: "short", timeStyle: "short", hourCycle: "h23" })}</td>
                      <td className="p-2 tabular-nums">{formatMoney(r.amount_cents)}</td>
                      <td className="p-2">{r.card_last4 ?? ""}</td>
                      <td className="p-2 text-xs">{r.external_id ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Button onClick={submit} disabled={pending || !parsed.rows.length || !store}>
              {pending ? t("cardImport.importing") : t("cardImport.import", { count: parsed.rows.length })}
            </Button>
          </CardContent>
        </Card>
      )}

      {result && (
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 text-base"><CheckCircle2 className="size-5 text-green-600" /> {t("cardImport.resultTitle")}</CardTitle></CardHeader>
          <CardContent className="grid gap-1 text-sm">
            <p>{t("cardImport.r_matched", { count: result.matched })}</p>
            <p>{t("cardImport.r_unmatched", { count: result.unmatched })}</p>
            {result.duplicates > 0 && <p className="text-muted-foreground">{t("cardImport.r_duplicates", { count: result.duplicates })}</p>}
            {result.skipped > 0 && <p className="text-muted-foreground">{t("cardImport.r_skipped", { count: result.skipped })}</p>}
            {result.card_sales_without_payment > 0 && (
              <p className="font-medium text-brand-olive dark:text-amber-400">{t("cardImport.r_salesWithout", { count: result.card_sales_without_payment })}</p>
            )}
            <Button asChild variant="outline" className="mt-2 w-fit"><Link href="/sales">{t("cardImport.toSales")}</Link></Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
