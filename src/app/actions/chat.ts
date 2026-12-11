"use server";

import { z } from "zod";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { friendlyError } from "@/lib/errors";
import { getTr } from "@/i18n/server";
import { logged } from "@/lib/error-log";
import { uuid } from "@/lib/validation";
import { CHAT_MAX, type ChatMessage } from "@/lib/chat";
import type { ActionResult } from "@/lib/types";

async function sendChatMessageImpl(input: { employeeId: string; body: string }): Promise<ActionResult<ChatMessage>> {
  const tr = await getTr();
  await requireProfile();
  const parsed = z.object({ employeeId: uuid, body: z.string().trim().min(1).max(CHAT_MAX) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("chat.tooLong", { max: CHAT_MAX }) };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("send_chat_message", { p_employee_id: parsed.data.employeeId, p_body: parsed.data.body });
  if (error) {
    if (error.code === "PGRST202") return { ok: false, error: tr("chat.needsUpdate") };
    if (error.message?.includes("CHAT_NO_EMPLOYEE")) return { ok: false, error: tr("chat.noEmployee") };
    if (error.message?.includes("CHAT_BAD_MESSAGE")) return { ok: false, error: tr("chat.tooLong", { max: CHAT_MAX }) };
    return { ok: false, error: friendlyError(error, tr) };
  }
  return { ok: true, data: data as ChatMessage };
}

async function markChatReadImpl(input: { employeeId: string }): Promise<ActionResult> {
  const tr = await getTr();
  await requireProfile();
  const parsed = z.object({ employeeId: uuid }).safeParse(input);
  if (!parsed.success) return { ok: false, error: tr("errors.generic") };
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_chat_read", { p_employee_id: parsed.data.employeeId });
  if (error) return { ok: false, error: friendlyError(error, tr) };
  return { ok: true };
}

// Message text is private: never written to the error log.
export const sendChatMessage = logged("sendChatMessage", sendChatMessageImpl, { logInput: false });
export const markChatRead = logged("markChatRead", markChatReadImpl, { logInput: false });
