import { z } from "zod";

// Shared by the server actions (Supabase) and the browser demo backend.

export const uuid = z.string().uuid("errors.invalidInput");
export const qty = z.coerce.number().int("validation.qtyMin").min(1, "validation.qtyMin").max(10000, "validation.qtyTooBig");
// Every limit carries a translation key: a raw zod message ("Too big:
// expected string to have <=40 characters") must never reach the user (BIN-15).
const optText = (max: number, message = "validation.fieldTooLong") =>
  z.string().trim().max(max, message).optional().nullable().transform((v) => (v ? v : null));
const cents = z.coerce.number().int("validation.priceTooBig").min(0, "validation.priceTooBig").max(100_000_000, "validation.priceTooBig");

export const paymentSchema = z.object({
  method: z.enum(["cash", "credit", "split", "other"], "errors.INVALID_PAYMENT"),
  cash_cents: z.coerce.number().int().min(0, "errors.INVALID_PAYMENT").max(100_000_000, "validation.priceTooBig").optional(),
  other_name: z.string().trim().max(60, "validation.fieldTooLong").optional(),
  card_parts: z.array(z.coerce.number().int().positive("errors.INVALID_PAYMENT").max(100_000_000, "validation.priceTooBig")).min(2, "errors.INVALID_PAYMENT").max(6, "errors.INVALID_PAYMENT").optional(),
})
  .refine((p) => p.method !== "split" || (p.cash_cents ?? 0) > 0, { message: "errors.INVALID_PAYMENT" })
  .refine((p) => p.method !== "other" || !!p.other_name, { message: "payment.otherNameRequired" })
  .refine((p) => !p.card_parts || p.method === "credit" || p.method === "split", { message: "errors.INVALID_PAYMENT" });

/** Proof-of-payment photo: a storage path (or a demo data URL). Optional everywhere. */
export const proofPath = z.string().max(400_000, "errors.invalidPhoto").nullable().optional();

/** A multi-item sale: up to 50 lines, one payment for the whole cart. */
export const cartSchema = z.object({
  // Client request id: retrying the same checkout after a timeout returns
  // the original sale instead of selling twice (F-14, migration 38).
  requestId: uuid.optional(),
  lines: z.array(z.object({ itemId: uuid, quantity: qty })).min(1, "errors.INVALID_QUANTITY").max(50, "errors.cartTooBig"),
  payment: paymentSchema,
  proofPath,
});

/** Item tags: built-in names or what the owner typed, each kept once. */
export const tagsSchema = z.array(z.string().trim().min(1, "validation.fieldTooLong").max(40, "validation.fieldTooLong")).max(40, "tags.tooMany").optional()
  .transform((v) => (v ? [...new Map(v.map((t) => [t.toLowerCase(), t.replace(/\s+/g, " ")])).values()] : v));

/** Rack / bin ("Rack 2"). Missing = unchanged; empty = cleared. */
export const locationSchema = z.string().trim().max(40, "pieces.locationTooLong").nullable().optional()
  .transform((v) => (v === undefined ? undefined : v || null));

/** Brand ("Levi's"). Missing = unchanged; empty = cleared. */
export const brandSchema = z.string().trim().max(60, "pieces.brandTooLong").nullable().optional()
  .transform((v) => (v === undefined ? undefined : v ? v.replace(/\s+/g, " ") : null));

export const altNameSchema = z.string().trim().max(200, "validation.nameTooLong").nullable().optional()
  .transform((v) => (v === undefined ? undefined : v || null));
export const altLangSchema = z.enum(["en", "he"], "errors.invalidInput").nullable().optional();
export const altSourceSchema = z.enum(["manual", "auto"], "errors.invalidInput").nullable().optional();

export const itemFields = z.object({
  name: z.string().trim().min(1, "validation.nameRequired").max(200, "validation.nameTooLong"),
  alt_name: altNameSchema,
  alt_lang: altLangSchema,
  alt_source: altSourceSchema,
  sku: optText(64, "validation.skuTooLong"),
  category: optText(100, "validation.categoryTooLong"),
  size: optText(40, "validation.sizeTooLong"),
  color: optText(40, "validation.colorTooLong"),
  price_cents: cents,
  cost_cents: cents,
  low_stock_threshold: z.coerce.number().int("validation.qtyTooBig").min(0, "validation.qtyTooBig").max(100000, "validation.qtyTooBig"),
  // Storage path (database mode) or a small data URL (browser demo mode).
  image_path: z.string().max(300_000, "errors.invalidPhoto").nullable().optional().transform((v) => v || null),
  variant_image_path: z.string().max(300_000, "errors.invalidPhoto").nullable().optional().transform((v) => v || null),
  variation_image_path: z.string().max(300_000, "errors.invalidPhoto").nullable().optional().transform((v) => v || null),
  tags: tagsSchema,
  location: locationSchema,
  brand: brandSchema,
});

/** Storage paths look like <business uuid>/<store uuid>/<file uuid>.jpg */
export const STORAGE_IMAGE_PATH = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$/i;

export const newItemSchema = itemFields.extend({
  // Client-generated row id: a retry after a lost response re-sends the
  // same id and lands on the same row instead of a duplicate (F-14).
  id: uuid.optional(),
  store_id: uuid,
  catalog_id: uuid.nullable().optional(),
  quantity: z.coerce.number().int("validation.qtyTooBig").min(0, "validation.qtyTooBig").max(100000, "validation.qtyTooBig"),
});

/** Several variants at once (e.g. one product in many sizes, in several stores). */
export const newItemsSchema = z.array(newItemSchema).min(1, "validation.atLeastOneSize").max(900, "validation.tooManySizes");

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "validation.pickDate");

export const storeSchema = z
  .object({
    name: z.string().trim().min(1, "validation.nameRequired").max(200, "validation.nameTooLong"),
    type: z.enum(["popup", "permanent"], "errors.invalidStore"),
    address: z.string().trim().max(300, "validation.fieldTooLong").optional().transform((v) => v || null),
    starts_on: date.optional().or(z.literal("")),
    ends_on: date.optional().or(z.literal("")),
    status: z.enum(["upcoming", "active", "closed"], "errors.invalidStore").optional(),
  })
  .superRefine((v, ctx) => {
    // Dates are optional; when both are given the end can't be before the start.
    if (v.starts_on && v.ends_on && v.ends_on < v.starts_on) {
      ctx.addIssue({ code: "custom", message: "validation.endAfterStart" });
    }
  });

/** Store form values -> row columns (status defaults from the dates). */
export function storeToRow(v: z.infer<typeof storeSchema>) {
  const popup = v.type === "popup";
  const starts_at = popup && v.starts_on ? `${v.starts_on}T00:00:00Z` : null;
  const ends_at = popup && v.ends_on ? `${v.ends_on}T23:59:59Z` : null;
  let status = v.status;
  if (!status) {
    const now = new Date().toISOString();
    status = starts_at && starts_at > now ? "upcoming" : ends_at && ends_at < now ? "closed" : "active";
  }
  return { name: v.name, type: v.type, address: v.address, starts_at, ends_at, status };
}

const rateCents = z.coerce.number().int("validation.priceTooBig").min(0, "validation.priceTooBig").max(100_000, "validation.priceTooBig");

export const createEmployeeSchema = z.object({
  full_name: z.string().trim().min(1, "validation.nameRequired").max(200, "validation.nameTooLong"),
  email: z.string().trim().toLowerCase().email("validation.email").optional(),
  password: z.string().min(8, "validation.tempPassword").max(72, "validation.passwordTooLong").optional(),
  hourly_rate_cents: rateCents,
  store_ids: z.array(uuid).max(200, "errors.invalidSelection").default([]),
});

export const updateEmployeeSchema = z.object({
  profile_id: uuid,
  full_name: z.string().trim().min(1, "validation.nameRequired").max(200, "validation.nameTooLong"),
  hourly_rate_cents: rateCents,
  store_ids: z.array(uuid).max(200, "errors.invalidSelection"),
});

export const timeEntrySchema = z.object({
  id: uuid.optional(),
  profile_id: uuid,
  store_id: uuid,
  clock_in: z.string().datetime({ offset: true, message: "validation.pickDate" }),
  clock_out: z.string().datetime({ offset: true, message: "validation.pickDate" }).nullable(),
  hourly_rate_cents_snapshot: z.coerce.number().int("validation.priceTooBig").min(0, "validation.priceTooBig").max(100_000, "validation.priceTooBig"),
  note: z.string().trim().max(500, "validation.fieldTooLong").optional().transform((v) => v || null),
}).refine((v) => !v.clock_out || v.clock_out > v.clock_in, { message: "validation.clockOrder" });

export const loginSchema = z.object({
  email: z.string().trim().min(1, "validation.email"),
  password: z.string().min(1, "validation.password"),
  next: z.string().optional(),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("validation.email"),
});

export const signupSchema = z.object({
  business_name: z.string().trim().min(1, "validation.businessName").max(200, "validation.nameTooLong"),
  full_name: z.string().trim().min(1, "validation.yourName").max(200, "validation.nameTooLong"),
  email: z.string().trim().email("validation.email"),
  password: z.string().min(8, "validation.passwordLength").max(72, "validation.passwordTooLong"),
});

export const resetPasswordSchema = z.object({
  password: z.string().min(8, "validation.passwordLength").max(72, "validation.passwordTooLong"),
  confirm: z.string(),
}).refine((v) => v.password === v.confirm, { message: "validation.passwordsDontMatch", path: ["confirm"] });

export const settingsSchema = z.object({
  full_name: z.string().trim().min(1, "form.required").max(200, "validation.nameTooLong"),
  default_store_id: uuid.nullable(),
  business_name: z.string().trim().min(1, "form.required").max(200, "validation.nameTooLong").optional(),
});

/** One unique piece from the quick "Add pieces" screen. */
export const newPieceSchema = z.object({
  // Client-generated piece id (same retry rule as newItemSchema).
  id: uuid.optional(),
  store_id: uuid,
  title: z.string().trim().max(200, "validation.nameTooLong").optional().transform((v) => v || ""),
  category: optText(100, "validation.categoryTooLong"),
  price_cents: cents,
  cost_cents: cents.optional().default(0),
  quantity: z.coerce.number().int("validation.qtyMin").min(1, "validation.qtyMin").max(10000, "validation.qtyTooBig").default(1),
  tags: tagsSchema,
  location: locationSchema,
  brand: brandSchema,
  // Maker barcode adopted by scanning; empty = a generated in-store code.
  sku: optText(64, "validation.skuTooLong"),
  image_path: z.string().max(300_000, "errors.invalidPhoto").nullable().optional().transform((v) => v || null),
  /** Other picked stores get a catalog listing at quantity 0 (REQ-2). */
  store_ids: z.array(uuid).max(50, "errors.invalidSelection").optional(),
  alt_name: altNameSchema,
  alt_lang: altLangSchema,
  alt_source: altSourceSchema,
});
