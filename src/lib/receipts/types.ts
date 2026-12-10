export type ReceiptProvider = "none" | "builtin" | "morning";

export interface ReceiptDetails {
  legal_name?: string;
  tax_id?: string;
  address?: string;
  phone?: string;
  footer?: string;
}

export interface ReceiptSettingsRow {
  business_id: string;
  provider: ReceiptProvider;
  auto_issue: boolean;
  doc_type: number;
  lang: "he" | "en";
  morning_sandbox: boolean;
  morning_key_id: string | null;
  morning_secret: string | null;
  details: ReceiptDetails;
  next_number: number;
  updated_at: string;
}

/** What the browser may see: everything except the secret. */
export interface ReceiptSettingsView {
  provider: ReceiptProvider;
  auto_issue: boolean;
  doc_type: 320 | 400;
  lang: "he" | "en";
  morning_sandbox: boolean;
  morning_key_id: string;
  has_secret: boolean;
  details: ReceiptDetails;
}

export interface ReceiptRow {
  id: string;
  business_id: string;
  store_id: string | null;
  sale_ref: string;
  provider: "builtin" | "morning";
  status: "pending" | "issued" | "failed";
  number: string | null;
  url: string | null;
  external_id: string | null;
  error: string | null;
  total_cents: number;
  customer: { name?: string; email?: string; phone?: string } | null;
  public_token: string;
  issued_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Compact form passed to the browser. */
export interface ReceiptInfo {
  id: string;
  saleRef: string;
  status: ReceiptRow["status"];
  number: string | null;
  url: string | null;
  error: string | null;
  provider: ReceiptRow["provider"];
}

export const toReceiptInfo = (r: ReceiptRow): ReceiptInfo => ({
  id: r.id, saleRef: r.sale_ref, status: r.status, number: r.number, url: r.url, error: r.error, provider: r.provider,
});
