"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ownerProfile, requireProfile } from "@/lib/auth";
import { friendlyError, validationMessage } from "@/lib/errors";
import { logged } from "@/lib/error-log";
import { simulatorEnabled } from "@/lib/payments/flags";
import type { PaymentRequestStatus, PaymentTerminal, ProviderId } from "@/lib/payments/types";
import type { ActionResult, CartLineInput } from "@/lib/types";
import { getTr } from "@/i18n/server";

const uuid = z.string().uuid();
const lineSchema = z.array(z.object({ itemId: uuid, quantity: z.coerce.number().int().min(1).max(10000) })).min(1).max(50);
const toDbLines = (lines: CartLineInput[]) => lines.map((l) => ({ item_id: l.itemId, quantity: l.quantity }));
const revalidate = () => { revalidatePath("/settings/payments"); revalidatePath("/sales"); revalidatePath("/inventory"); };

// ------------------------------------------------------------- setup ---

async function connectProviderImpl(provider: ProviderId): Promise<ActionResult> {
  const tr = await getTr();
  const owner = await ownerProfile();
  if (!owner) return { ok: false, error: tr("errors.OWNER_ONLY") };
  if (provider !== "simulator") return { ok: false, error: tr("payments.providerNotReady") };
  if (!(await simulatorEnabled())) return { ok: false, error: tr("payments.simulatorOff") };
  const supabase = await createClient();
  const { error } = await supabase.from("payment_connections").upsert(
    { business_id: owner.business_id, provider, status: "active" }, { onConflict: "business_id,provider" });
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidate();
  return { ok: true, message: tr("payments.connected") };
}

async function addTerminalImpl(input: { connectionId: string; name: string; storeId: string | null; externalId?: string }): Promise<ActionResult> {
  const tr = await getTr();
  const owner = await ownerProfile();
  if (!owner) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const p = z.object({
    connectionId: uuid, name: z.string().trim().min(1, "form.required").max(100, "validation.nameTooLong"), storeId: uuid.nullable(),
    externalId: z.string().trim().max(200, "validation.fieldTooLong").optional(),
  }).safeParse(input);
  if (!p.success) return { ok: false, error: validationMessage(p.error, tr) };
  const supabase = await createClient();
  const { data: conn } = await supabase.from("payment_connections").select("provider").eq("id", p.data.connectionId).maybeSingle();
  if (!conn) return { ok: false, error: tr("errors.NOT_FOUND") };
  // Simulator devices get a made-up serial; real ones use the provider's device id.
  const external = conn.provider === "simulator" ? `SIM-${Math.random().toString(36).slice(2, 8).toUpperCase()}` : p.data.externalId;
  if (!external) return { ok: false, error: tr("payments.needDeviceId") };
  const { error } = await supabase.from("payment_terminals").insert({
    business_id: owner.business_id, connection_id: p.data.connectionId, name: p.data.name, store_id: p.data.storeId, external_id: external,
  });
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidate();
  return { ok: true, message: tr("payments.terminalAdded") };
}

async function updateTerminalImpl(input: { id: string; name?: string; storeId?: string | null; active?: boolean }): Promise<ActionResult> {
  const tr = await getTr();
  if (!(await ownerProfile())) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const p = z.object({ id: uuid, name: z.string().trim().min(1, "errors.invalidInput").max(100, "validation.fieldTooLong").optional(), storeId: uuid.nullable().optional(), active: z.boolean().optional() }).safeParse(input);
  if (!p.success) return { ok: false, error: tr("errors.invalidInput") };
  const changes: Record<string, unknown> = {};
  if (p.data.name !== undefined) changes.name = p.data.name;
  if (p.data.storeId !== undefined) changes.store_id = p.data.storeId;
  if (p.data.active !== undefined) changes.active = p.data.active;
  const supabase = await createClient();
  const { error } = await supabase.from("payment_terminals").update(changes).eq("id", p.data.id);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidate();
  return { ok: true, message: tr("payments.terminalSaved") };
}

async function removeTerminalImpl(id: string): Promise<ActionResult> {
  const tr = await getTr();
  if (!(await ownerProfile())) return { ok: false, error: tr("errors.OWNER_ONLY") };
  if (!uuid.safeParse(id).success) return { ok: false, error: tr("errors.invalidInput") };
  const supabase = await createClient();
  const { error } = await supabase.from("payment_terminals").delete().eq("id", id);
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidate();
  return { ok: true, message: tr("payments.terminalRemoved") };
}

/** Terminals the signed-in user can charge on (RLS: their stores). */
async function listTerminalsImpl(): Promise<ActionResult<PaymentTerminal[]>> {
  await requireProfile();
  const supabase = await createClient();
  const { data, error } = await supabase.from("payment_terminals")
    .select("id, name, store_id, active, last_seen_at, connection_id, external_id").eq("active", true).order("name");
  // Before the payments migration the table doesn't exist: just no terminals.
  if (error) return { ok: true, data: [] };
  return { ok: true, data: (data ?? []) as PaymentTerminal[] };
}

// ---------------------------------------------------------- charging ---

async function createPaymentRequestImpl(input: { terminalId: string; lines: CartLineInput[] }): Promise<ActionResult<{ id: string; amountCents: number }>> {
  const tr = await getTr();
  await requireProfile();
  const p = z.object({ terminalId: uuid, lines: lineSchema }).safeParse(input);
  if (!p.success) return { ok: false, error: tr("errors.invalidInput") };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_payment_request", { p_terminal_id: p.data.terminalId, p_lines: toDbLines(p.data.lines) });
  if (error) return { ok: false, error: friendlyError(error, tr) };
  const d = data as { id: string; amount_cents: number };
  // Real providers: here we'd also push the amount to the device (connector send step).
  return { ok: true, data: { id: d.id, amountCents: d.amount_cents } };
}

async function getPaymentRequestImpl(id: string): Promise<ActionResult<{ status: PaymentRequestStatus; error: string | null; cartId: string | null }>> {
  const tr = await getTr();
  if (!uuid.safeParse(id).success) return { ok: false, error: tr("errors.invalidInput") };
  const supabase = await createClient();
  const { data, error } = await supabase.from("payment_requests").select("status, error, cart_id, created_at").eq("id", id).maybeSingle();
  if (error || !data) return { ok: false, error: tr("errors.NOT_FOUND") };
  // An unanswered request lapses after 5 minutes.
  const expired = data.status === "pending" && Date.now() - new Date(data.created_at).getTime() > 5 * 60_000;
  return { ok: true, data: { status: expired ? "expired" : data.status, error: data.error, cartId: data.cart_id } };
}

async function cancelPaymentRequestImpl(id: string): Promise<ActionResult> {
  const tr = await getTr();
  if (!uuid.safeParse(id).success) return { ok: false, error: tr("errors.invalidInput") };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_payment_request", { p_request_id: id });
  if (error) return { ok: false, error: friendlyError(error, tr) };
  return { ok: true };
}

// --------------------------------------------------------- unmatched ---

async function assignPaymentEventImpl(input: { eventId: string; lines: CartLineInput[] }): Promise<ActionResult> {
  const tr = await getTr();
  await requireProfile();
  const p = z.object({ eventId: uuid, lines: lineSchema }).safeParse(input);
  if (!p.success) return { ok: false, error: tr("errors.invalidInput") };
  const supabase = await createClient();
  const { error } = await supabase.rpc("assign_payment_event", { p_event_id: p.data.eventId, p_lines: toDbLines(p.data.lines) });
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidate();
  return { ok: true, message: tr("payments.assigned") };
}

async function dismissPaymentEventImpl(input: { eventId: string; reason: string }): Promise<ActionResult> {
  const tr = await getTr();
  await requireProfile();
  const p = z.object({ eventId: uuid, reason: z.string().trim().max(300, "validation.fieldTooLong") }).safeParse(input);
  if (!p.success) return { ok: false, error: tr("errors.invalidInput") };
  const supabase = await createClient();
  const { error } = await supabase.rpc("dismiss_payment_event", { p_event_id: p.data.eventId, p_reason: p.data.reason });
  if (error) return { ok: false, error: friendlyError(error, tr) };
  revalidate();
  return { ok: true, message: tr("payments.dismissed") };
}

/** What the "Add card terminal" sheet can offer here. */
async function getPaymentOptionsImpl(): Promise<ActionResult<{ simulator: boolean; ready: boolean }>> {
  const tr = await getTr();
  if (!(await ownerProfile())) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const supabase = await createClient();
  const { error } = await supabase.from("payment_connections").select("id").limit(1);
  return { ok: true, data: { simulator: await simulatorEnabled(), ready: !error } };
}

/** One step: connect the provider if needed, then add a terminal to a store. */
async function quickAddTerminalImpl(input: { provider: ProviderId; storeId: string; name: string; externalId?: string }): Promise<ActionResult<{ terminalId: string }>> {
  const tr = await getTr();
  const owner = await ownerProfile();
  if (!owner) return { ok: false, error: tr("errors.OWNER_ONLY") };
  const p = z.object({
    provider: z.enum(["simulator", "nayax", "tranzila", "grow"], "errors.invalidInput"), storeId: uuid,
    name: z.string().trim().min(1, "form.required").max(100, "validation.nameTooLong"), externalId: z.string().trim().max(200, "validation.fieldTooLong").optional(),
  }).safeParse(input);
  if (!p.success) return { ok: false, error: validationMessage(p.error, tr) };
  if (p.data.provider !== "simulator") return { ok: false, error: tr("payments.providerNotReady") };
  if (!(await simulatorEnabled())) return { ok: false, error: tr("payments.simulatorOff") };
  const supabase = await createClient();
  const { data: conn, error: cErr } = await supabase.from("payment_connections")
    .upsert({ business_id: owner.business_id, provider: p.data.provider, status: "active" }, { onConflict: "business_id,provider" })
    .select("id").single();
  if (cErr || !conn) return { ok: false, error: friendlyError(cErr, tr) };
  const { data: term, error } = await supabase.from("payment_terminals").insert({
    business_id: owner.business_id, connection_id: conn.id, name: p.data.name, store_id: p.data.storeId,
    external_id: `SIM-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
  }).select("id").single();
  if (error || !term) return { ok: false, error: friendlyError(error, tr) };
  revalidate();
  return { ok: true, data: { terminalId: term.id }, message: tr("payments.terminalAdded") };
}

export const getPaymentOptions = logged("getPaymentOptions", getPaymentOptionsImpl);
export const quickAddTerminal = logged("quickAddTerminal", quickAddTerminalImpl);
export const connectProvider = logged("connectProvider", connectProviderImpl);
export const addTerminal = logged("addTerminal", addTerminalImpl);
export const updateTerminal = logged("updateTerminal", updateTerminalImpl);
export const removeTerminal = logged("removeTerminal", removeTerminalImpl);
export const listTerminals = logged("listTerminals", listTerminalsImpl);
export const createPaymentRequest = logged("createPaymentRequest", createPaymentRequestImpl);
export const getPaymentRequest = logged("getPaymentRequest", getPaymentRequestImpl);
export const cancelPaymentRequest = logged("cancelPaymentRequest", cancelPaymentRequestImpl);
export const assignPaymentEvent = logged("assignPaymentEvent", assignPaymentEventImpl);
export const dismissPaymentEvent = logged("dismissPaymentEvent", dismissPaymentEventImpl);
