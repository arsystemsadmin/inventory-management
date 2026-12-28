"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Link2, MessageCircle, QrCode, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import type { InviteRow } from "@/app/actions/invites";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney, parseMoneyToCents } from "@/lib/format";
import { useT } from "@/i18n/client";

const inviteUrl = (token: string) => `${window.location.origin}/join/${token}`;

function QrImage({ text, size = 220 }: { text: string; size?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    import("qrcode").then((QR) => QR.toDataURL(text, { width: size, margin: 1 })).then((u) => { if (!cancelled) setSrc(u); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [text, size]);
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} width={size} height={size} alt="QR" className="rounded-lg border bg-white p-1.5" /> : <div style={{ width: size, height: size }} className="rounded-lg bg-muted" />;
}

/** Link + QR + share buttons for one invite. */
function InviteShare({ invite, businessName }: { invite: InviteRow; businessName: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const url = inviteUrl(invite.token);
  const text = encodeURIComponent(t("invites.shareText", { business: businessName, url }));
  return (
    <div className="grid justify-items-center gap-3">
      <QrImage text={url} />
      <p className="text-center text-xs text-muted-foreground">{t("invites.scanToJoin")}</p>
      <Input readOnly dir="ltr" value={url} onFocus={(e) => e.currentTarget.select()} className="text-start text-xs" />
      <div className="grid w-full grid-cols-2 gap-2">
        {/* WhatsApp keeps its brand green through the Button custom-color path. */}
        <Button asChild size="lg" className="bg-[#25D366] text-white hover:bg-[#1ebe5b]">
          <a href={`https://wa.me/?text=${text}`} target="_blank" rel="noreferrer"><MessageCircle className="size-5" strokeWidth={1.5} /> WhatsApp</a>
        </Button>
        <Button size="lg" variant="outline" onClick={async () => {
          try { await navigator.clipboard.writeText(url); setCopied(true); } catch { toast.error(t("receipts.copyFailed")); }
        }}>
          {copied ? <Check className="size-5" strokeWidth={1.5} /> : <Copy className="size-5" strokeWidth={1.5} />} {copied ? t("receipts.copied") : t("receipts.copyLink")}
        </Button>
      </div>
    </div>
  );
}

export function InvitePanel({ invites, stores, businessName }: {
  invites: InviteRow[]; stores: { id: string; name: string }[]; businessName: string;
}) {
  const t = useT();
  const actions = useActions();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<InviteRow | null>(null);
  const [showing, setShowing] = useState<InviteRow | null>(null);
  const [storeIds, setStoreIds] = useState<string[]>([]);
  const [rate, setRate] = useState("");
  const [pending, startTransition] = useTransition();
  const active = invites.filter((i) => !i.revoked_at && Date.parse(i.expires_at) > Date.now() && i.uses < i.max_uses);
  const storeName = new Map(stores.map((s) => [s.id, s.name]));

  const start = () => { setCreated(null); setStoreIds(stores.length === 1 ? [stores[0].id] : []); setRate(""); setOpen(true); };
  const create = () => startTransition(async () => {
    const cents = parseMoneyToCents(rate || "0");
    if (!Number.isFinite(cents) || cents < 0) { toast.error(t("invites.invalid")); return; }
    const res = await actions.createInvite({ storeIds, hourlyRateCents: cents });
    if (!res.ok) { toast.error(res.error); return; }
    setCreated(res.data!);
    router.refresh();
  });
  const revoke = (id: string) => startTransition(async () => {
    const res = await actions.revokeInvite(id);
    if (res.ok) { toast.success(res.message); router.refresh(); } else toast.error(res.error);
  });

  return (
    <>
      <Button size="lg" onClick={start}><Link2 strokeWidth={1.5} /> {t("invites.button")}</Button>

      {active.length > 0 && (
        <div className="basis-full rounded-lg border bg-card">
          <p className="px-4 pt-3 text-sm font-medium">{t("invites.activeTitle")}</p>
          <ul className="divide-y">
            {active.map((i) => (
              <li key={i.id} className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-2 text-sm">
                <span className="min-w-0 flex-1 text-muted-foreground">
                  {i.store_ids.length
                    ? i.store_ids.map((id) => storeName.get(id)).filter(Boolean).map((name, n) => (
                      <span key={n}>{n > 0 && ", "}<bdi>{name}</bdi></span>
                    ))
                    : t("invites.noStores")}
                  {" · "}<span className="tabular-nums">{t("invites.uses", { uses: i.uses, max: i.max_uses })}</span>
                  {i.hourly_rate_cents ? <span className="tabular-nums">{` · ${formatMoney(i.hourly_rate_cents)}/h`}</span> : ""}
                </span>
                <Button size="sm" variant="outline" onClick={() => setShowing(i)}><QrCode className="size-5" strokeWidth={1.5} /> {t("invites.show")}</Button>
                <Button size="sm" variant="ghost" className="text-destructive" disabled={pending} onClick={() => revoke(i.id)}>
                  <Trash2 className="size-5" strokeWidth={1.5} /> {t("invites.revoke")}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("invites.title")}</DialogTitle>
            <DialogDescription>{created ? t("invites.readyBody") : t("invites.body")}</DialogDescription>
          </DialogHeader>
          {created ? (
            <InviteShare invite={created} businessName={businessName} />
          ) : (
            <div className="grid gap-4">
              <div className="grid gap-1">
                <Label>{t("invites.stores")}</Label>
                {stores.map((s) => (
                  <label key={s.id} className="flex min-h-11 items-center gap-3 rounded-md px-2 text-sm transition-colors hover:bg-muted">
                    <Checkbox checked={storeIds.includes(s.id)}
                      onCheckedChange={(v) => setStoreIds((ids) => (v === true ? [...ids, s.id] : ids.filter((x) => x !== s.id)))} />
                    <bdi>{s.name}</bdi>
                  </label>
                ))}
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="inv-rate">{t("invites.rate")}</Label>
                <Input id="inv-rate" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" dir="ltr" placeholder="0" value={rate} onChange={(e) => setRate(e.target.value)} className="text-start tabular-nums" />
                <p className="text-xs text-muted-foreground">{t("invites.rateHelp")}</p>
              </div>
              <Button size="lg" disabled={pending} onClick={create} className="w-full">{t("invites.create")}</Button>
              <p className="text-xs text-muted-foreground">{t("invites.validity")}</p>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!showing} onOpenChange={(o) => !o && setShowing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("invites.title")}</DialogTitle>
            <DialogDescription>{t("invites.readyBody")}</DialogDescription>
          </DialogHeader>
          {showing && <InviteShare invite={showing} businessName={businessName} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
