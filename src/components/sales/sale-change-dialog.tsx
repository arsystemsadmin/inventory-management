"use client";
import { matchesSearch } from "@/lib/normalize";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeftRight, Loader2, Minus, Plus, Search, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Banner } from "@astryxdesign/core/Banner";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Spinner } from "@astryxdesign/core/Spinner";
import { useActions } from "@/lib/actions-context";
import { formatMoney } from "@/lib/format";
import { refundSplit, type MoneyMethod, type SaleChangeData, type StoreItemOption } from "@/lib/sale-change";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";
import { useNames } from "@/lib/use-names";
import { searchableName } from "@/lib/color-names";

type Tab = "change" | "refund";
type Line = { itemId: string; name: string; variant: string; price: number; qty: number };

const nameOf = (
  i: { name?: string; item_name?: string; size: string | null; color: string | null },
  label: (size: string | null, color: string | null) => string,
) => {
  const v = label(i.size, i.color);
  return { name: i.name ?? i.item_name ?? "", variant: v };
};

const spinnerIcon = <Loader2 className="size-5 animate-spin" strokeWidth={1.5} aria-hidden />;

/** "Change" on a sale row: swap the items, or refund some of them. */
export function SaleChangeButton({ saleRef, isOwner }: { saleRef: string; isOwner: boolean }) {
  const t = useT();
  const actions = useActions();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<SaleChangeData | null>(null);
  const [loading, startLoading] = useTransition();

  const show = () => {
    setOpen(true);
    setData(null);
    startLoading(async () => {
      const res = await actions.getSaleChangeData(saleRef);
      if (res.ok && res.data) setData(res.data);
      else { toast.error(res.ok ? t("errors.generic") : res.error); setOpen(false); }
    });
  };

  return (
    <>
      <Button size="sm" variant="outline" onClick={show} aria-label={t("saleChange.button")}>
        <ArrowLeftRight className="size-5" strokeWidth={1.5} aria-hidden /><span className="hidden sm:inline">{t("saleChange.button")}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("saleChange.title")}</DialogTitle>
            <DialogDescription>{t("saleChange.intro")}</DialogDescription>
          </DialogHeader>
          {loading || !data ? (
            <div className="grid place-items-center py-6">
              <Spinner size="md" aria-label={t("common.loading")} label={t("common.loading")} />
            </div>
          ) : (
            <ChangeBody data={data} isOwner={isOwner} onDone={() => setOpen(false)} />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function MethodPicker({ method, setMethod, other, setOther, id }: {
  method: MoneyMethod; setMethod: (m: MoneyMethod) => void; other: string; setOther: (s: string) => void; id: string;
}) {
  const t = useT();
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <NativeSelect id={id} value={method} onChange={(e) => setMethod(e.target.value as MoneyMethod)} aria-label={t("saleChange.method")} className="h-12">
        <option value="cash">{t("payment.cash")}</option>
        <option value="credit">{t("payment.credit")}</option>
        <option value="other">{t("payment.other")}</option>
      </NativeSelect>
      {method === "other" && (
        <Input value={other} onChange={(e) => setOther(e.target.value)} maxLength={60} placeholder={t("saleChange.otherPlaceholder")} />
      )}
    </div>
  );
}

function ChangeBody({ data, isOwner, onDone }: { data: SaleChangeData; isOwner: boolean; onDone: () => void }) {
  const t = useT();
  const hasRefunds = data.lines.some((l) => l.refunded_qty > 0);
  const [tab, setTab] = useState<Tab>("change");
  return (
    <div className="grid gap-3">
      <SegmentedControl
        size="lg"
        layout="fill"
        label={t("saleChange.title")}
        value={tab}
        onChange={(v) => setTab(v as Tab)}
      >
        <SegmentedControlItem value="change" label={t("saleChange.tab_change")} icon={<ArrowLeftRight className="size-5" strokeWidth={1.5} aria-hidden />} />
        <SegmentedControlItem value="refund" label={t("saleChange.tab_refund")} icon={<Undo2 className="size-5" strokeWidth={1.5} aria-hidden />} />
      </SegmentedControl>
      {tab === "change"
        ? (hasRefunds ? <Banner status="warning" container="card" elevation="none" title={t("errors.SALE_HAS_REFUNDS")} />
          : <ExchangeTab data={data} isOwner={isOwner} onDone={onDone} />)
        : <RefundTab data={data} onDone={onDone} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Change items
// ---------------------------------------------------------------------------
function ExchangeTab({ data, isOwner, onDone }: { data: SaleChangeData; isOwner: boolean; onDone: () => void }) {
  const names = useNames();
  const t = useT();
  const actions = useActions();
  const router = useRouter();
  const startLines = useMemo<Line[]>(() => {
    const m = new Map<string, Line>();
    for (const l of data.lines) {
      const cur = m.get(l.item_id);
      if (cur) cur.qty += l.quantity;
      else m.set(l.item_id, { itemId: l.item_id, ...nameOf(l, names.variant), price: l.unit_price_cents, qty: l.quantity });
    }
    return [...m.values()];
  }, [data.lines, names.variant]);
  const [lines, setLines] = useState<Line[]>(startLines);
  const [query, setQuery] = useState("");
  const [method, setMethod] = useState<MoneyMethod>("cash");
  const [other, setOther] = useState("");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();

  const oldTotal = data.lines.reduce((n, l) => n + l.total_cents, 0);
  const paid = data.lines.reduce((p, l) => ({ cash: p.cash + l.cash_cents, credit: p.credit + l.credit_cents, other: p.other + l.other_cents }), { cash: 0, credit: 0, other: 0 });
  // Lines being swapped in are priced at today's price (as the database does).
  const itemById = useMemo(() => new Map(data.items.map((i) => [i.id, i])), [data.items]);
  const priceOf = (l: Line) => itemById.get(l.itemId)?.price_cents ?? l.price;
  const newTotal = lines.reduce((n, l) => n + priceOf(l) * l.qty, 0);
  const diff = newTotal - oldTotal;
  const inSale = (id: string) => data.lines.filter((l) => l.item_id === id).reduce((n, l) => n + l.quantity, 0);
  const available = (id: string) => (itemById.get(id)?.quantity ?? 0) + inSale(id);
  const unchanged = lines.length === startLines.length
    && startLines.every((s) => lines.some((l) => l.itemId === s.itemId && l.qty === s.qty)) && diff === 0;
  const needsApproval = diff < 0 && !isOwner;
  const otherOk = method !== "other" || diff === 0 || other.trim().length > 0 || (!!data.lines.find((l) => l.payment_other) && diff < 0);

  const matches = useMemo(() => {
    if (!query.trim()) return [];
    return data.items.filter((i) => matchesSearch(query, [i.name, i.alt_name, searchableName(i.size), searchableName(i.color), i.sku])).slice(0, 12);
  }, [query, data.items]);

  const setQty = (id: string, q: number) =>
    setLines((ls) => q <= 0 ? ls.filter((l) => l.itemId !== id) : ls.map((l) => (l.itemId === id ? { ...l, qty: Math.min(q, available(id)) } : l)));
  const add = (i: StoreItemOption) => {
    setQuery("");
    setLines((ls) => {
      const cur = ls.find((l) => l.itemId === i.id);
      if (cur) return ls.map((l) => (l.itemId === i.id ? { ...l, qty: Math.min(l.qty + 1, available(i.id)) } : l));
      if (available(i.id) < 1) { toast.error(t("saleChange.noStock")); return ls; }
      return [...ls, { itemId: i.id, ...nameOf(i, names.variant), price: i.price_cents, qty: 1 }];
    });
  };

  const back = diff < 0 ? refundSplit(paid, -diff, method) : null;
  const backText = back ? (["cash", "credit", "other"] as MoneyMethod[]).filter((m) => back[m] > 0)
    .map((m) => `${formatMoney(back[m])} ${m === "other" ? (other.trim() || data.lines.find((l) => l.payment_other)?.payment_other || t("payment.other")) : t(`payment.${m}`)}`).join(" + ") : "";

  const submit = () => startTransition(async () => {
    const payload = { saleRef: data.saleRef, lines: lines.map((l) => ({ itemId: l.itemId, quantity: l.qty })), method, otherName: other.trim() || undefined, reason: reason.trim() || undefined };
    const res = needsApproval ? await actions.requestSaleExchange(payload) : await actions.exchangeSale(payload);
    if (!res.ok) { toast.error(res.error); setConfirming(false); return; }
    toast.success(res.message);
    onDone();
    router.refresh();
  });

  if (confirming) {
    return (
      <div className="grid gap-3">
        <div className="grid gap-1 rounded-lg border border-border bg-background p-4 text-center">
          {diff > 0 && <>
            <AlertTriangle className="mx-auto size-5 text-brand-olive" strokeWidth={1.5} aria-hidden />
            <div className="text-sm text-muted-foreground">{t("saleChange.collectTitle")}</div>
            <div className="text-3xl font-semibold tabular-nums">{formatMoney(diff)}</div>
            <div className="text-sm">{t("saleChange.collectBody", { method: method === "other" ? other.trim() : t(`payment.${method}`) })}</div>
          </>}
          {diff < 0 && !needsApproval && <>
            <div className="text-sm text-muted-foreground">{t("saleChange.giveBackTitle")}</div>
            <div className="text-3xl font-semibold tabular-nums">{formatMoney(-diff)}</div>
            <div className="text-sm tabular-nums">{backText}</div>
          </>}
          {diff < 0 && needsApproval && <div className="text-sm tabular-nums">{t("saleChange.approvalBody", { amount: formatMoney(-diff) })}</div>}
          {diff === 0 && <div className="text-sm">{t("saleChange.sameTotal")}</div>}
        </div>
        <div className="grid grid-cols-2 gap-2" aria-busy={pending || undefined}>
          <Button size="lg" variant="outline" onClick={() => setConfirming(false)} disabled={pending}>{t("common.back")}</Button>
          <Button size="lg" onClick={submit} disabled={pending}>
            {pending ? spinnerIcon : null}
            {needsApproval ? t("saleChange.sendRequest") : diff > 0 ? t("saleChange.collectedSave") : diff < 0 ? t("saleChange.gaveBackSave") : t("saleChange.save")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-3">
      <ul className="grid divide-y divide-border rounded-lg border border-border">
        {lines.length === 0 && <li className="p-3 text-center text-sm text-muted-foreground">{t("saleChange.empty")}</li>}
        {lines.map((l) => (
          <li key={l.itemId} className="flex items-center gap-2 p-2">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium break-words"><bdi>{l.name}</bdi>{l.variant && <span className="text-muted-foreground"> ({l.variant})</span>}</div>
              <div className="text-sm text-muted-foreground tabular-nums">{formatMoney(priceOf(l))}</div>
            </div>
            <Button size="icon" variant="outline" onClick={() => setQty(l.itemId, l.qty - 1)} aria-label={t("saleChange.less")}><Minus className="size-5" strokeWidth={1.5} aria-hidden /></Button>
            <span className="w-8 text-center tabular-nums">{l.qty}</span>
            <Button size="icon" variant="outline" onClick={() => setQty(l.itemId, l.qty + 1)} disabled={l.qty >= available(l.itemId)} aria-label={t("saleChange.more")}><Plus className="size-5" strokeWidth={1.5} aria-hidden /></Button>
            <Button size="icon" variant="ghost" onClick={() => setQty(l.itemId, 0)} aria-label={t("saleChange.remove")}><Trash2 className="size-5" strokeWidth={1.5} aria-hidden /></Button>
          </li>
        ))}
      </ul>

      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} aria-hidden />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("saleChange.addPlaceholder")} className="ps-10" />
        {matches.length > 0 && (
          <ul className="absolute inset-x-0 top-full z-10 mt-1 max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-popover">
            {matches.map((i) => {
              const n = nameOf(i, names.variant);
              const left = available(i.id) - (lines.find((l) => l.itemId === i.id)?.qty ?? 0);
              return (
                <li key={i.id}>
                  <button type="button" onClick={() => add(i)} disabled={left < 1}
                    className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-start text-sm outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50">
                    <span className="min-w-0 flex-1 break-words"><bdi>{n.name}</bdi>{n.variant && <span className="text-muted-foreground"> ({n.variant})</span>}</span>
                    <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{t("saleChange.inStock", { count: left })}</span>
                    <span className="shrink-0 tabular-nums">{formatMoney(i.price_cents)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="grid gap-1 rounded-lg border border-border bg-background p-3 text-sm">
        <div className="flex justify-between"><span>{t("saleChange.was")}</span><span className="tabular-nums">{formatMoney(oldTotal)}</span></div>
        <div className="flex justify-between font-medium"><span>{t("saleChange.now")}</span><span className="tabular-nums">{formatMoney(newTotal)}</span></div>
        {diff !== 0 && (
          <div className={cn("flex justify-between font-semibold", diff > 0 && "text-brand-olive")}>
            <span>{diff > 0 ? t("saleChange.customerPays") : t("saleChange.customerGetsBack")}</span>
            <span className="tabular-nums">{formatMoney(Math.abs(diff))}</span>
          </div>
        )}
      </div>

      {diff > 0 && (
        <div className="grid gap-1.5">
          <label className="text-sm font-medium" htmlFor="xchg-method">{t("saleChange.payDiffWith")}</label>
          <MethodPicker id="xchg-method" method={method} setMethod={setMethod} other={other} setOther={setOther} />
        </div>
      )}
      {diff < 0 && !needsApproval && (
        <div className="grid gap-1.5">
          <label className="text-sm font-medium" htmlFor="xchg-method">{t("saleChange.giveBackWith")}</label>
          <MethodPicker id="xchg-method" method={method} setMethod={setMethod} other={other} setOther={setOther} />
        </div>
      )}
      {needsApproval && (
        <Banner status="warning" container="card" elevation="none" collapsible={false} title={t("saleChange.needsApproval")}>
          <div className="grid gap-2">
            <MethodPicker id="xchg-method" method={method} setMethod={setMethod} other={other} setOther={setOther} />
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder={t("saleChange.reasonPlaceholder")} />
          </div>
        </Banner>
      )}

      <Button size="lg" disabled={unchanged || lines.length === 0 || !otherOk} onClick={() => setConfirming(true)}>
        {t("saleChange.continue")}
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Refund
// ---------------------------------------------------------------------------
function RefundTab({ data, onDone }: { data: SaleChangeData; onDone: () => void }) {
  const names = useNames();
  const t = useT();
  const actions = useActions();
  const router = useRouter();
  const paidBy: MoneyMethod = (() => {
    const s = data.lines.reduce((p, l) => ({ cash: p.cash + l.cash_cents, credit: p.credit + l.credit_cents, other: p.other + l.other_cents }), { cash: 0, credit: 0, other: 0 });
    return s.credit >= s.cash && s.credit >= s.other ? "credit" : s.other > s.cash ? "other" : "cash";
  })();
  const [qty, setQty] = useState<Record<string, number>>({});
  const [method, setMethod] = useState<MoneyMethod>(paidBy);
  const [other, setOther] = useState(data.lines.find((l) => l.payment_other)?.payment_other ?? "");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();

  const left = (id: string) => { const l = data.lines.find((x) => x.id === id)!; return l.quantity - l.refunded_qty; };
  const amount = data.lines.reduce((n, l) => n + (qty[l.id] ?? 0) * l.unit_price_cents, 0);
  const picked = Object.entries(qty).filter(([, q]) => q > 0);
  const allRefunded = data.lines.every((l) => l.quantity - l.refunded_qty <= 0);

  const submit = () => startTransition(async () => {
    const res = await actions.refundSale({
      saleRef: data.saleRef, lines: picked.map(([saleId, quantity]) => ({ saleId, quantity })),
      method, otherName: other.trim() || undefined, reason: reason.trim() || undefined,
    });
    if (!res.ok) { toast.error(res.error); setConfirming(false); return; }
    toast.success(res.message);
    onDone();
    router.refresh();
  });

  if (allRefunded) return <p className="py-4 text-center text-sm text-muted-foreground">{t("saleChange.allRefunded")}</p>;

  if (confirming) {
    return (
      <div className="grid gap-3">
        <div className="grid gap-1 rounded-lg border border-border bg-background p-4 text-center">
          <div className="text-sm text-muted-foreground">{t("saleChange.giveBackTitle")}</div>
          <div className="text-3xl font-semibold tabular-nums">{formatMoney(amount)}</div>
          <div className="text-sm">{method === "other" ? other.trim() : t(`payment.${method}`)}</div>
          <div className="text-sm text-muted-foreground">{t("saleChange.backToStock")}</div>
        </div>
        <div className="grid grid-cols-2 gap-2" aria-busy={pending || undefined}>
          <Button size="lg" variant="outline" onClick={() => setConfirming(false)} disabled={pending}>{t("common.back")}</Button>
          <Button size="lg" onClick={submit} disabled={pending}>
            {pending ? spinnerIcon : null}
            {t("saleChange.refundNow")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-3">
      <ul className="grid divide-y divide-border rounded-lg border border-border">
        {data.lines.map((l) => {
          const n = nameOf(l, names.variant);
          const max = left(l.id);
          const q = qty[l.id] ?? 0;
          return (
            <li key={l.id} className={cn("flex items-center gap-2 p-2", max <= 0 && "opacity-50")}>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium break-words"><bdi>{n.name}</bdi>{n.variant && <span className="text-muted-foreground"> ({n.variant})</span>}</div>
                <div className="text-sm text-muted-foreground tabular-nums">
                  {formatMoney(l.unit_price_cents)} · {t("saleChange.soldQty", { count: l.quantity })}
                  {l.refunded_qty > 0 && ` · ${t("saleChange.refundedQty", { count: l.refunded_qty })}`}
                </div>
              </div>
              <Button size="icon" variant="outline" disabled={q <= 0} onClick={() => setQty((s) => ({ ...s, [l.id]: q - 1 }))} aria-label={t("saleChange.less")}><Minus className="size-5" strokeWidth={1.5} aria-hidden /></Button>
              <span className="w-8 text-center tabular-nums">{q}</span>
              <Button size="icon" variant="outline" disabled={q >= max} onClick={() => setQty((s) => ({ ...s, [l.id]: q + 1 }))} aria-label={t("saleChange.more")}><Plus className="size-5" strokeWidth={1.5} aria-hidden /></Button>
            </li>
          );
        })}
      </ul>
      <div className="flex justify-between rounded-lg border border-border bg-background p-3 text-sm font-semibold">
        <span>{t("saleChange.refundAmount")}</span><span className="tabular-nums">{formatMoney(amount)}</span>
      </div>
      <div className="grid gap-1.5">
        <label className="text-sm font-medium" htmlFor="refund-method">{t("saleChange.giveBackWith")}</label>
        <MethodPicker id="refund-method" method={method} setMethod={setMethod} other={other} setOther={setOther} />
      </div>
      <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder={t("saleChange.refundReasonPlaceholder")} />
      <Button size="lg" disabled={picked.length === 0 || (method === "other" && !other.trim())} onClick={() => setConfirming(true)}>
        {t("saleChange.continue")}
      </Button>
    </div>
  );
}
