"use client";

import type { Lang } from "@/i18n/settings";
import { createItem, sellItem } from "./logic";
import { seedSampleData, type SampleNames } from "./seed";
import { commit, emptyState, getState, getUserId, hashPassword, newId, setSessionUser, type DemoState, type DemoStore } from "./store";

/**
 * The public demo site (demo.binventory.arsystems.dev): no sign-up, a ready
 * business with a month of history, and a bar to switch role or start over.
 * Everything stays in the visitor's browser.
 */
export { isPitchDemo, demoContactUrl } from "./pitch-flag";

const META_KEY = "binventory-demo-pitch";
export type DemoRole = "owner" | "employee";
type Meta = { started: number; owner: string; employee: string; toured?: boolean };

export function pitchMeta(): Meta | null {
  try {
    const m = JSON.parse(window.localStorage.getItem(META_KEY) ?? "null") as Meta | null;
    if (!m) return null;
    const s = getState();
    return s.users.some((u) => u.id === m.owner) && s.users.some((u) => u.id === m.employee) ? m : null;
  } catch { return null; }
}
function saveMeta(m: Meta) {
  try { window.localStorage.setItem(META_KEY, JSON.stringify(m)); } catch { /* private mode: still works for this visit */ }
}
export function markToured() {
  const m = pitchMeta();
  if (m && !m.toured) saveMeta({ ...m, toured: true });
}

/** Who is signed in to the demo, if anyone. */
export function pitchRole(): DemoRole | null {
  const m = pitchMeta();
  const id = getUserId();
  return !m || !id ? null : id === m.owner ? "owner" : id === m.employee ? "employee" : null;
}

export function switchPitchRole(role: DemoRole) {
  const m = pitchMeta();
  if (m) setSessionUser(role === "owner" ? m.owner : m.employee);
}

const NAMES: Record<Lang, { business: string; owner: string; sample: SampleNames; vintage: [string, string] }> = {
  en: {
    business: "Noa's Boutique (demo)", owner: "Noa Ben-David",
    sample: {
      stores: [["Dizengoff Shop", "Dizengoff St 120, Tel Aviv"], ["Tel Aviv Port Pop-up", "Hangar 11, Tel Aviv Port"], ["Sarona Winter Market", "Sarona Market, Tel Aviv"]],
      employees: ["Maya Levi", "Omer Katz"],
    },
    vintage: ["Jaffa Vintage Pop-up", "Flea Market, Jaffa"],
  },
  he: {
    business: "הבוטיק של נועה (הדגמה)", owner: "נועה בן דוד",
    sample: {
      stores: [["חנות דיזנגוף", "דיזנגוף 120, תל אביב"], ["פופ-אפ נמל תל אביב", "האנגר 11, נמל תל אביב"], ["שוק החורף שרונה", "שוק שרונה, תל אביב"]],
      employees: ["מאיה לוי", "עומר כץ"],
    },
    vintage: ["פופ-אפ וינטג׳ יפו", "שוק הפשפשים, יפו"],
  },
};

// One-of-a-kind pieces for the vintage store: [title, category, brand, price ₪, tags, rack].
const PIECES: [string, string, string | null, number, string[], string][] = [
  ["Wool coat", "Coat", "Burberry", 680, ["Wool", "Beige", "Size M"], "Rack A"],
  ["Denim jacket", "Jacket", "Levi's", 320, ["Denim", "Blue", "Size L"], "Rack A"],
  ["Leather jacket", "Jacket", null, 540, ["Leather", "Black", "Size M"], "Rack A"],
  ["Silk scarf", "Scarf", "Hermès", 450, ["Silk", "Red"], "Table"],
  ["Floral midi dress", "Dress", null, 240, ["Floral", "Size S"], "Rack B"],
  ["Slip dress", "Dress", null, 210, ["Silk", "Black", "Size M"], "Rack B"],
  ["501 jeans", "Jeans", "Levi's", 260, ["Denim", "Blue", "Size 30"], "Rack C"],
  ["Mom jeans", "Jeans", "Wrangler", 220, ["Denim", "Size 28"], "Rack C"],
  ["Band T-shirt", "T-shirt", null, 140, ["Cotton", "Black", "Size L"], "Rack C"],
  ["Knit sweater", "Sweater", null, 190, ["Wool", "Green", "Size M"], "Rack B"],
  ["Suede boots", "Shoes", null, 380, ["Suede", "Brown", "Size 39"], "Shelf"],
  ["Leather handbag", "Bag", "Coach", 420, ["Leather", "Brown"], "Shelf"],
  ["Linen blazer", "Blazer", null, 290, ["Linen", "Cream", "Size L"], "Rack A"],
  ["Pleated skirt", "Skirt", null, 170, ["Size S", "Navy"], "Rack B"],
  ["Track jacket", "Jacket", "Adidas", 230, ["Green", "Size M"], "Rack A"],
  ["Beaded necklace", "Necklace", null, 120, ["Beads"], "Table"],
];

const DAY = 86_400_000;
const H = 3_600_000;

/** Wipe this browser's demo and start a fresh, fully stocked business; sign in as `role`. */
export async function startPitchDemo(role: DemoRole, lang: Lang) {
  const n = NAMES[lang] ?? NAMES.en;
  const hash = await hashPassword("password123");
  const meta = commit((s) => {
    Object.assign(s, emptyState());
    const now = Date.now();
    const businessId = newId();
    const ownerId = newId();
    s.businesses.push({ id: businessId, name: n.business, timezone: "Asia/Jerusalem", created_at: new Date(now - 90 * DAY).toISOString(), plan: "pro", store_type: "catalog" });
    s.users.push({ id: ownerId, business_id: businessId, full_name: n.owner, email: "owner@demo.binventory", role: "owner", active: true,
      password_hash: hash, created_at: new Date(now - 90 * DAY).toISOString() });
    const seeded = seedSampleData(s, ownerId, hash, n.sample);
    addHistory(s, ownerId, seeded.mayaId, seeded.main.id);
    addVintage(s, ownerId, seeded.leoId, businessId, n.vintage);
    return { started: now, owner: ownerId, employee: seeded.mayaId };
  });
  saveMeta(meta);
  setSessionUser(role === "owner" ? meta.owner : meta.employee);
}

/** Small deterministic random numbers, so every demo looks the same. */
function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
}

/** A month of earlier sales at the main shop, so charts and reports have something to show. */
function addHistory(s: DemoState, ownerId: string, sellerId: string, storeId: string) {
  const r = rng(7);
  const items = s.items.filter((i) => i.store_id === storeId);
  const plan: { id: string; qty: number; at: string; who: string; pay: number }[] = [];
  for (let day = 29; day >= 6; day--) {
    const count = 2 + Math.floor(r() * 4);
    for (let k = 0; k < count; k++) {
      const it = items[Math.floor(r() * items.length)];
      const at = new Date(Date.now() - day * DAY - (10 + r() * 8) * H).toISOString();
      plan.push({ id: it.id, qty: 1 + Math.floor(r() * 2), at, who: r() < 0.7 ? sellerId : ownerId, pay: r() });
    }
  }
  // Stock that was there then (sold since), so today's levels stay as they are.
  for (const p of plan) s.items.find((i) => i.id === p.id)!.quantity += p.qty;
  for (const p of plan.sort((a, b) => a.at.localeCompare(b.at))) {
    const total = p.qty * s.items.find((i) => i.id === p.id)!.price_cents;
    sellItem(s, p.who, p.id, p.qty, p.at, p.pay < 0.45 ? { method: "credit" } : p.pay < 0.55 && total > 2000
      ? { method: "split", cash_cents: Math.round(total / 2 / 100) * 100 } : { method: "cash" });
  }
}

/** A vintage store of one-of-a-kind pieces on racks, a few already sold. */
function addVintage(s: DemoState, ownerId: string, sellerId: string, businessId: string, [name, address]: [string, string]) {
  const now = Date.now();
  const store: DemoStore = {
    id: newId(), business_id: businessId, name, type: "popup", address, status: "active",
    starts_at: new Date(now - 12 * DAY).toISOString(), ends_at: new Date(now + 16 * DAY).toISOString(),
    inventory_locked_at: new Date(now - 12 * DAY).toISOString(), inventory_locked_by: ownerId,
    created_at: new Date(now - 14 * DAY).toISOString(), store_type: "vintage",
  };
  s.stores.push(store);
  s.members.push({ store_id: store.id, profile_id: sellerId, business_id: businessId });
  const ids = PIECES.map(([title, category, brand, price, tags, rack]) => createItem(s, ownerId, {
    store_id: store.id, name: title, category, sku: null, size: null, color: null, price_cents: price * 100,
    cost_cents: Math.round(price * 30), quantity: 1, low_stock_threshold: 0, image_path: null, variant_image_path: null,
    variation_image_path: null, tags, location: rack, brand,
  }).id);
  [[1, 9], [4, 7], [6, 5], [8, 3], [12, 1.5], [15, 0.2]].forEach(([i, daysAgo], k) =>
    sellItem(s, k % 2 ? sellerId : ownerId, ids[i], 1, new Date(now - daysAgo * DAY).toISOString(),
      k % 3 === 0 ? { method: "credit" } : { method: "cash" }));
}
