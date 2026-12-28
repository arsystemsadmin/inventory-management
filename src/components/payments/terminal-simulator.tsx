"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowLeft, Check, Nfc, RotateCcw, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { LocalTime } from "@/components/local-time";
import { simCharge, simRefund, simRespond, simState } from "@/app/actions/payment-simulator";
import { formatMoney, parseMoneyToCents } from "@/lib/format";
import { cn } from "@/lib/utils";

type State = Awaited<ReturnType<typeof simState>>;

/**
 * A pretend card terminal (test site only, English): it shows the amount a
 * Binventory sale sent it, lets you approve or decline the "card", charge an
 * amount directly (→ unmatched payment) and refund. Messages are signed and
 * processed exactly like a real provider's.
 */
export function TerminalSimulator({ terminals, initial }: { terminals: { id: string; name: string; externalId: string }[]; initial: string }) {
  const [terminalId, setTerminalId] = useState(initial);
  const [state, setState] = useState<State | null>(null);
  const [amount, setAmount] = useState("");
  const [pending, start] = useTransition();

  const refresh = useCallback(async () => {
    if (!terminalId) return;
    setState(await simState(terminalId));
  }, [terminalId]);
  useEffect(() => {
    void refresh();
    const id = setInterval(refresh, 1500);
    return () => clearInterval(id);
  }, [refresh]);

  const act = (fn: () => Promise<{ ok: boolean; error?: string; status?: string }>, done: string) => start(async () => {
    const r = await fn();
    if (r.ok) toast.success(`${done}${r.status ? ` (${r.status})` : ""}`); else toast.error(r.error ?? "Failed");
    await refresh();
  });

  const term = terminals.find((x) => x.id === terminalId);
  const pendingReq = state?.ok ? state.pending : null;

  return (
    <div dir="ltr" className="mx-auto grid w-full max-w-md gap-4">
      <Link href="/settings/payments" className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Payment terminals
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">Terminal simulator</h1>
        <p className="text-sm text-muted-foreground">Test site only. Pretend to be a card terminal: approve or decline what Binventory sends, or charge directly.</p>
      </div>
      {terminals.length === 0 ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          Add a Simulator terminal in <Link className="underline" href="/settings/payments">Payment terminals</Link> first.
        </p>
      ) : (
        <>
          {terminals.length > 1 && (
            <NativeSelect value={terminalId} onChange={(e) => setTerminalId(e.target.value)} aria-label="Terminal">
              {terminals.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.externalId}</option>)}
            </NativeSelect>
          )}

          {/* The device */}
          <div className="mx-auto w-full max-w-xs rounded-[2rem] bg-zinc-900 p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between px-1 text-[11px] text-zinc-400">
              <span>{term?.name}</span><span className="font-mono">{term?.externalId}</span>
            </div>
            <div className={cn("grid min-h-56 place-items-center rounded-2xl p-5 text-center",
              pendingReq ? "bg-brand-mint" : "bg-zinc-100")}>
              {pendingReq ? (
                <div className="grid gap-2">
                  <div className="text-xs font-semibold uppercase tracking-wide text-primary">Binventory sale</div>
                  <div className="text-4xl font-semibold tabular-nums text-zinc-900">{formatMoney(pendingReq.amount_cents)}</div>
                  <div className="flex items-center justify-center gap-1.5 text-sm text-zinc-600"><Nfc className="size-4" /> Tap, insert or swipe card</div>
                </div>
              ) : (
                <div className="grid gap-1 text-zinc-500">
                  <Nfc className="mx-auto size-10" />
                  <div className="text-sm font-medium">Ready</div>
                  <div className="text-xs">Waiting for a sale from Binventory…</div>
                </div>
              )}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button size="lg" variant="destructive" disabled={!pendingReq || pending}
                onClick={() => pendingReq && act(() => simRespond(terminalId, pendingReq.id, false), "Declined")}><X /> Decline</Button>
              <Button size="lg" variant="success" disabled={!pendingReq || pending}
                onClick={() => pendingReq && act(() => simRespond(terminalId, pendingReq.id, true), "Approved")}><Check /> Approve</Button>
            </div>
          </div>

          <div className="grid gap-2 rounded-xl border p-4">
            <div className="font-medium">Charge directly on the terminal</div>
            <p className="text-xs text-muted-foreground">Like a cashier typing an amount on the device. Arrives in Sales → Unmatched card payments.</p>
            <div className="flex gap-2">
              <Input inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="₪ amount" />
              <Button disabled={pending || !amount} onClick={() => {
                const cents = parseMoneyToCents(amount);
                if (!Number.isFinite(cents) || cents <= 0) { toast.error("Enter an amount like 120 or 89.90"); return; }
                act(() => simCharge(terminalId, cents), "Charged");
                setAmount("");
              }}>Charge</Button>
            </div>
          </div>

          <div className="grid gap-2 rounded-xl border p-4">
            <div className="font-medium">Recent transactions</div>
            {!state?.ok || state.events.length === 0 ? <p className="text-sm text-muted-foreground">None yet.</p> : (
              <ul className="divide-y">
                {state.events.map((e) => (
                  <li key={e.id} className="flex items-center gap-2 py-2 text-sm">
                    <span className="w-16 font-semibold tabular-nums">{e.kind === "refund" ? "−" : ""}{formatMoney(e.amount_cents)}</span>
                    <span className="min-w-0 flex-1 text-xs text-muted-foreground"><LocalTime iso={e.occurred_at} mode="time" /> · {e.kind} · {e.status}</span>
                    {e.kind === "payment" && e.status !== "refunded" && (
                      <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => simRefund(terminalId, e.id), "Refunded")}><RotateCcw /> Refund</Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
