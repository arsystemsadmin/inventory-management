export type ChatMessage = {
  id: string; employee_id: string; sender_id: string | null; body: string; created_at: string; read_at: string | null;
};

export type ChatThreadRow = {
  employee_id: string; full_name: string; active: boolean;
  last_body: string | null; last_at: string | null; last_sender_id: string | null; unread: number;
};

export const CHAT_MAX = 2000;
/** Messages loaded per conversation (newest kept). */
export const CHAT_PAGE = 200;

/** True when the chat migration hasn't been run on this database yet. */
export function chatMissing(error: { code?: string } | null) {
  return !!error && ["PGRST202", "PGRST205", "42P01"].includes(error.code ?? "");
}
