"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, ChevronRight, Mail, Nfc } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActions } from "@/lib/actions-context";
import type { ProviderId } from "@/lib/payments/types";
import { useTerminals } from "@/lib/payments/use-terminals";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";

const PROVIDERS: { id: ProviderId; name: string; sub: string }[] = [
  { id: "nayax", name: "Nayax", sub: "VPOS, Onyx, UNO…" },
  { id: "tranzila", name: "Tranzila", sub: "" },
  { id: "grow", name: "Grow · Bit", sub: "" },
];

/**
 * The whole "take cards at this store" setup in one short sheet:
 * pick how you take cards → name the terminal (pre-filled) → ready.
 * Connecting the provider happens behind the scenes.
 */
export function AddTerminalDialog({ open, onClose, storeId, storeName }: {
  open: boolean; onClose: () => void; storeId: string; storeName: string;
}) {
  const t = useT();
  const actions = useActions();
  const router = useRouter();
  const [opts, setOpts] = useState<{ simulator: boolean; ready: boolean } | null>(null);
  const [step, setStep] = useState<"provider" | "name" | "ready">("provider");
  const [provider, setProvider] = useState<ProviderId | null>(null);
  const [name, setName] = useState("");
  const [terminalId, setTerminalId] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!open) return;
    setStep("provider"); setProvider(null); setTerminalId(null);
    setName(t("payments.defaultName", { store: storeName }));
    void actions.getPaymentOptions().then((r) => setOpts(r.ok && r.data ? r.data : { simulator: false, ready: false }));
  }, [open, storeName, actions, t]);

  const save = () => start(async () => {
    if (!provider) return;
    const r = await actions.quickAddTerminal({ provider, storeId, name });
    if (!r.ok) { toast.error(r.error); return; }
    setTerminalId(r.data!.terminalId);
    setStep("ready");
    router.refresh();
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {step === "ready" ? (
          <div className="grid place-items-center gap-3 py-4 text-center">
            <CheckCircle2 className="size-12 text-primary" />
            <DialogTitle>{t("payments.readyTitle")}</DialogTitle>
            <DialogDescription>{t("payments.readyNote", { store: storeName })}</DialogDescription>
            <div className="grid w-full gap-2">
              {provider === "simulator" && terminalId && (
                <Button size="lg" variant="outline" asChild>
                  <Link href={`/settings/payments/simulator?terminal=${terminalId}`}>{t("payments.tryIt")}</Link>
                </Button>
              )}
              <Button size="lg" onClick={onClose}>{t("payments.done")}</Button>
            </div>
          </div>
        ) : step === "name" ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("payments.wizardName")}</DialogTitle>
              <DialogDescription>{t("payments.wizardNameNote")}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-1.5">
              <Label htmlFor="term-name">{t("payments.terminalName")}</Label>
              <Input id="term-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" onClick={() => setStep("provider")}>{t("common.back")}</Button>
              <Button disabled={pending || !name.trim()} onClick={save}>{t("payments.wizardSave")}</Button>
            </div>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t("payments.wizardTitle")}</DialogTitle>
              <DialogDescription>{t("payments.wizardHow")}</DialogDescription>
            </DialogHeader>
            {opts && !opts.ready ? (
              <p className="rounded-lg border border-brand-yellow/70 bg-brand-pale p-3 text-sm text-brand-olive">{t("payments.notMigrated")}</p>
            ) : (
              <div className="grid gap-2">
                {opts?.simulator && (
                  <button type="button" onClick={() => { setProvider("simulator"); setStep("name"); }}
                    className="flex items-center gap-3 rounded-xl border border-violet-300 bg-violet-50 px-3 py-3 text-start hover:bg-violet-100">
                    <span className="grid size-10 place-items-center rounded-lg bg-violet-600 text-white"><Nfc className="size-5" /></span>
                    <span className="grid flex-1"><span className="font-semibold">{t("payments.simulator")}</span>
                      <span className="text-xs text-violet-800">{t("payments.simulatorNote")}</span></span>
                    <ChevronRight className="size-5 text-violet-700 rtl:rotate-180" />
                  </button>
                )}
                {PROVIDERS.map((p) => (
                  <div key={p.id} className={cn("flex items-center gap-3 rounded-xl border px-3 py-3")}>
                    <span className="grid size-10 place-items-center rounded-lg bg-muted"><Nfc className="size-5" /></span>
                    <span className="grid flex-1"><span className="font-semibold">{p.name}</span>
                      <span className="text-xs text-muted-foreground">{p.sub ? `${p.sub} · ` : ""}{t("payments.comingSoon")}</span></span>
                    <Button size="sm" variant="ghost" asChild>
                      <a href={`mailto:info@arsystems.dev?subject=${encodeURIComponent(`Connect ${p.name} to Binventory`)}`}><Mail /> {t("payments.askUs")}</a>
                    </Button>
                  </div>
                ))}
                <Button variant="ghost" onClick={onClose}>{t("payments.skip")}</Button>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * "Accept cards at this store" prompt with the sheet behind it. Owners only;
 * hidden once the store has a terminal, and where card terminals aren't set up.
 */
export function AcceptCardsPrompt({ storeId, storeName, compact = false }: { storeId: string; storeName: string; compact?: boolean }) {
  const t = useT();
  const actions = useActions();
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const terminals = useTerminals(storeId);
  useEffect(() => {
    let live = true;
    void actions.getPaymentOptions().then((r) => { if (live) setReady(!!(r.ok && r.data?.ready)); });
    return () => { live = false; };
  }, [actions]);
  if (!ready || terminals.length > 0) return open ? <AddTerminalDialog open onClose={() => setOpen(false)} storeId={storeId} storeName={storeName} /> : null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className={cn("flex w-full items-center gap-3 rounded-xl border border-dashed px-3 text-start hover:bg-muted/50", compact ? "py-2.5" : "py-3")}>
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-mint text-primary"><Nfc className="size-5" /></span>
        <span className="grid min-w-0 flex-1">
          <span className="font-medium">{t("payments.acceptHere")}</span>
          <span className="text-xs text-muted-foreground">{t("payments.acceptHereNote")}</span>
        </span>
        <ChevronRight className="size-5 shrink-0 text-muted-foreground rtl:rotate-180" />
      </button>
      <AddTerminalDialog open={open} onClose={() => setOpen(false)} storeId={storeId} storeName={storeName} />
    </>
  );
}
