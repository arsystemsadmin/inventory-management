import "server-only";

/**
 * Morning (Green Invoice) API client: just what receipts need.
 * Field names and codes follow Morning's API v1 (documents, payments).
 */

const API = { live: "https://api.greeninvoice.co.il/api/v1", sandbox: "https://sandbox.d.greeninvoice.co.il/api/v1" };
const OAUTH = { live: "https://api.morning.co/idp/v1/oauth/token", sandbox: "https://api.sandbox.morning.dev/idp/v1/oauth/token" };

export interface MorningCreds { keyId: string; secret: string; sandbox: boolean }

export interface MorningLine { description: string; quantity: number; priceCents: number }
export interface MorningPayment {
  /** 1 cash, 3 credit card, 4 bank transfer, 10 payment app, 11 other */
  type: 1 | 3 | 4 | 10 | 11;
  amountCents: number;
  appType?: number;
}
export interface MorningDocInput {
  docType: 320 | 400;
  lang: "he" | "en";
  lines: MorningLine[];
  payments: MorningPayment[];
  client?: { name?: string; email?: string; phone?: string };
  remarks?: string;
}
export interface MorningDoc { id: string; number: string; url: string | null }

const TIMEOUT_MS = 10_000;

async function call(url: string, init: RequestInit) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
    const text = await res.text();
    let body: unknown = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    return { status: res.status, ok: res.ok, body: body as Record<string, unknown> | null };
  } finally {
    clearTimeout(timer);
  }
}

function errorText(body: unknown, status: number) {
  if (body && typeof body === "object") {
    const b = body as Record<string, unknown>;
    const msg = b.errorMessage ?? b.message ?? b.error_description ?? b.error;
    if (typeof msg === "string" && msg) return `${msg} (${status})`;
  }
  return `HTTP ${status}`;
}

/** Access token: Morning's OAuth client-credentials first, then the older API-key login. */
export async function morningToken(c: MorningCreds): Promise<string> {
  const env = c.sandbox ? "sandbox" : "live";
  const oauth = await call(OAUTH[env], {
    method: "POST",
    body: JSON.stringify({ grant_type: "client_credentials", client_id: c.keyId, client_secret: c.secret }),
  }).catch(() => null);
  const access = oauth?.ok ? (oauth.body?.accessToken ?? oauth.body?.access_token) : null;
  if (typeof access === "string" && access) return access;

  const legacy = await call(`${API[env]}/account/token`, { method: "POST", body: JSON.stringify({ id: c.keyId, secret: c.secret }) });
  const token = legacy.ok ? legacy.body?.token : null;
  if (typeof token === "string" && token) return token;
  throw new Error(`Morning login failed: ${errorText(legacy.body ?? oauth?.body, legacy.status)}`);
}

const money = (cents: number) => Math.round(cents) / 100;
const today = () => new Date().toISOString().slice(0, 10);

export async function morningCreateDocument(c: MorningCreds, input: MorningDocInput): Promise<MorningDoc> {
  const token = await morningToken(c);
  const env = c.sandbox ? "sandbox" : "live";
  const client = input.client && (input.client.name || input.client.email || input.client.phone)
    ? {
        name: input.client.name || input.client.email || input.client.phone,
        emails: input.client.email ? [input.client.email] : undefined,
        mobile: input.client.phone || undefined,
        add: false,
      }
    : { name: input.lang === "he" ? "לקוח מזדמן" : "Walk-in customer", add: false };

  const body = {
    type: input.docType,
    lang: input.lang,
    currency: "ILS",
    vatType: 0,
    client,
    remarks: input.remarks,
    // Prices on the shelf include VAT (item vatType 1). An exempt dealer's receipt (400) has no VAT.
    income: input.lines.map((l) => ({
      description: l.description.slice(0, 200),
      quantity: l.quantity,
      price: money(l.priceCents),
      currency: "ILS",
      vatType: input.docType === 400 ? 2 : 1,
    })),
    payment: input.payments.filter((p) => p.amountCents > 0).map((p) => ({
      type: p.type,
      date: today(),
      price: money(p.amountCents),
      currency: "ILS",
      ...(p.type === 3 ? { cardType: 0, dealType: 1, numPayments: 1 } : {}),
      ...(p.type === 10 && p.appType ? { appType: p.appType } : {}),
    })),
  };

  const res = await call(`${API[env]}/documents`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  if (!res.ok || !res.body?.id) throw new Error(`Morning: ${errorText(res.body, res.status)}`);
  const id = String(res.body.id);
  const number = res.body.number != null ? String(res.body.number) : "";
  let url = pickUrl(res.body.url) ?? pickUrl((res.body.files as Record<string, unknown> | undefined)?.downloadLinks);
  if (!url) {
    const links = await call(`${API[env]}/documents/${encodeURIComponent(id)}/download/links`, {
      method: "GET", headers: { authorization: `Bearer ${token}` },
    }).catch(() => null);
    url = links?.ok ? pickUrl(links.body) : null;
  }
  return { id, number, url };
}

function pickUrl(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    for (const k of ["origin", "he", "en"]) if (typeof o[k] === "string" && o[k]) return o[k] as string;
  }
  return null;
}

/** Maps an "Other" payment name (Bit, PayBox, transfer…) to Morning's payment type. */
export function otherPaymentType(name: string | null | undefined): Pick<MorningPayment, "type" | "appType"> {
  const n = (name ?? "").toLowerCase();
  if (/bit|ביט/.test(n)) return { type: 10, appType: 1 };
  if (/paybox|פייבוקס/.test(n)) return { type: 10, appType: 3 };
  if (/apple/.test(n)) return { type: 10, appType: 6 };
  if (/google/.test(n)) return { type: 10, appType: 5 };
  if (/transfer|bank|העברה|בנק/.test(n)) return { type: 4 };
  return { type: 11 };
}
