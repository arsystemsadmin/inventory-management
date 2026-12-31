"use client";

import { useSyncExternalStore } from "react";
import type { Item } from "@/lib/types";

/**
 * The quick-sale cart: variations waiting to be checked out together.
 * Shared by every sell sheet and the floating Sell button; kept for this tab
 * (sessionStorage) so a refresh doesn't lose it.
 */
export type CartLine = { item: Item; quantity: number };

const KEY = "binventory-cart";
const OPEN_EVENT = "binventory:open-cart";
let lines: CartLine[] = [];
let loaded = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try { lines = JSON.parse(window.sessionStorage.getItem(KEY) ?? "[]") as CartLine[]; } catch { lines = []; }
}
function save(next: CartLine[]) {
  lines = next;
  try { window.sessionStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
  listeners.forEach((l) => l());
}
const EMPTY: CartLine[] = [];

export function useCart() {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => { load(); return lines; },
    () => EMPTY,
  );
}

/** Adds (or tops up) a line, never beyond what's in stock. Returns the quantity now in the cart. */
export function addToCart(item: Item, quantity: number) {
  load();
  const existing = lines.find((l) => l.item.id === item.id);
  const q = Math.min(item.quantity, (existing?.quantity ?? 0) + quantity);
  save(existing
    ? lines.map((l) => (l.item.id === item.id ? { item, quantity: q } : l))
    : [...lines, { item, quantity: q }]);
  return q;
}
export function setCartQty(itemId: string, quantity: number) {
  load();
  save(quantity <= 0 ? lines.filter((l) => l.item.id !== itemId)
    : lines.map((l) => (l.item.id === itemId ? { ...l, quantity: Math.min(quantity, l.item.quantity) } : l)));
}
export function removeFromCart(itemId: string) { setCartQty(itemId, 0); }
export function clearCart() { save([]); }

/** Current lines outside React (e.g. the store switcher checking the cart's store). */
export function cartLines(): CartLine[] { load(); return lines; }
export const cartTotal = (ls: CartLine[]) => ls.reduce((n, l) => n + l.quantity * l.item.price_cents, 0);
export const cartUnits = (ls: CartLine[]) => ls.reduce((n, l) => n + l.quantity, 0);

/** Live cart quantity for one item, safe between rapid repeat scans. */
export function cartQty(itemId: string) { load(); return lines.find((l) => l.item.id === itemId)?.quantity ?? 0; }

/** How many of this item are already in the cart. */
export const inCart = (ls: CartLine[], itemId: string) => ls.find((l) => l.item.id === itemId)?.quantity ?? 0;

/**
 * Stock as the cashier should see it while the cart is open: what's in the
 * cart is set aside, so it can't be picked (or sold) a second time.
 */
export function holdOne<T extends Item | null>(item: T, ls: CartLine[]): T {
  if (!item) return item;
  const held = inCart(ls, item.id);
  return held ? { ...item, quantity: Math.max(0, item.quantity - held) } : item;
}
export const holdCart = <T extends Item>(items: T[], ls: CartLine[]): T[] => (ls.length ? items.map((i) => holdOne(i, ls)) : items);

/** Ask the floating Sell button to open on the cart (e.g. "View cart" in a toast). */
export function openCart() { window.dispatchEvent(new Event(OPEN_EVENT)); }
export function onOpenCart(fn: () => void) {
  window.addEventListener(OPEN_EVENT, fn);
  return () => window.removeEventListener(OPEN_EVENT, fn);
}

const OPEN_SELL_EVENT = "binventory:open-sell";
/** Ask the floating Sell button to open on product browse (e.g. the dashboard Sell button). */
export function openSell() { window.dispatchEvent(new Event(OPEN_SELL_EVENT)); }
export function onOpenSell(fn: () => void) {
  window.addEventListener(OPEN_SELL_EVENT, fn);
  return () => window.removeEventListener(OPEN_SELL_EVENT, fn);
}

/** Swap in fresh copies of the items (price, stock) after a reload; drops lines that can't be sold anymore. */
export function refreshCart(fresh: Item[]) {
  load();
  if (!lines.length) return;
  const byId = new Map(fresh.map((i) => [i.id, i]));
  save(lines.flatMap((l) => {
    const item = byId.get(l.item.id);
    if (!item) return [l]; // not in this list (e.g. another store) - keep as is
    if (item.archived || item.quantity <= 0) return [];
    return [{ item, quantity: Math.min(l.quantity, item.quantity) }];
  }));
}
