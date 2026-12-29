"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ChevronLeft, ChevronRight, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import { addDays, type DaySummary, type StoreClosing } from "@/lib/closing";
import { centsToInput, formatMoney, parseMoneyToCents } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";
import { useActiveStore, useWorkingStoreId } from "@/lib/active-store";

const cents = (v: string) => { const c = parseMoneyToCents(v || "0"); return Number.isFinite(c) && c >= 0 ? c : NaN; };

export function ClosingView({ stores, initialStore, today, isOwner, businessName, closings, notMigrated, peopleNames }: {
  stores: { id: string; name: string }[]; initialStore: string; today: string; isOwner: boolean; businessName: string;
  closings: StoreClosing[]; notMigrated: boolean; peopleNames: Record<string, string>;
}) {
  const t = useT();
  const actions = useActions();
  const router = useRouter();
  // Follows the top-nav store selector; initialStore is only the fallback
  // while "All stores" is picked.
  const store = useWorkingStoreId(stores, initialStore);
  const { setActiveStore } = useActiveStore();
  const [day, setDay] = useState(today);
  const [summary, setSummary] = useState<DaySummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [opening, setOpening] = useState("");
  const [counted, setCounted] = useState("");
  const [notes, setNotes] = useState("");
  const [pending, startTransition] = useTransition();
  const existing = closings.find((c) => c.store_id === store && c.day === day) ?? null;
  const storeName = stores.find((s) => s.id === store)?.name ?? "";
  const minDay = isOwner ? "2000-01-01" : addDays(today, -1);

  useEffect(() => {
    if (!store || notMigrated) return;
    let cancelled = false;
    setLoading(true);
    actions.getDaySummary({ storeId: store, day }).then((r) => {
      if (cancelled) return;
      setLoading(false);
      if (r.ok) setSummary(r.data!); else { setSummary(null); toast.error(r.error); }
    });
    return () => { cancelled = true; };
    // Refresh when a closing is saved or sales change (router.refresh re-renders with new closings).
  }, [actions, store, day, notMigrated, closings]);

  // Start from what was saved for this day, if anything.
  useEffect(() => {
    setOpening(existing ? centsToInput(existing.opening_cash_cents) : "");
    setCounted(existing ? centsToInput(existing.counted_cash_cents) : "");
    setNotes(existing?.notes ?? "");
  }, [existing?.id, existing?.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps

  const openingC = cents(opening);
  const countedC = cents(counted);
  const expected = (Number.isFinite(openingC) ? openingC : 0) + (summary?.cash_cents ?? 0) - (summary?.refund_cash_cents ?? 0);
  const diff = Number.isFinite(countedC) && counted !== "" ? countedC - expected : null;

  const save = () => startTransition(async () => {
    if (!Number.isFinite(openingC) || !Number.isFinite(countedC) || counted === "") { toast.error(t("errors.INVALID_AMOUNT")); return; }
    const res = await actions.closeDay({ storeId: store, day, openingCents: openingC, countedCents: countedC, notes });
    if (!res.ok) { toast.error(res.error); return; }
    toast.success(res.message);
    router.refresh();
  });

  const shareText = useMemo(() => {
    const c = existing;
    if (!c) return "";
    const lines = [
      `${t("closing.shareTitle", { store: storeName, day: c.day })}`,
      `${t("closing.sales")}: ${formatMoney(c.total_cents)} (${t("closing.salesCount", { count: c.sales_count })})`,
      `${t("payment.cash")}: ${formatMoney(c.cash_cents)} · ${t("payment.credit")}: ${formatMoney(c.credit_cents)}${c.other_cents ? ` · ${t("payment.other")}: ${formatMoney(c.other_cents)}` : ""}`,
      ...((c.refund_cents ?? 0) > 0 ? [`${t("closing.refunds")}: −${formatMoney(c.refund_cents ?? 0)}`] : []),
      `${t("closing.counted")}: ${formatMoney(c.counted_cash_cents)} · ${t("closing.difference")}: ${formatMoney(c.difference_cents)}`,
      c.notes ? `${t("closing.notes")}: ${c.notes}` : "",
    ].filter(Boolean);
    return `${businessName}\n${lines.join("\n")}`;
  }, [existing, storeName, businessName, t]);

  if (notMigrated) return <p className="py-10 text-center text-muted-foreground">{t("closing.needsUpdate")}</p>;
  if (!stores.length) return <p className="py-10 text-center text-muted-foreground">{t("quickSell.noStores")}</p>;

  const row = (label: string, value: string, strong = false) => (
    <div className={cn("flex items-baseline justify-between py-1.5", strong && "text-lg font-semibold")}>
      <span className={strong ? "" : "text-muted-foreground"}>{label}</span><span className="tabular-nums">{value}</span>
    </div>
  );

  return (
    <div className="mx-auto grid max-w-2xl gap-4">
      <h1 className="text-2xl font-semibold">{t("nav.closing")}</h1>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <div className="self-center font-medium"><bdi>{storeName}</bdi></div>
        <div className="flex items-center gap-1">
          <Button size="icon" variant="outline" aria-label={t("closing.prevDay")} disabled={day <= minDay} onClick={() => setDay(addDays(day, -1))}>
            <ChevronLeft className="rtl:rotate-180" />
          </Button>
          <Input type="date" value={day} min={isOwner ? undefined : minDay} max={today} className="w-40"
            onChange={(e) => e.target.value && setDay(e.target.value < minDay ? minDay : e.target.value > today ? today : e.target.value)} />
          <Button size="icon" variant="outline" aria-label={t("closing.nextDay")} disabled={day >= today} onClick={() => setDay(addDays(day, 1))}>
            <ChevronRight className="rtl:rotate-180" />
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader><CardTitle>{day === today ? t("closing.today") : day}</CardTitle></CardHeader>
        <CardContent className="divide-y">
          {loading || !summary ? (
            <p className="py-4 text-sm text-muted-foreground">{t("common.loading")}</p>
          ) : (
            <>
              {row(t("closing.sales"), `${formatMoney(summary.total_cents)} · ${t("closing.salesCount", { count: summary.sales_count })}`, true)}
              {row(t("payment.cash"), formatMoney(summary.cash_cents))}
              {row(t("payment.credit"), formatMoney(summary.credit_cents))}
              {summary.other_cents > 0 && row(t("payment.other"), formatMoney(summary.other_cents))}
              {summary.terminal_cents > 0 && row(t("closing.terminal"), formatMoney(summary.terminal_cents))}
              {(summary.refund_cents ?? 0) > 0 && row(t("closing.refunds"), `−${formatMoney(summary.refund_cents ?? 0)}${(summary.refund_cash_cents ?? 0) > 0 ? ` (${t("payment.cash")} −${formatMoney(summary.refund_cash_cents ?? 0)})` : ""}`)}
              {summary.voided_count > 0 && row(t("closing.voided"), String(summary.voided_count))}
              {summary.people.length > 0 && (
                <div className="py-2">
                  <p className="mb-1 text-sm text-muted-foreground">{t("closing.byPerson")}</p>
                  <ul className="grid gap-0.5 text-sm">
                    {summary.people.map((p) => (
                      <li key={p.profile_id} className="flex justify-between">
                        <bdi>{p.name ?? "—"}</bdi><span className="tabular-nums">{formatMoney(p.total_cents)} · {p.count}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("closing.cashTitle")}</CardTitle></CardHeader>
        <CardContent className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1">
              <Label htmlFor="c-open">{t("closing.opening")}</Label>
              <Input id="c-open" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" dir="ltr" placeholder="0" value={opening} onChange={(e) => setOpening(e.target.value)} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="c-count">{t("closing.counted")}</Label>
              <Input id="c-count" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" dir="ltr" placeholder="0" value={counted} onChange={(e) => setCounted(e.target.value)} />
            </div>
          </div>
          <div className="rounded-lg bg-muted/60 px-3 py-2 text-sm">
            {row(t("closing.expected"), formatMoney(expected))}
            {diff !== null && (
              <div className={cn("flex items-baseline justify-between py-1.5 font-semibold",
                diff === 0 ? "text-primary" : diff > 0 ? "text-brand-olive" : "text-red-700")}>
                <span>{diff === 0 ? t("closing.balanced") : diff > 0 ? t("closing.over") : t("closing.short")}</span>
                <span className="tabular-nums">{formatMoney(diff)}</span>
              </div>
            )}
          </div>
          <div className="grid gap-1">
            <Label htmlFor="c-notes">{t("closing.notes")}</Label>
            <Textarea id="c-notes" maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("closing.notesHint")} />
          </div>
          <Button size="xl" variant="success" disabled={pending || !summary || counted === ""} onClick={save}>
            {existing ? t("closing.update") : t("closing.close")}
          </Button>
          {existing && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-primary">
              <CheckCircle2 className="size-4" />
              <span className="flex-1">{t("closing.closedBy", { name: peopleNames[existing.closed_by ?? ""] ?? "—" })}</span>
              <Button asChild size="sm" className="bg-[#25D366] text-white hover:bg-[#1ebe5b]">
                <a href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noreferrer">
                  <MessageCircle className="size-4" /> {t("closing.share")}
                </a>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {closings.length > 0 && (
        <Card>
          <CardHeader><CardTitle>{t("closing.history")}</CardTitle></CardHeader>
          <CardContent className="p-0">
            <ul className="divide-y">
              {closings.slice(0, 30).map((c) => (
                <li key={c.id}>
                  <button type="button" className="flex w-full items-center gap-3 px-4 py-2.5 text-start hover:bg-muted"
                    onClick={() => {
                      // Jump to that closing: move the top-nav store with it.
                      if (stores.some((s) => s.id === c.store_id)) setActiveStore(c.store_id);
                      setDay(c.day); window.scrollTo({ top: 0, behavior: "smooth" });
                    }}>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{c.day}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        <bdi>{stores.find((s) => s.id === c.store_id)?.name ?? ""}</bdi> · {peopleNames[c.closed_by ?? ""] ?? "—"}
                      </span>
                    </span>
                    <span className="text-end">
                      <span className="block font-semibold tabular-nums">{formatMoney(c.total_cents)}</span>
                      <span className={cn("block text-xs tabular-nums", c.difference_cents === 0 ? "text-primary" : c.difference_cents > 0 ? "text-brand-olive" : "text-red-700")}>
                        {c.difference_cents === 0 ? t("closing.balanced") : formatMoney(c.difference_cents)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
