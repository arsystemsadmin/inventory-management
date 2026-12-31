export type Role = "owner" | "employee";
export type StockStatus = "OUT" | "CRITICAL" | "LOW" | "OK";
export const STOCK_STATUSES: StockStatus[] = ["OUT", "CRITICAL", "LOW", "OK"];

export type Profile = {
  id: string;
  business_id: string;
  full_name: string;
  email: string;
  role: Role;
  active: boolean;
  /** Store opened by default (null = all stores). Optional until migration 14 runs. */
  default_store_id?: string | null;
};

export type Store = {
  id: string;
  business_id: string;
  name: string;
  type: "popup" | "permanent";
  address: string | null;
  starts_at: string | null;
  ends_at: string | null;
  status: "upcoming" | "active" | "closed";
  inventory_locked_at: string | null;
  created_at: string;
  /** What the store sells (migration 28). */
  store_type?: string;
};

export type Item = {
  id: string;
  business_id: string;
  store_id: string;
  name: string;
  sku: string | null;
  category: string | null;
  size: string | null;
  color: string | null;
  price_cents: number;
  cost_cents: number;
  quantity: number;
  low_stock_threshold: number;
  archived: boolean;
  image_path: string | null; // product photo
  variant_image_path: string | null; // photo for this size (shared by its colors)
  variation_image_path: string | null; // photo for this exact size + color
  /** Tags ("Gold", "Pearl"…); missing before migration 27. */
  tags?: string[];
  /** Rack / bin where the piece is (migration 28). */
  location?: string | null;
  brand?: string | null;
  /** Links per-store copies of the same variation (migration 34). */
  catalog_id?: string | null;
  /**
   * Name in the other language, entered by hand (migration 39).
   * undefined = the column does not exist yet (feature hidden);
   * null = column exists, no other-language name entered yet.
   */
  alt_name?: string | null;
  alt_lang?: "en" | "he" | null;
  alt_source?: "manual" | "auto" | null;
  created_at?: string;
  updated_at: string;
  stock_status: StockStatus;
};

export type Sale = {
  id: string;
  business_id?: string;
  store_id: string;
  item_id: string;
  sold_by: string;
  item_name: string;
  size: string | null;
  color: string | null;
  quantity: number;
  unit_price_cents: number;
  total_cents: number;
  created_at: string;
  voided_at: string | null;
  // Optional: sales recorded before payment methods existed count as cash.
  payment_method?: PaymentMethod;
  cash_cents?: number;
  credit_cents?: number;
  /** Set when the sale was one line of a multi-item checkout. */
  cart_id?: string | null;
  other_cents?: number;
  /** Name of the "other" payment method (Bit, PayBox, bank transfer…). */
  payment_other?: string | null;
  /** Optional proof-of-payment photo (private storage path, or a data URL in demo mode). */
  proof_path?: string | null;
  /** Set on lines written by "Change items" (migration 25). */
  edited_at?: string | null;
  /** Units of this line refunded so far (migration 25). */
  refunded_qty?: number;
};

export type PaymentMethod = "cash" | "credit" | "split" | "other";
export const PAYMENT_METHODS: PaymentMethod[] = ["cash", "credit", "split", "other"];
/** What the seller picked; cash_cents only matters for a split. */
export type PaymentInput = { method: PaymentMethod; cash_cents?: number; /** "other": what it was (Bit, bank transfer…) */ other_name?: string;
  /** Card payment spread over several cards, in the order they were charged (2–6 parts). */
  card_parts?: number[] };

export type SellResult = {
  sale_id: string;
  item_id: string;
  item_name: string;
  size: string | null;
  color: string | null;
  quantity_sold: number;
  total_cents: number;
  payment_method?: PaymentMethod;
  cash_cents?: number;
  credit_cents?: number;
  other_cents?: number;
  payment_other?: string | null;
  quantity_after: number;
  status_before: StockStatus;
  status_after: StockStatus;
  /** Set when a receipt was issued automatically. */
  receipt?: import("@/lib/receipts/types").ReceiptInfo | null;
};

/** One checkout of several lines (each line is its own sale row). */
export type CartResult = { cart_id: string; total_cents: number; lines: SellResult[]; receipt?: import("@/lib/receipts/types").ReceiptInfo | null };
export type CartLineInput = { itemId: string; quantity: number };

/**
 * Result of adding variations: duplicates of existing ones are skipped, not
 * errors. `items` are the rows actually inserted, so the caller can merge
 * them into its catalog state instead of refetching (BIN-04).
 */
/** What landed in one picked store (per-store partial success, REQ-2). */
export type StoreOutcome = {
  storeId: string;
  storeName: string;
  added: number;
  /** Variation labels already in that store, left untouched. */
  skipped: string[];
  /** Plain reason this store got nothing, when it failed on its own. */
  failed?: string;
};

export type AddVariationsResult = {
  added: number; skipped: string[]; items: Item[]; alreadySaved?: boolean;
  perStore?: StoreOutcome[];
  /** Some picked store failed while others saved: retry is safe (skips). */
  partial?: boolean;
  /** Other-language name could not be saved yet (migration 39 pending). */
  altUnavailable?: boolean;
};

/** One card of a batched Quick setup save (BIN-13): per-card outcome. */
export type CreateCardResult =
  | {
      ok: true; added: number; skipped: string[]; items: Item[]; alreadySaved?: boolean;
      perStore?: StoreOutcome[]; partial?: boolean; altUnavailable?: boolean;
    }
  | { ok: false; error: string };

/** Removal scope (REQ-3): one variation or the whole product, this store or everywhere. */
export type RemoveScope = "variation-store" | "product-store" | "variation-everywhere" | "product-everywhere";
export type PieceResult = {
  id: string; name: string; sku: string | null; item: Item;
  /** Catalog listings created in other picked stores (quantity 0, own code). */
  items?: Item[];
  perStore?: StoreOutcome[];
  partial?: boolean;
  altUnavailable?: boolean;
};
export type RemovePreview = {
  storeName: string;
  scopes: Record<RemoveScope, { count: number; units: number }>;
};
export type RemoveResult = {
  scope: RemoveScope;
  /** Rows actually archived (owner) — the undo set. Empty when approval was requested. */
  removedIds: string[];
  requested: boolean;
};
export type CreateItemsBatchResult = { cards: CreateCardResult[] };

export type ActionResult<T = undefined> =
  | { ok: true; data?: T; message?: string }
  | { ok: false; error: string; /** Machine hint for a plain choice UI (e.g. BARCODE_CLASH). */ code?: string };

/** One stock change for a variation (inventory_movements). */
export type Movement = {
  id: string; item_id: string; delta: number; quantity_after: number;
  reason: "initial" | "restock" | "edit" | "sale" | "void"; actor_id: string | null; created_at: string;
};

/** One catalog variation a store does not carry yet (Add from catalog). */
export type CatalogEntry = {
  sourceItemId: string;
  catalog_id: string | null;
  name: string;
  alt_name?: string | null;
  size: string | null;
  color: string | null;
  price_cents: number;
  image_path: string | null;
  /** Names of the stores that already carry it. */
  carriedBy: string[];
  /** No live copy anywhere: removed everywhere, listed so it can come back. */
  removed?: boolean;
  /** This store has a removed copy: re-adding restores that same row. */
  archivedItemId?: string | null;
  /** Stock frozen on the removed copy (the quantity prompt defaults to it). */
  frozenQuantity?: number;
  /** The removed copy's barcode is now used by another live item here. */
  barcodeClash?: boolean;
};
