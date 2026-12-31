import { variantLabel } from "./format";
import { normalizeIdentity } from "./normalize";
import type { Lang } from "@/i18n/settings";
import type { Translate } from "./errors";

/**
 * Pre-flight collision check for renames and variation edits (BIN-01/08/09).
 *
 * A product is the set of rows sharing a name in a store, so renaming onto a
 * name that already exists in an affected store would silently merge two
 * products — or, when a size+color also overlaps, fail halfway through and
 * split the product across two names. Every rename path checks the whole
 * moving set against every affected store BEFORE writing anything, and
 * rejects cleanly (nothing changed) instead.
 *
 * Identity matches the database unique index (store + name + size + color,
 * case-insensitive), with size/color also trimmed so legacy padded values
 * cannot slip a duplicate past the check.
 */

export type ClashRow = {
  id: string;
  store_id: string;
  name: string;
  size?: string | null;
  color?: string | null;
  archived?: boolean;
  catalog_id?: string | null;
};

/** One row being edited, with the name/size/color it will have afterwards. */
export type EditTarget = {
  id: string;
  store_id: string;
  /** Current name, to tell a real rename from a case-only tidy-up. */
  currentName: string;
  name: string;
  size?: string | null;
  color?: string | null;
  /** True when this row's name, size or color actually changes. */
  changed: boolean;
};

export type EditClash = {
  /** "variant": same name+size+color exists. "merge": the name exists at all. */
  kind: "variant" | "merge";
  storeId: string;
  /** The existing product's name, as stored, for the error message. */
  existingName: string;
  size: string | null;
  color: string | null;
};

/** Identity normalization (BIN-17): geresh/double-space/NBSP/RTL-mark/niqqud-proof. */
export const normIdentity = normalizeIdentity;

const variantKey = (storeId: string, name: string, size?: string | null, color?: string | null) =>
  [storeId, normIdentity(name), normIdentity(size), normIdentity(color)].join("|");

/**
 * Returns the first clash the edit would create, or null when it is safe.
 * `allRows` must cover every non-archived row in the affected stores;
 * rows in the moving set itself never count as clashes with each other
 * unless two of them would land on the same variation.
 */
export function findEditClash(allRows: ClashRow[], targets: EditTarget[]): EditClash | null {
  const targetIds = new Set(targets.map((t) => t.id));
  const changed = targets.filter((t) => t.changed);
  if (!changed.length) return null;

  // Two moving rows landing on the same variation in one store.
  const landing = new Map<string, EditTarget>();
  for (const t of targets) {
    const key = variantKey(t.store_id, t.name, t.size, t.color);
    const other = landing.get(key);
    if (other && (other.changed || t.changed)) {
      return { kind: "variant", storeId: t.store_id, existingName: other.currentName, size: t.size ?? null, color: t.color ?? null };
    }
    landing.set(key, t);
  }

  const others = allRows.filter((r) => !r.archived && !targetIds.has(r.id));

  // Exact variation clash: target name+size+color already exists there.
  for (const t of changed) {
    const hit = others.find((r) => variantKey(r.store_id, r.name, r.size, r.color)
      === variantKey(t.store_id, t.name, t.size, t.color));
    if (hit) {
      return { kind: "variant", storeId: hit.store_id, existingName: hit.name, size: hit.size ?? null, color: hit.color ?? null };
    }
  }

  // Merge clash: renaming onto any existing product name in an affected
  // store merges the two products, even with no size/color overlap.
  // A case-only rename (same normalized name) merges nothing new.
  for (const t of changed) {
    if (normIdentity(t.name) === normIdentity(t.currentName)) continue;
    const hit = others.find((r) => r.store_id === t.store_id
      && normIdentity(r.name) === normIdentity(t.name));
    if (hit) {
      return { kind: "merge", storeId: hit.store_id, existingName: hit.name, size: hit.size ?? null, color: hit.color ?? null };
    }
  }
  return null;
}

/** Targets for renaming a set of rows to one new name (size/color kept). */
export function renameTargets(rows: ClashRow[], newName: string): EditTarget[] {
  return rows.map((r) => ({
    id: r.id, store_id: r.store_id, currentName: r.name, name: newName,
    size: r.size ?? null, color: r.color ?? null,
    changed: normIdentity(newName) !== normIdentity(r.name),
  }));
}


/** Plain-language rejection naming the clash; draft stays, nothing changed. */
export function clashMessage(tr: Translate, clash: EditClash, storeName: string | null, lang?: Lang): string {
  const store = storeName || tr("errors.anotherStore");
  const variant = variantLabel(clash.size, clash.color, lang);
  if (clash.kind === "variant" && variant) {
    return tr("errors.renameClashVariant", { name: clash.existingName, variant, store });
  }
  return tr("errors.renameClashMerge", { name: clash.existingName, store });
}
