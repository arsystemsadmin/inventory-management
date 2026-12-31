// Maps the stable error codes raised by our Postgres functions/triggers (and
// the browser demo) to translated, user-facing text. Anything unknown gets a
// generic message (no internals leak).
export type Translate = (key: string, options?: Record<string, unknown>) => string;

const CODES = [
  // More specific codes first: matching is "message contains code", in this order.
  "TERMINAL_NOT_FOUND", "TERMINAL_BUSY", "PAYMENT_NOT_FOUND", "PAYMENT_ALREADY_HANDLED",
  "EXCHANGE_REQUIRES_APPROVAL", "SALE_HAS_REFUNDS", "CLOSING_DAY_NOT_ALLOWED", "INVALID_IMPORT", "INVALID_AMOUNT", "STORE_NOT_FOUND",
  "OUT_OF_STOCK", "INVALID_QUANTITY", "ITEM_NOT_FOUND", "ITEM_ARCHIVED", "STORE_CLOSED", "NOT_STORE_MEMBER",
  "NOT_AUTHENTICATED", "OWNER_ONLY", "SALE_NOT_FOUND", "SALE_ALREADY_VOIDED", "EDIT_REQUIRES_APPROVAL",
  "STOCK_REMOVAL_REQUIRES_APPROVAL", "ARCHIVE_REQUIRES_APPROVAL", "REQUEST_ALREADY_PENDING", "ALREADY_DECIDED",
  "ALREADY_CLOCKED_IN", "NOT_CLOCKED_IN", "NO_CHANGES", "CANNOT_DEACTIVATE_OWNER", "EMAIL_TAKEN", "VARIANT_EXISTS",
  "RENAME_CLASH", "UPDATE_NO_ROW", "SKU_EXISTS", "INVALID_CHANGE_FIELD", "BARCODE_CLASH",
  "INVALID_CREDENTIALS", "ACCOUNT_INACTIVE", "INVALID_PAYMENT", "NOT_FOUND", "STORE_NOT_ACCESSIBLE",
  "PLAN_LIMIT_STORES", "PLAN_LIMIT_EMPLOYEES", "PLAN_CHANGE_NOT_ALLOWED", "REQUEST_IN_PROGRESS",
] as const;

type PgLikeError = { message?: string; code?: string; details?: string | null } | null | undefined;

// The server's error log registers a sink here to capture the raw (technical)
// error behind each user-facing message. No-op in the browser.
let rawErrorSink: ((err: unknown) => void) | null = null;
export function setRawErrorSink(sink: (err: unknown) => void) {
  rawErrorSink = sink;
}

export function friendlyError(err: PgLikeError, tr: Translate): string {
  if (err) rawErrorSink?.(err);
  if (!err) return tr("errors.generic");
  const msg = err.message ?? "";
  // Duplicates: say which rule was hit, in words the user understands.
  if (msg.includes("items_variant_unique")) return tr("errors.VARIANT_EXISTS");
  if (msg.includes("items_store_catalog_unique")) return tr("errors.catalogExists");
  if (msg.includes("items_store_sku_unique")) return tr("errors.SKU_EXISTS");
  // Expired/invalid session (PostgREST JWT errors): say sign in again,
  // never a bare generic toast with no way forward.
  if (err.code === "PGRST301" || /\bjwt\b|invalid claim|token.*expired/i.test(msg)) {
    return tr("errors.sessionExpired");
  }
  // Statement timeout / cancelled query: may not have finished.
  if (err.code === "57014" || /statement timeout|timed? ?out|canceling statement/i.test(msg)) {
    return tr("errors.timeout");
  }
  if (msg.includes("time_entries_one_open_shift")) return tr("errors.openShiftExists");
  if (msg.includes("approval_one_pending")) return tr("errors.REQUEST_ALREADY_PENDING");
  if (msg.includes("store_members_pkey")) return tr("errors.ALREADY_ASSIGNED");
  if (msg.includes("profiles_one_owner_per_business")) return tr("errors.forbidden");
  if (msg.includes("popup_needs_dates")) return tr("validation.popupDates"); // until migration 20261126000013 runs
  if (msg.includes("store_dates_order")) return tr("validation.endAfterStart");
  for (const code of CODES) {
    if (msg.includes(code)) return tr(`errors.${code}`);
  }
  if (err.code === "23505") return tr("errors.duplicate");
  if (err.code === "42501") return tr("errors.forbidden");
  if (err.code === "23514" || err.code === "23502" || err.code === "22P02" || err.code === "22003") {
    return tr("errors.invalidValues");
  }
  console.error("Unmapped DB error", err);
  return tr("errors.generic");
}

/**
 * Supabase Auth errors (signup, set-PIN, employee create/reset) in plain
 * HE/EN. The raw provider message never reaches the user; `fallbackKey`
 * is the journey-specific plain message for anything unrecognized.
 */
export function friendlyAuthError(
  err: { message?: string; code?: string; status?: number } | null | undefined,
  tr: Translate,
  fallbackKey: string,
): string {
  if (err) rawErrorSink?.(err);
  const code = err?.code ?? "";
  const msg = (err?.message ?? "").toLowerCase();
  if (code === "user_already_exists" || code === "email_exists" || msg.includes("already registered")
    || msg.includes("already been registered") || msg.includes("already exists")) {
    return tr("errors.EMAIL_TAKEN");
  }
  if (code === "weak_password" || msg.includes("password should be") || msg.includes("weak password")) {
    return tr("auth.weakPassword");
  }
  if (code === "same_password") return tr("auth.samePassword");
  if (code === "invalid_credentials" || msg.includes("invalid login credentials")) {
    return tr("errors.INVALID_CREDENTIALS");
  }
  if (code === "email_address_invalid" || msg.includes("invalid email") || msg.includes("unable to validate email")) {
    return tr("validation.email");
  }
  if (code === "user_banned" || msg.includes("banned")) return tr("errors.ACCOUNT_INACTIVE");
  if (err?.status === 429 || code.includes("rate_limit")) return tr("errors.timeout");
  if (code === "session_not_found" || code === "refresh_token_not_found" || msg.includes("jwt")) {
    return tr("errors.sessionExpired");
  }
  return tr(fallbackKey);
}

/**
 * First zod issue as plain HE/EN. Schemas carry translation keys as their
 * messages; anything that is not a key (a default zod sentence) becomes a
 * plain "invalid input" instead of leaking English internals (BIN-15).
 */
export function validationMessage(
  error: { issues: { message: string }[] } | null | undefined,
  tr: Translate,
): string {
  const msg = error?.issues[0]?.message ?? "";
  return /^[a-z][a-zA-Z]*\.[A-Za-z_][A-Za-z0-9_]*$/.test(msg) ? tr(msg) : tr("errors.invalidInput");
}
