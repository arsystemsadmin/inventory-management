import "server-only";
import { autoIssueReceipt } from "@/lib/receipts/issue";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ADAPTERS } from "./providers";
import type { ProviderId, ProviderMessage } from "./types";

type Connection = { id: string; business_id: string; provider: ProviderId; status: string; webhook_secret: string };
const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Handle one webhook call from a provider: check it's genuine, then apply each
 * message. Safe to receive twice (duplicates are stored once and ignored).
 * Uses the server key (admin client): provider messages have no signed-in user.
 */
export async function handleProviderWebhook(admin: SupabaseClient, provider: string, connectionId: string, rawBody: string, headers: Headers) {
  const adapter = ADAPTERS[provider as ProviderId];
  if (!adapter || !UUID.test(connectionId)) return { status: 404, body: { error: "Unknown provider" } };
  const { data: conn } = await admin.from("payment_connections").select("id, business_id, provider, status, webhook_secret")
    .eq("id", connectionId).eq("provider", provider).maybeSingle();
  if (!conn || conn.status !== "active") return { status: 404, body: { error: "Unknown connection" } };
  if (!(await adapter.verify(rawBody, headers, (conn as Connection).webhook_secret))) return { status: 401, body: { error: "Bad signature" } };
  let messages: ProviderMessage[];
  try { messages = adapter.parse(rawBody); } catch { return { status: 400, body: { error: "Unreadable message" } }; }
  const results = [];
  for (const m of messages) results.push(await applyMessage(admin, conn as Connection, m));
  return { status: 200, body: { ok: true, results } };
}

async function applyMessage(admin: SupabaseClient, conn: Connection, m: ProviderMessage) {
  const { data: terminal } = await admin.from("payment_terminals").select("id, store_id")
    .eq("connection_id", conn.id).eq("external_id", m.terminalExternalId).maybeSingle();
  if (terminal) await admin.from("payment_terminals").update({ last_seen_at: new Date().toISOString() }).eq("id", terminal.id);

  if (m.type === "declined") {
    if (!UUID.test(m.requestId)) return { type: m.type, status: "ignored" };
    const { data: req } = await admin.from("payment_requests").select("id, business_id").eq("id", m.requestId).maybeSingle();
    if (!req || req.business_id !== conn.business_id) return { type: m.type, status: "ignored" };
    await admin.rpc("decline_payment_request", { p_request_id: m.requestId, p_reason: m.reason ?? "" });
    return { type: m.type, status: "declined" };
  }

  if (!m.externalId || !Number.isFinite(m.amountCents)) return { type: m.type, status: "invalid" };
  const base = {
    business_id: conn.business_id, connection_id: conn.id, provider: conn.provider,
    terminal_id: terminal?.id ?? null, store_id: terminal?.store_id ?? null,
    external_id: m.externalId, amount_cents: m.amountCents, occurred_at: m.occurredAt ?? new Date().toISOString(),
    raw: (m.raw ?? null) as object | null,
  };

  if (m.type === "payment") {
    const row = { ...base, kind: "payment", currency: m.currency ?? "ILS", card_brand: m.cardBrand ?? null,
      card_last4: m.cardLast4 && /^\d{4}$/.test(m.cardLast4) ? m.cardLast4 : null };
    const ev = await insertOnce(admin, row);
    if (!ev) return { type: m.type, status: "error" };
    if (ev.duplicate) return { type: m.type, status: "duplicate" };
    if (m.requestId && UUID.test(m.requestId)) {
      const { data: req } = await admin.from("payment_requests").select("id, business_id, terminal_id").eq("id", m.requestId).maybeSingle();
      if (req && req.business_id === conn.business_id && (!terminal || req.terminal_id === terminal.id)) {
        const { data } = await admin.rpc("complete_payment_request", { p_request_id: req.id, p_event_id: ev.id });
        const res = data as { status?: string; cart_id?: string } | null;
        const status = res?.status ?? "error";
        if (status === "matched" && res?.cart_id) {
          const { data: done } = await admin.from("payment_requests").select("requested_by").eq("id", req.id).maybeSingle();
          await autoIssueReceipt(admin, conn.business_id, res.cart_id, done?.requested_by ?? null);
        }
        return { type: m.type, status };
      }
    }
    return { type: m.type, status: "unmatched" };
  }

  // Refund: link to the original payment, then void its sale.
  const { data: orig } = await admin.from("payment_events").select("id")
    .eq("connection_id", conn.id).eq("kind", "payment").eq("external_id", m.originalExternalId).maybeSingle();
  const ev = await insertOnce(admin, { ...base, kind: "refund", original_event_id: orig?.id ?? null });
  if (!ev) return { type: m.type, status: "error" };
  if (ev.duplicate) return { type: m.type, status: "duplicate" };
  const { data } = await admin.rpc("apply_payment_refund", { p_refund_event_id: ev.id });
  return { type: m.type, status: (data as { status?: string } | null)?.status ?? "error" };
}

/** Insert a payment event once; a repeat of the same provider transaction is reported as a duplicate. */
async function insertOnce(admin: SupabaseClient, row: Record<string, unknown>) {
  const { data, error } = await admin.from("payment_events").insert(row).select("id").maybeSingle();
  if (data) return { id: data.id as string, duplicate: false };
  if (error?.code === "23505") return { id: "", duplicate: true };
  return null;
}
