"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ownerProfile } from "@/lib/auth";
import { simulatorEnabled } from "@/lib/payments/flags";
import { handleProviderWebhook } from "@/lib/payments/process";
import { hmacHex, SIGNATURE_HEADER } from "@/lib/payments/providers";

/**
 * The fake terminal (test site only). It builds and signs messages exactly like
 * a provider would and feeds them through the real webhook processing.
 */
const uuid = z.string().uuid();
type SimResult = { ok: boolean; error?: string; status?: string };

async function simTerminal(terminalId: string) {
  if (!(await simulatorEnabled())) return { error: "The simulator is off on this site." } as const;
  if (!(await ownerProfile())) return { error: "Only the owner can use the simulator." } as const;
  if (!uuid.safeParse(terminalId).success) return { error: "Unknown terminal." } as const;
  const supabase = await createClient();
  const { data: t } = await supabase.from("payment_terminals")
    .select("id, external_id, store_id, connection:payment_connections(id, provider, webhook_secret)").eq("id", terminalId).maybeSingle();
  const conn = (t as unknown as { connection?: { id: string; provider: string; webhook_secret: string } } | null)?.connection;
  if (!t || !conn || conn.provider !== "simulator") return { error: "Unknown simulator terminal." } as const;
  return { supabase, terminal: t as { id: string; external_id: string; store_id: string | null }, conn } as const;
}

async function send(conn: { id: string; webhook_secret: string }, message: Record<string, unknown>): Promise<SimResult> {
  const admin = await createAdminClient();
  if (!admin) return { ok: false, error: "The simulator is not available right now." };
  const raw = JSON.stringify(message);
  const headers = new Headers({ [SIGNATURE_HEADER]: await hmacHex(conn.webhook_secret, raw) });
  const res = await handleProviderWebhook(admin, "simulator", conn.id, raw, headers);
  const first = (res.body as { results?: { status?: string }[] }).results?.[0];
  return res.status === 200 ? { ok: true, status: first?.status } : { ok: false, error: String((res.body as { error?: string }).error) };
}

const txId = () => `SIMTX-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
const last4 = () => String(Math.floor(1000 + Math.random() * 9000));

/** What the terminal screen shows: the open request (if any) and recent payments. */
export async function simState(terminalId: string) {
  const s = await simTerminal(terminalId);
  if ("error" in s) return { ok: false as const, error: s.error };
  const [{ data: reqs }, { data: events }] = await Promise.all([
    s.supabase.from("payment_requests").select("id, amount_cents, status, created_at, lines").eq("terminal_id", terminalId)
      .eq("status", "pending").gte("created_at", new Date(Date.now() - 5 * 60_000).toISOString()).order("created_at", { ascending: false }).limit(1),
    s.supabase.from("payment_events").select("id, kind, amount_cents, status, occurred_at, card_last4, external_id").eq("terminal_id", terminalId)
      .order("occurred_at", { ascending: false }).limit(10),
  ]);
  return { ok: true as const, pending: reqs?.[0] ?? null, events: events ?? [] };
}

export async function simRespond(terminalId: string, requestId: string, approve: boolean): Promise<SimResult> {
  const s = await simTerminal(terminalId);
  if ("error" in s) return { ok: false, error: s.error };
  const { data: req } = await s.supabase.from("payment_requests").select("id, amount_cents").eq("id", requestId).maybeSingle();
  if (!req) return { ok: false, error: "Request not found." };
  return approve
    ? send(s.conn, { type: "payment", id: txId(), terminal: s.terminal.external_id, amount_cents: req.amount_cents, request_id: req.id,
        card_brand: "Visa", card_last4: last4(), occurred_at: new Date().toISOString() })
    : send(s.conn, { type: "declined", request_id: req.id, terminal: s.terminal.external_id, reason: "Card declined (simulated)" });
}

/** Charge an amount straight on the terminal (no request): lands as an unmatched payment. */
export async function simCharge(terminalId: string, amountCents: number): Promise<SimResult> {
  const s = await simTerminal(terminalId);
  if ("error" in s) return { ok: false, error: s.error };
  if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > 10_000_000) return { ok: false, error: "Enter an amount." };
  return send(s.conn, { type: "payment", id: txId(), terminal: s.terminal.external_id, amount_cents: amountCents,
    card_brand: "Mastercard", card_last4: last4(), occurred_at: new Date().toISOString() });
}

export async function simRefund(terminalId: string, eventId: string): Promise<SimResult> {
  const s = await simTerminal(terminalId);
  if ("error" in s) return { ok: false, error: s.error };
  const { data: ev } = await s.supabase.from("payment_events").select("external_id, amount_cents, kind").eq("id", eventId).maybeSingle();
  if (!ev || ev.kind !== "payment") return { ok: false, error: "Payment not found." };
  return send(s.conn, { type: "refund", id: txId(), original_id: ev.external_id, terminal: s.terminal.external_id,
    amount_cents: ev.amount_cents, occurred_at: new Date().toISOString() });
}
