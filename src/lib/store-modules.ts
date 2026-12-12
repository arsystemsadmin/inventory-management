import type { StoreType } from "@/lib/tags";

/**
 * One place that says how each kind of store works in the app.
 *
 * Every store type shares the same data (items, sales, shifts, payments) and
 * the same core screens (sales ledger, closing, staff, payroll, messages).
 * What differs is how stock is added, shown and sold, which tabs sit under
 * the thumb, and which reports the owner sees. Screens read their module
 * from here instead of checking the type themselves, so a new kind of store
 * is a new entry plus its own screens, without touching the others.
 */
export type StoreModule = {
  type: StoreType;
  /** Stock screen: product list with variations, or a photo grid of one-off pieces. */
  stock: "catalog" | "rack";
  /** Name of the stock tab (i18n key). */
  stockLabel: string;
  /** Dedicated add-stock screen (photo first, one piece at a time), or the add dialog. */
  addFlow: "dialog" | "pieces";
  /** Owner report screen beyond the shared dashboard. */
  reports: "none" | "rack";
  /** Show how long each piece has been out (pieces that sit too long get marked down). */
  tracksAge: boolean;
  /** Ask where the piece hangs or sits (rack, bin, tray). */
  tracksLocation: boolean;
  /** Tag groups shown on each photo card ("M", "18K"), first match wins per group. */
  cardGroups: string[];
  /** Tag groups offered as one-tap filter rows above the grid. */
  filterGroups: string[];
  /** Phone tab bar (the rest goes under "More"). */
  mobileTabs: { owner: string[]; employee: string[] };
};

const RETAIL: StoreModule = {
  type: "catalog",
  stock: "catalog",
  stockLabel: "nav.inventory",
  addFlow: "dialog",
  reports: "none",
  tracksAge: false,
  tracksLocation: false,
  cardGroups: [],
  filterGroups: [],
  mobileTabs: {
    owner: ["/dashboard", "/inventory", "/sales", "/approvals"],
    employee: ["/inventory", "/sales", "/clock", "/messages"],
  },
};

const PIECES_TABS = {
  owner: ["/dashboard", "/inventory", "/inventory/add", "/sales"],
  employee: ["/inventory", "/inventory/add", "/sales", "/clock"],
};

export const STORE_MODULES: Record<StoreType, StoreModule> = {
  catalog: RETAIL,
  vintage: {
    type: "vintage",
    stock: "rack",
    stockLabel: "nav.rack",
    addFlow: "pieces",
    reports: "rack",
    tracksAge: true,
    tracksLocation: true,
    cardGroups: ["size", "era"],
    filterGroups: ["size", "era", "style"],
    mobileTabs: PIECES_TABS,
  },
  jewelry: {
    type: "jewelry",
    stock: "rack",
    stockLabel: "nav.pieces",
    addFlow: "pieces",
    reports: "rack",
    tracksAge: true,
    tracksLocation: true,
    cardGroups: ["metal", "ringSize"],
    filterGroups: ["metal", "stone", "ringSize"],
    mobileTabs: PIECES_TABS,
  },
  pieces: {
    type: "pieces",
    stock: "rack",
    stockLabel: "nav.pieces",
    addFlow: "pieces",
    reports: "rack",
    tracksAge: true,
    tracksLocation: true,
    cardGroups: ["condition"],
    filterGroups: ["material", "style"],
    mobileTabs: PIECES_TABS,
  },
};

export const storeModule = (type: StoreType | null | undefined): StoreModule => STORE_MODULES[type ?? "catalog"] ?? RETAIL;

/** Days a piece has been out, counted from when it was added. */
export function daysOut(createdAt: string | null | undefined, now = Date.now()): number | null {
  if (!createdAt) return null;
  const t = Date.parse(createdAt);
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 86_400_000)) : null;
}

/** Fresh (under 2 weeks), settling (to 6 weeks), slow (to 3 months), stale. */
export type AgeBand = "fresh" | "settling" | "slow" | "stale";
export const AGE_BANDS: { band: AgeBand; upTo: number }[] = [
  { band: "fresh", upTo: 14 },
  { band: "settling", upTo: 42 },
  { band: "slow", upTo: 90 },
  { band: "stale", upTo: Infinity },
];
export const ageBand = (days: number): AgeBand => AGE_BANDS.find((b) => days <= b.upTo)!.band;

/** Periods offered on the piece-store report (days). */
export const REPORT_PERIODS = [7, 30, 90] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];
