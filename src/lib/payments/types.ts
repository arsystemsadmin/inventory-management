/** Payment providers Binventory can connect to. */
export type ProviderId = "simulator" | "nayax" | "tranzila" | "grow";
export const PROVIDERS: ProviderId[] = ["nayax", "tranzila", "grow", "simulator"];

/**
 * One message from a provider, in Binventory's own shape. Every connector
 * turns its provider's webhook into a list of these.
 */
export type ProviderMessage =
  | {
      type: "payment";
      externalId: string;          // provider transaction id (dedupe key)
      terminalExternalId: string;  // device serial / terminal number
      amountCents: number;
      currency?: string;
      requestId?: string | null;   // our payment_requests.id, when the payment answered one
      cardBrand?: string | null;
      cardLast4?: string | null;
      occurredAt?: string;
      raw?: unknown;
    }
  | { type: "declined"; requestId: string; terminalExternalId: string; reason?: string; raw?: unknown }
  | {
      type: "refund";
      externalId: string;
      originalExternalId: string;  // the payment being refunded
      terminalExternalId: string;
      amountCents: number;
      occurredAt?: string;
      raw?: unknown;
    };

export type PaymentRequestStatus = "pending" | "approved" | "declined" | "cancelled" | "expired" | "failed";

export type PaymentTerminal = { id: string; name: string; store_id: string | null; active: boolean; last_seen_at: string | null; connection_id: string; external_id: string };
export type PaymentEvent = {
  id: string; kind: "payment" | "refund"; amount_cents: number; currency: string; card_brand: string | null; card_last4: string | null;
  occurred_at: string; status: "unmatched" | "matched" | "dismissed" | "refunded"; note: string | null;
  terminal_id: string | null; store_id: string | null; provider: string; cart_id: string | null;
};
