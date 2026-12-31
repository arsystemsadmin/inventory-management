"use client";

import { matchesSearch } from "@/lib/normalize";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CreditCard, Loader2, Minus, Plus, Search, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { LocalTime } from "@/components/local-time";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { ItemThumb } from "@/components/inventory/item-thumb";
import { useActions } from "@/lib/actions-context";
import { createClient } from "@/lib/supabase/client";
import { formatMoney } from "@/lib/format";
import type { PaymentEvent } from "@/lib/payments/types";
import type { Item } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";
import { useNames } from "@/lib/use-names";
import { searchableName } from "@/lib/color-names";
import { fetchAllPages, ITEM_COLUMNS_NO_ALT, normalizeItem } from "@/lib/catalog";

/**
 * Card payments charged straight on a terminal (or whose sale couldn't be
 * recorded): staff assign them to items or dismiss them.
 */
export function UnmatchedPayments({ events, terminalNames }: { events: PaymentEvent[]; terminalNames: Record<string, string> }) {
  const t = useT();
  const [assigning, setAssigning] = useState<PaymentEvent | null>(null);
  const [dismissing, setDismissing] = useState<PaymentEvent | null>(null);
  if (!events.length) return null;
  const total = events.reduce((n, e) => n + e.amount_cents, 0);
  return (
    <>
      <CollapsibleSection
        storageKey="sales-unmatched"
        className="border-brand-yellow/70"
        title={<span className="inline-flex items-center gap-2"><CreditCard className="size-4 text-brand-olive" /> {t("payments.unmatchedTitle")}
          <span className="rounded-sm bg-brand-yellow px-2 text-xs font-semibold text-brand-olive">{events.length}</span></span>}
        summary={formatMoney(total)}
      >
        <p className="mb-2 text-xs text-muted-foreground">{t("payments.unmatchedNote")}</p>
        <ul className="-mx-4 divide-y">
          {events.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="font-semibold tabular-nums">{formatMoney(e.amount_cents)}
                  {e.card_last4 && <span className="ms-2 text-xs font-normal text-muted-foreground">{e.card_brand ?? ""} •••• {e.card_last4}</span>}
                </div>
                <div className="text-xs text-muted-foreground">
                  <LocalTime iso={e.occurred_at} />{e.terminal_id && terminalNames[e.terminal_id] ? ` · ${terminalNames[e.terminal_id]}` : ""}
                </div>
                {e.note && <div className="mt-0.5 text-xs text-brand-olive">{e.note}</div>}
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => setAssigning(e)}>{t("payments.assign")}</Button>
                <Button size="sm" variant="ghost" onClick={() => setDismissing(e)} aria-label={t("payments.dismiss")}><Trash2 /></Button>
              </div>
            </li>
          ))}
        </ul>
      </CollapsibleSection>
      <AssignDialog event={assigning} onClose={() => setAssigning(null)} />
      <DismissDialog event={dismissing} onClose={() => setDismissing(null)} />
    </>
  );
}

type Line = { item: Item; quantity: number };

function AssignDialog({ event, onClose }: { event: PaymentEvent | null; onClose: () => void }) {
  const names = useNames();
  const t = useT();
  const actions = useActions();
  const router = useRouter();
  const [items, setItems] = useState<Item[] | null>(null);
  const [q, setQ] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!event) return;
    setLines([]); setQ(""); setItems(null);
    let live = true;
    // The terminal's store (RLS keeps it to stores the user can see).
    // Slim columns, paginated: no 1,000-row truncation (BIN-02).
    const supabase = createClient();
    void fetchAllPages<Record<string, unknown>>((from, to) => {
      let query = supabase.from("items_with_status").select(ITEM_COLUMNS_NO_ALT)
        .eq("archived", false).gt("quantity", 0).order("name").order("id").range(from, to);
      if (event.store_id) query = query.eq("store_id", event.store_id);
      return query as never;
    }).then(({ rows }) => { if (live) setItems(rows.map(normalizeItem)); });
    return () => { live = false; };
  }, [event]);

  const amount = event?.amount_cents ?? 0;
  const total = lines.reduce((n, l) => n + l.quantity * l.item.price_cents, 0);
  // Suggestions: a single variation whose price (× 1–5) is exactly the amount charged.
  const suggestions = useMemo(() => {
    if (!items || !amount) return [];
    const out: Line[] = [];
    for (const it of items) for (let n = 1; n <= 5; n++) {
      if (it.price_cents * n === amount && it.quantity >= n) { out.push({ item: it, quantity: n }); break; }
    }
    return out.slice(0, 8);
  }, [items, amount]);
  const results = useMemo(() => {
    if (!items || !q.trim()) return [];
    return items.filter((i) => matchesSearch(q, [i.name, i.alt_name, searchableName(i.color), searchableName(i.size), i.sku])).slice(0, 30);
  }, [items, q]);

  const add = (item: Item, quantity = 1) => setLines((ls) => {
    const ex = ls.find((l) => l.item.id === item.id);
    return ex ? ls.map((l) => (l.item.id === item.id ? { ...l, quantity: Math.min(item.quantity, l.quantity + quantity) } : l))
      : [...ls, { item, quantity: Math.min(item.quantity, quantity) }];
  });
  const setQty = (id: string, n: number) => setLines((ls) => (n <= 0 ? ls.filter((l) => l.item.id !== id)
    : ls.map((l) => (l.item.id === id ? { ...l, quantity: Math.min(l.item.quantity, n) } : l))));

  const save = () => startTransition(async () => {
    if (!event) return;
    const res = await actions.assignPaymentEvent({ eventId: event.id, lines: lines.map((l) => ({ itemId: l.item.id, quantity: l.quantity })) });
    if (!res.ok) { toast.error(res.error); return; }
    toast.success(res.message);
    router.refresh();
    onClose();
  });

  const row = (it: Item, qty: number, onTap: () => void, key: string) => (
    <button key={key} type="button" onClick={onTap} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-start hover:bg-muted">
      <ItemThumb path={it.variation_image_path ?? it.variant_image_path ?? it.image_path} alt={it.name} className="size-9" />
      <span className="min-w-0 flex-1">
        <bdi className="block truncate text-sm font-medium">{it.name}</bdi>
        <span className="block truncate text-xs text-muted-foreground"><bdi>{names.variant(it.size, it.color)}</bdi> · {t("sell.inStock", { count: it.quantity })}</span>
      </span>
      <span className="shrink-0 text-sm font-semibold tabular-nums">{qty > 1 ? `${qty} × ` : ""}{formatMoney(it.price_cents)}</span>
    </button>
  );

  return (
    <Dialog open={!!event} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("payments.assignTitle", { amount: formatMoney(amount) })}</DialogTitle>
          <DialogDescription>{t("payments.assignNote")}</DialogDescription>
        </DialogHeader>
        {!items ? (
          <div className="grid place-items-center py-8"><Loader2 className="size-6 animate-spin text-muted-foreground" /></div>
        ) : (
          <div className="grid gap-3">
            {suggestions.length > 0 && lines.length === 0 && (
              <div className="grid gap-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-primary"><Sparkles className="size-3.5" /> {t("payments.suggested")}</div>
                {suggestions.map((s) => row(s.item, s.quantity, () => add(s.item, s.quantity), `s-${s.item.id}`))}
              </div>
            )}
            <div className="relative">
              <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("quickSell.searchPlaceholder")} className="ps-9" />
            </div>
            {results.length > 0 && <div className="grid max-h-48 gap-0.5 overflow-y-auto rounded-lg border p-1">{results.map((it) => row(it, 1, () => add(it), `r-${it.id}`))}</div>}
            {lines.length > 0 && (
              <ul className="divide-y rounded-lg border">
                {lines.map((l) => (
                  <li key={l.item.id} className="flex items-center gap-2 px-2.5 py-2">
                    <span className="min-w-0 flex-1 text-sm"><bdi className="font-medium">{l.item.name}</bdi> <span className="text-xs text-muted-foreground"><bdi>{names.variant(l.item.size, l.item.color)}</bdi></span></span>
                    <Button type="button" variant="outline" size="icon" onClick={() => setQty(l.item.id, l.quantity - 1)} aria-label={t("common.decrease")}><Minus /></Button>
                    <span className="w-6 text-center font-semibold tabular-nums">{l.quantity}</span>
                    <Button type="button" variant="outline" size="icon" disabled={l.quantity >= l.item.quantity} onClick={() => setQty(l.item.id, l.quantity + 1)} aria-label={t("common.increase")}><Plus /></Button>
                  </li>
                ))}
              </ul>
            )}
            <div className={cn("flex items-baseline justify-between rounded-lg px-3 py-2 text-sm",
              lines.length && total !== amount ? "bg-brand-pale text-brand-olive" : "bg-muted/60")}>
              <span>{t("payments.itemsTotal")}</span>
              <span className="font-semibold tabular-nums">{formatMoney(total)} / {formatMoney(amount)}</span>
            </div>
            {lines.length > 0 && total !== amount && <p className="text-xs text-brand-olive">{t("payments.totalMismatch")}</p>}
            <Button size="lg" variant="success" disabled={pending || lines.length === 0} onClick={save}>{t("payments.recordSale")}</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DismissDialog({ event, onClose }: { event: PaymentEvent | null; onClose: () => void }) {
  const t = useT();
  const actions = useActions();
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();
  useEffect(() => { setReason(""); }, [event]);
  return (
    <Dialog open={!!event} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("payments.dismissTitle", { amount: formatMoney(event?.amount_cents ?? 0) })}</DialogTitle>
          <DialogDescription>{t("payments.dismissNote")}</DialogDescription>
        </DialogHeader>
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder={t("payments.dismissPlaceholder")} />
        <Button size="lg" variant="outline" disabled={pending || !reason.trim()} onClick={() => startTransition(async () => {
          if (!event) return;
          const res = await actions.dismissPaymentEvent({ eventId: event.id, reason });
          if (!res.ok) { toast.error(res.error); return; }
          toast.success(res.message); router.refresh(); onClose();
        })}>{t("payments.dismiss")}</Button>
      </DialogContent>
    </Dialog>
  );
}
