import { notFound } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadReceiptSettings } from "@/lib/receipts/issue";
import type { ReceiptRow } from "@/lib/receipts/types";
import { getI18n } from "@/i18n/create";
import { dirOf, localeOf } from "@/i18n/settings";
import { formatMoney, variantLabel } from "@/lib/format";
import { PrintButton } from "./print-button";

export const metadata = { title: "Receipt · Binventory", robots: { index: false, follow: false } };

/** Public sales slip (link sent to the customer). The token is unguessable; nothing else is shown. */
export default async function ReceiptSlipPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f]{32}$/.test(token)) notFound();
  const admin = await createAdminClient();
  if (!admin) notFound();
  const { data } = await admin.from("receipts").select("*").eq("public_token", token).maybeSingle();
  const receipt = data as ReceiptRow | null;
  if (!receipt || receipt.status !== "issued" || receipt.provider !== "builtin") notFound();

  const [settings, { data: biz }, { data: store }, { data: lines }] = await Promise.all([
    loadReceiptSettings(admin, receipt.business_id),
    admin.from("businesses").select("name").eq("id", receipt.business_id).maybeSingle(),
    receipt.store_id ? admin.from("stores").select("name, address").eq("id", receipt.store_id).maybeSingle() : Promise.resolve({ data: null }),
    admin.from("sales").select("item_name, size, color, quantity, unit_price_cents, total_cents, payment_method, payment_other, cash_cents, credit_cents, other_cents, created_at")
      .eq("business_id", receipt.business_id).or(`id.eq.${receipt.sale_ref},cart_id.eq.${receipt.sale_ref}`).is("voided_at", null),
  ]);
  const lang = settings?.lang ?? "he";
  const t = getI18n(lang).t;
  const d = settings?.details ?? {};
  const rows = lines ?? [];
  const total = rows.reduce((n, l) => n + l.total_cents, 0);
  const sum = (k: "cash_cents" | "credit_cents" | "other_cents") => rows.reduce((n, l) => n + (l[k] ?? 0), 0);
  const paid = [
    sum("cash_cents") ? `${t("payment.cash")} ${formatMoney(sum("cash_cents"))}` : null,
    sum("credit_cents") ? `${t("payment.credit")} ${formatMoney(sum("credit_cents"))}` : null,
    sum("other_cents") ? `${rows.find((l) => l.payment_other)?.payment_other ?? t("payment.other")} ${formatMoney(sum("other_cents"))}` : null,
  ].filter(Boolean).join(" · ");
  const date = new Date(rows[0]?.created_at ?? receipt.created_at).toLocaleString(localeOf(lang), { dateStyle: "medium", timeStyle: "short", hourCycle: "h23", timeZone: "Asia/Jerusalem" });
  if (!rows.length) notFound();

  return (
    <main dir={dirOf(lang)} lang={lang} className="min-h-dvh bg-muted/40 px-4 py-8 print:bg-white print:p-0">
      <div className="mx-auto max-w-md rounded-xl border bg-white p-6 shadow-sm print:border-0 print:shadow-none">
        <div className="text-center">
          <h1 className="text-xl font-semibold"><bdi>{d.legal_name || biz?.name}</bdi></h1>
          {(d.tax_id || d.address || d.phone) && (
            <p className="mt-1 text-sm text-muted-foreground">
              {[d.tax_id, d.address, d.phone].filter(Boolean).map((x, i) => <span key={i}>{i ? " · " : ""}<bdi>{x}</bdi></span>)}
            </p>
          )}
          {store?.name && <p className="text-sm text-muted-foreground"><bdi>{store.name}</bdi></p>}
        </div>
        <div className="mt-5 flex items-baseline justify-between border-b pb-2 text-sm">
          <span className="font-medium">{t("receipts.slipTitle")} · {t("receipts.slipNumber", { number: receipt.number })}</span>
          <span className="text-muted-foreground">{date}</span>
        </div>
        <ul className="divide-y text-sm">
          {rows.map((l, i) => {
            const v = variantLabel(l.size, l.color, lang);
            return (
              <li key={i} className="flex justify-between gap-3 py-2">
                <span className="min-w-0"><bdi>{l.item_name}</bdi>{v ? <span className="text-muted-foreground"> (<bdi>{v}</bdi>)</span> : null}
                  {l.quantity > 1 && <span className="text-muted-foreground"> · {l.quantity} × {formatMoney(l.unit_price_cents)}</span>}
                </span>
                <span className="tabular-nums">{formatMoney(l.total_cents)}</span>
              </li>
            );
          })}
        </ul>
        <div className="flex justify-between border-t pt-3 text-lg font-semibold">
          <span>{t("receipts.slipTotal")}</span><span className="tabular-nums">{formatMoney(total)}</span>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{t("receipts.slipPaid")}: {paid}</p>
        {d.footer && <p className="mt-4 whitespace-pre-line text-center text-sm">{d.footer}</p>}
        <p className="mt-4 text-center text-xs text-muted-foreground">{t("receipts.slipNotTax")}</p>
        <div className="mt-4 text-center print:hidden"><PrintButton label={t("receipts.print")} /></div>
      </div>
    </main>
  );
}
