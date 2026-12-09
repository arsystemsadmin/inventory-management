import "server-only";
import type { ProviderId, ProviderMessage } from "./types";

/** What a provider connector does: check a message is genuine, then translate it. */
export type ProviderAdapter = {
  id: ProviderId;
  /** Connected for real (false = placeholder until we have the provider's docs and test account). */
  ready: boolean;
  verify(rawBody: string, headers: Headers, secret: string): Promise<boolean>;
  parse(rawBody: string): ProviderMessage[];
};

const enc = new TextEncoder();
const toHex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** HMAC-SHA256 hex signature (Web Crypto: works on Cloudflare Workers). */
export async function hmacHex(secret: string, body: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export const SIGNATURE_HEADER = "x-binventory-signature";

/**
 * The Simulator: a fake terminal for the test site. Its messages are signed
 * exactly like a real provider's would be, and go through the same processing.
 */
const simulator: ProviderAdapter = {
  id: "simulator",
  ready: true,
  async verify(rawBody, headers, secret) {
    const sig = headers.get(SIGNATURE_HEADER) ?? "";
    return safeEqual(sig, await hmacHex(secret, rawBody));
  },
  parse(rawBody) {
    const m = JSON.parse(rawBody) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    const num = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : NaN);
    const terminal = str(m.terminal);
    if (m.type === "payment") {
      return [{ type: "payment", externalId: str(m.id), terminalExternalId: terminal, amountCents: num(m.amount_cents),
        requestId: str(m.request_id) || null, cardBrand: str(m.card_brand) || null, cardLast4: str(m.card_last4) || null,
        occurredAt: str(m.occurred_at) || undefined, raw: m }];
    }
    if (m.type === "declined") return [{ type: "declined", requestId: str(m.request_id), terminalExternalId: terminal, reason: str(m.reason), raw: m }];
    if (m.type === "refund") {
      return [{ type: "refund", externalId: str(m.id), originalExternalId: str(m.original_id), terminalExternalId: terminal,
        amountCents: num(m.amount_cents), occurredAt: str(m.occurred_at) || undefined, raw: m }];
    }
    return [];
  },
};

/**
 * Real providers: placeholders until we have each provider's developer docs and
 * a test account (see docs/payments-providers.md). They reject everything.
 */
const placeholder = (id: ProviderId): ProviderAdapter => ({
  id,
  ready: false,
  async verify() { return false; },
  parse() { return []; },
});

export const ADAPTERS: Record<ProviderId, ProviderAdapter> = {
  simulator,
  nayax: placeholder("nayax"),
  tranzila: placeholder("tranzila"),
  grow: placeholder("grow"),
};
