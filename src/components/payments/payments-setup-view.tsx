"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { ArrowLeft, Check, Copy, Eye, EyeOff, FileUp, Mail, Nfc, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { LocalTime } from "@/components/local-time";
import { useActions } from "@/lib/actions-context";
import type { PaymentTerminal, ProviderId } from "@/lib/payments/types";
import { AddTerminalDialog } from "./add-terminal-dialog";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";

export type Connection = { id: string; provider: ProviderId; status: string; webhook_secret: string; created_at: string };
type StoreOpt = { id: string; name: string };

const REAL: { id: ProviderId; name: string }[] = [
  { id: "nayax", name: "Nayax" },
  { id: "tranzila", name: "Tranzila" },
  { id: "grow", name: "Grow · Bit" },
];

/** Connect payment providers and manage card terminals (owners). */
export function PaymentsSetupView({ connections, terminals, stores, simulator, webhookBase, demo = false, notMigrated = false }: {
  connections: Connection[]; terminals: PaymentTerminal[]; stores: StoreOpt[]; simulator: boolean; webhookBase: string;
  demo?: boolean; notMigrated?: boolean;
}) {
  const t = useT();
  const actions = useActions();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>) => start(async () => {
    const r = await fn();
    if (r.ok) { if (r.message) toast.success(r.message); } else toast.error(r.error);
  });
  const sim = connections.find((c) => c.provider === "simulator");

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-4">
      <Link href="/settings" className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4 rtl:rotate-180" /> {t("nav.settings")}
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">{t("payments.setupTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("payments.setupIntro")}</p>
      </div>
      {!demo && !notMigrated && <QuickAdd stores={stores} terminals={terminals} />}
      {(demo || notMigrated) && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{demo ? t("payments.notInDemo") : t("payments.notMigrated")}</p>
      )}

      {!demo && (
        <Link href="/sales/import" className="flex items-center gap-3 rounded-xl border px-3 py-3 hover:bg-muted/50">
          <span className="grid size-9 place-items-center rounded-lg bg-muted"><FileUp className="size-4" /></span>
          <span className="grid">
            <span className="font-medium">{t("cardImport.title")}</span>
            <span className="text-xs text-muted-foreground">{t("cardImport.formats")}</span>
          </span>
        </Link>
      )}

      <Card>
        <CardHeader><CardTitle className="text-base">{t("payments.providers")}</CardTitle></CardHeader>
        <CardContent className="grid gap-2">
          {REAL.map((p) => (
            <div key={p.id} className="flex items-center gap-3 rounded-lg border px-3 py-2.5">
              <span className="grid size-9 place-items-center rounded-lg bg-muted"><Nfc className="size-4" /></span>
              <span className="flex-1 font-medium">{p.name}</span>
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{t("payments.comingSoon")}</span>
              <Button size="sm" variant="ghost" asChild>
                <a href={`mailto:info@arsystems.dev?subject=${encodeURIComponent(`Connect ${p.name} to Binventory`)}`}><Mail /> {t("payments.askUs")}</a>
              </Button>
            </div>
          ))}
          {simulator && (
            <div className="flex items-center gap-3 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2.5">
              <span className="grid size-9 place-items-center rounded-lg bg-violet-600 text-white"><Nfc className="size-4" /></span>
              <span className="grid flex-1">
                <span className="font-medium">{t("payments.simulator")}</span>
                <span className="text-xs text-violet-800">{t("payments.simulatorNote")}</span>
              </span>
              {sim ? <span className="inline-flex items-center gap-1 text-sm font-medium text-emerald-700"><Check className="size-4" /> {t("payments.connectedTag")}</span>
                : <Button size="sm" disabled={pending || notMigrated} onClick={() => run(() => actions.connectProvider("simulator"))}>{t("payments.connect")}</Button>}
            </div>
          )}
        </CardContent>
      </Card>

      {connections.map((c) => (
        <ConnectionCard key={c.id} conn={c} terminals={terminals.filter((x) => x.connection_id === c.id)} stores={stores}
          webhookUrl={`${webhookBase}/${c.provider}/${c.id}`} />
      ))}
    </div>
  );
}

function ConnectionCard({ conn, terminals, stores, webhookUrl }: { conn: Connection; terminals: PaymentTerminal[]; stores: StoreOpt[]; webhookUrl: string }) {
  const t = useT();
  const actions = useActions();
  const [pending, start] = useTransition();
  const [name, setName] = useState("");
  const [storeId, setStoreId] = useState(stores[0]?.id ?? "");
  const [deviceId, setDeviceId] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const isSim = conn.provider === "simulator";
  const run = (fn: () => Promise<{ ok: boolean; error?: string; message?: string }>, after?: () => void) => start(async () => {
    const r = await fn();
    if (r.ok) { if (r.message) toast.success(r.message); after?.(); } else toast.error(r.error);
  });
  const copy = (v: string) => { void navigator.clipboard?.writeText(v); toast.success(t("payments.copied")); };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2 text-base">
          <span>{isSim ? t("payments.simulator") : conn.provider}</span>
          {isSim && terminals.length > 0 && (
            <Button size="sm" variant="outline" asChild><Link href={`/settings/payments/simulator?terminal=${terminals[0].id}`}>{t("payments.openSimulator")}</Link></Button>
          )}
        </CardTitle>
        <CardDescription>{t("payments.terminalsNote")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {terminals.length === 0 ? <p className="text-sm text-muted-foreground">{t("payments.noTerminals")}</p> : (
          <ul className="divide-y rounded-lg border">
            {terminals.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                <span className="grid min-w-0 flex-1">
                  <span className={cn("font-medium", !x.active && "text-muted-foreground line-through")}>{x.name}</span>
                  <span className="text-xs text-muted-foreground">
                    <span dir="ltr">{x.external_id}</span> · {x.last_seen_at ? <>{t("payments.lastSeen")} <LocalTime iso={x.last_seen_at} /></> : t("payments.neverSeen")}
                  </span>
                </span>
                <NativeSelect value={x.store_id ?? ""} disabled={pending} className="h-9 w-auto min-w-36"
                  onChange={(e) => run(() => actions.updateTerminal({ id: x.id, storeId: e.target.value || null }))} aria-label={t("dashboard.store")}>
                  <option value="">{t("payments.noStore")}</option>
                  {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </NativeSelect>
                <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => actions.updateTerminal({ id: x.id, active: !x.active }))}>
                  {x.active ? t("payments.pause") : t("payments.resume")}
                </Button>
                <Button size="icon" variant="ghost" disabled={pending} aria-label={t("payments.removeTerminal")}
                  onClick={() => { if (window.confirm(t("payments.removeConfirm", { name: x.name }))) run(() => actions.removeTerminal(x.id)); }}><Trash2 /></Button>
              </li>
            ))}
          </ul>
        )}
        <div className="grid gap-2 rounded-lg bg-muted/50 p-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("payments.terminalName")} maxLength={100} />
          {!isSim && <Input value={deviceId} onChange={(e) => setDeviceId(e.target.value)} placeholder={t("payments.deviceId")} dir="ltr" />}
          <NativeSelect value={storeId} onChange={(e) => setStoreId(e.target.value)} aria-label={t("dashboard.store")} className="sm:w-44">
            {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </NativeSelect>
          <Button disabled={pending || !name.trim()} onClick={() => run(
            () => actions.addTerminal({ connectionId: conn.id, name, storeId: storeId || null, externalId: deviceId || undefined }),
            () => { setName(""); setDeviceId(""); })}>
            <Plus /> {t("payments.addTerminal")}
          </Button>
        </div>
        {!isSim && (
          <div className="grid gap-1.5 text-xs">
            <span className="font-medium">{t("payments.webhook")}</span>
            <div className="flex items-center gap-2"><code dir="ltr" className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1">{webhookUrl}</code>
              <Button size="icon" variant="ghost" onClick={() => copy(webhookUrl)} aria-label={t("payments.copy")}><Copy /></Button></div>
            <div className="flex items-center gap-2"><code dir="ltr" className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1">{showSecret ? conn.webhook_secret : "••••••••••••••••"}</code>
              <Button size="icon" variant="ghost" onClick={() => setShowSecret((v) => !v)} aria-label={t("payments.reveal")}>{showSecret ? <EyeOff /> : <Eye />}</Button>
              <Button size="icon" variant="ghost" onClick={() => copy(conn.webhook_secret)} aria-label={t("payments.copy")}><Copy /></Button></div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** The fast path: pick a store, then the same short sheet as in onboarding. */
function QuickAdd({ stores, terminals }: { stores: StoreOpt[]; terminals: PaymentTerminal[] }) {
  const t = useT();
  const [store, setStore] = useState<StoreOpt | null>(null);
  const without = stores.filter((s) => !terminals.some((x) => x.store_id === s.id));
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-2">
        {(without.length ? without : stores).map((s) => (
          <button key={s.id} type="button" onClick={() => setStore(s)}
            className="flex items-center gap-3 rounded-xl border border-dashed px-3 py-3 text-start hover:bg-muted/50">
            <span className="grid size-9 place-items-center rounded-lg bg-emerald-50 text-emerald-700"><Plus className="size-5" /></span>
            <span className="grid min-w-0"><span className="font-medium">{t("payments.wizardTitle")}</span>
              <span className="truncate text-xs text-muted-foreground">{s.name}</span></span>
          </button>
        ))}
      </div>
      {store && <AddTerminalDialog open onClose={() => setStore(null)} storeId={store.id} storeName={store.name} />}
    </>
  );
}
