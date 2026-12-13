/** Brands already used, most used first, each spelling kept once (case-insensitive). */
export function brandList(items: { brand?: string | null }[]): string[] {
  const seen = new Map<string, { name: string; n: number }>();
  for (const i of items) {
    const b = i.brand?.trim();
    if (!b) continue;
    const k = b.toLowerCase();
    const e = seen.get(k);
    if (e) e.n++; else seen.set(k, { name: b, n: 1 });
  }
  return [...seen.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).map((e) => e.name);
}

/** "Levi's · Denim jacket", or just the title when there's no brand. */
export function brandTitle(item: { brand?: string | null; name: string }) {
  return item.brand ? `${item.brand} · ${item.name}` : item.name;
}
