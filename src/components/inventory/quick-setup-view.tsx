"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Barcode, ChevronDown, ChevronRight, Ellipsis, ImagePlus, Plus, ScanLine, Search, Sheet, Trash2, Undo2, X } from "lucide-react";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Spinner } from "@astryxdesign/core/Spinner";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SizePhotoButton } from "./photo-field";
import type { InventoryStore } from "./inventory-view";
import { useActions } from "@/lib/actions-context";
import { useCatalogItems } from "@/lib/catalog-cache";
import { stockStatusOf } from "@/lib/catalog";
import { useWorkingStoreId } from "@/lib/active-store";
import { centsToInput, formatMoney, parseMoneyToCents } from "@/lib/format";
import { itemImageUrl } from "@/lib/item-images";
import { groupProducts, usualPrice } from "@/lib/products";
import type { Item } from "@/lib/types";
import {
  colorPieces, colorUnits, duplicateVariations, emptyColor, emptyProduct,
  mergeDuplicateColors, mergeParsed, parsePaste,
  type DraftColor, type DraftProduct,
} from "@/lib/quick-setup";
import { matchesSearch, normalizeIdentity } from "@/lib/normalize";
import { searchableName } from "@/lib/color-names";
import { searchableCategory, searchableTags } from "@/lib/tags";
import { useRowIds } from "@/lib/request-id";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";
import { COLOR_LIST_ID, ColorSuggestions } from "@/components/inventory/color-suggestions";
import { CameraScanner, scanBeep, useScannerGun } from "@/components/barcodes/camera-scanner";
import { UnknownBarcodeSheet } from "@/components/barcodes/unknown-barcode-sheet";
import { StorePicker, extraStoresLabel, pickedStoreIds, type StorePicks } from "./store-picker";
import { AltNameField } from "./alt-name-field";
import { ProductName } from "./product-name";
import { altNamesEnabled } from "@/lib/alt-name";

const draftKey = (storeId: string) => `binventory-setup-${storeId}`;
const countKey = (storeId: string) => `binventory-count-${storeId}`;

/**
 * One counted scan. Draft scans already raised the batch quantity;
 * existing scans wait in the tally until "Add to stock"; copied scans
 * (unknown code copied from another store) are already in stock.
 */
type CountEntry = {
  id: string; kind: "draft" | "existing" | "copied"; code: string; label: string;
  productKey?: string; colorKey?: string; size?: string; itemId?: string;
};
const isBlankDraft = (p: DraftProduct) => !p.existing && !p.name.trim() && !p.price.trim()
  && p.colors.every((c) => !c.color.trim() && !colorPieces(c).length && !c.pendingCode
    && !Object.keys(c.codes ?? {}).length);
/** Variations fully visible inside the capped card; older ones scroll. */
const VISIBLE_VARIATIONS = 2;

/**
 * Quick setup: a batch of items, compact accordion rows. Tap an item to edit
 * it inline (only one open); variations scroll inside the capped card showing
 * the last two. Add New = new product; + Existing = new variations for a
 * product already in the store (current colors greyed, nothing overwritten).
 * Paste stays as a quiet link. Draft kept on this device per store.
 */
export function QuickSetupView({ stores, categories, items: initialItems = [], initialCode, isOwner = true }: {
  stores: InventoryStore[]; categories: string[]; items?: Item[];
  isOwner?: boolean;
  /** Unknown barcode from the Sell tab: start a card carrying this code. */
  initialCode?: string;
}) {
  const t = useT();
  const actions = useActions();
  const editable = stores.filter((s) => s.status !== "closed");
  // No store picker here: the top-nav dropdown is the only selector, and
  // this screen follows it (first open store when "All stores" is picked).
  const storeId = useWorkingStoreId(editable);
  // Catalog state (BIN-04): seeded from the server, merged with every
  // save/copy/count result and realtime patches, so the picker, barcode
  // clash checks, count mode and copy-to-store see just-saved products
  // without leaving or reloading the screen.
  const [items, mergeItems] = useCatalogItems(
    initialItems, stores[0]?.business_id ?? "", stores.map((x) => x.id));
  const store = editable.find((s) => s.id === storeId);
  const [draft, setDraft] = useState<DraftProduct[]>([emptyProduct()]);
  // Which store the draft in state belongs to; guards the save effect
  // from writing one store's draft under another when the top-nav
  // store changes.
  const [loadedStore, setLoadedStore] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [activeColor, setActiveColor] = useState<string | null>(null);
  const [newColorKey, setNewColorKey] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [scanningKey, setScanningKey] = useState<string | null>(null);
  // Count mode (receiving / stocktake): each scan = +1 received.
  const [countMode, setCountMode] = useState(false);
  const [countLog, setCountLog] = useState<CountEntry[]>([]);
  const [countScanning, setCountScanning] = useState(false);
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  // Compact "More" folder inside the open card: scan actions live here,
  // hidden by default so the card is just product + variations.
  const [moreOpenKey, setMoreOpenKey] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [pickerQ, setPickerQ] = useState("");
  const focusRef = useRef<string | null>(null);
  const savingBusy = useRef(false);
  const applyingBusy = useRef(false);
  const countRequestIds = useRowIds();
  // Latest store, for save completion after a mid-save store switch.
  const storeIdRef = useRef(storeId);
  storeIdRef.current = storeId;
  const varScrollRef = useRef<HTMLDivElement | null>(null);

  const appliedCodeRef = useRef<{ code: string; storeId: string } | null>(null);
  useEffect(() => {
    if (!storeId) return;
    let parsed: DraftProduct[];
    try {
      const raw = window.localStorage.getItem(draftKey(storeId));
      parsed = raw ? (JSON.parse(raw) as DraftProduct[]) : [emptyProduct()];
      if (!parsed.length) parsed = [emptyProduct()];
    } catch { parsed = [emptyProduct()]; }
    // A code handed over from the Sell tab (unknown barcode -> Add new
    // item): open a fresh card carrying it, once, without wiping the draft.
    const code = initialCode?.trim();
    // Idempotent per store: a remount that reloads the draft before the
    // prefill was persisted re-applies it; switching stores does not.
    if (code && (!appliedCodeRef.current
      || (appliedCodeRef.current.code === code && appliedCodeRef.current.storeId === storeId))) {
      appliedCodeRef.current = { code, storeId };
      window.history.replaceState(null, "", window.location.pathname);
      const norm = code.toLowerCase();
      const inDraft = parsed.find((x) => x.colors.some((c) =>
        c.pendingCode?.toLowerCase() === norm || Object.values(c.codes ?? {}).some((v) => v.toLowerCase() === norm)));
      const clash = items.find((i) => i.store_id === storeId && !i.archived && (i.sku ?? "").toLowerCase() === norm);
      if (inDraft) {
        setOpenKey(inDraft.key);
        setActiveColor(inDraft.colors[inDraft.colors.length - 1]?.key ?? null);
      } else if (clash) {
        toast.warning(t("scan.adoptDuplicate", { code, name: clash.name }));
        setOpenKey(parsed[0]?.key ?? null);
      } else {
        const c = { ...emptyColor(), pendingCode: code };
        const fresh: DraftProduct = { ...emptyProduct(), colors: [c] };
        parsed = [...parsed.filter((x) => !isBlankDraft(x)), fresh];
        setOpenKey(fresh.key);
        setActiveColor(c.key);
        toast.success(t("scan.adoptPending", { code }), { id: `adopt-${code}` });
      }
    } else {
      setOpenKey(parsed[0]?.key ?? null);
    }
    setDraft(parsed);
    // The count tally is kept per store on this device, like the draft,
    // so a receiving session survives leaving the screen.
    try {
      const rawCount = window.localStorage.getItem(countKey(storeId));
      const saved = rawCount ? (JSON.parse(rawCount) as { mode?: boolean; log?: CountEntry[] }) : null;
      setCountMode(!!saved?.mode);
      setCountLog(Array.isArray(saved?.log) ? saved.log : []);
    } catch { setCountMode(false); setCountLog([]); }
    setUnknownCode(null);
    setCountScanning(false);
    setLoadedStore(storeId);
    setShowErrors(false);
    // items/t only read for the one-time prefill above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeId]);
  useEffect(() => {
    if (!storeId || loadedStore !== storeId) return;
    try { window.localStorage.setItem(draftKey(storeId), JSON.stringify(draft)); } catch { /* quota */ }
  }, [draft, loadedStore, storeId]);
  useEffect(() => {
    if (!storeId || loadedStore !== storeId) return;
    try { window.localStorage.setItem(countKey(storeId), JSON.stringify({ mode: countMode, log: countLog })); } catch { /* quota */ }
  }, [countMode, countLog, loadedStore, storeId]);
  useEffect(() => {
    if (!focusRef.current) return;
    document.getElementById(focusRef.current)?.focus();
    focusRef.current = null;
  });
  // Scrolling the batch dismisses the keyboard.
  useEffect(() => {
    const dismiss = () => (document.activeElement as HTMLElement | null)?.blur?.();
    window.addEventListener("touchmove", dismiss, { passive: true });
    return () => window.removeEventListener("touchmove", dismiss);
  }, []);
  // Keep the newest variations in view inside the capped card.
  useEffect(() => {
    const el = varScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [openKey, newColorKey]);

  const updateProduct = (key: string, patch: Partial<DraftProduct>) =>
    setDraft((d) => d.map((p) => (p.key === key ? { ...p, ...patch, error: undefined } : p)));
  const updateColor = (pKey: string, cKey: string, patch: Partial<DraftColor>) =>
    setDraft((d) => d.map((p) => (p.key === pKey
      ? { ...p, error: undefined, colors: p.colors.map((c) => (c.key === cKey ? { ...c, ...patch } : c)) } : p)));
  const toggleSize = (p: DraftProduct, c: DraftColor, size: string) => {
    const qty = { ...c.qty };
    if (size in qty) { delete qty[size]; updateColor(p.key, c.key, { qty }); return; }
    qty[size] = "1";
    // A scanned code waiting for its size lands on the size just picked.
    if (c.pendingCode && !c.codes?.[size]) {
      updateColor(p.key, c.key, { qty, codes: { ...c.codes, [size]: c.pendingCode }, pendingCode: null });
      toast.success(t("scan.adopted", { code: c.pendingCode, label: [c.color, size].filter(Boolean).join(" ") || size }));
    } else {
      updateColor(p.key, c.key, { qty });
    }
  };
  const addVariation = (p: DraftProduct) => {
    const prev = p.colors[p.colors.length - 1];
    const c = emptyColor(prev ? { ...prev.qty } : {});
    focusRef.current = `color-${c.key}`;
    setActiveColor(c.key);
    setNewColorKey(c.key);
    window.setTimeout(() => setNewColorKey((k) => (k === c.key ? null : k)), 1600);
    updateProduct(p.key, { colors: [...p.colors, c] });
  };
  const addNew = () => {
    const p = emptyProduct();
    focusRef.current = `name-${p.key}`;
    setDraft((d) => [...d.filter((x) => !isBlank(x)), p]);
    setOpenKey(p.key);
    setActiveColor(p.colors[0].key);
  };
  const addSize = (p: DraftProduct, raw: string) => {
    const size = raw.trim().slice(0, 40);
    if (!size || p.sizes.some((s) => normalizeIdentity(s) === normalizeIdentity(size))) return;
    updateProduct(p.key, { sizes: [...p.sizes, size] });
  };

  /**
   * Scan-to-adopt: a maker's barcode (scanner gun or camera) becomes the
   * SKU of the variation being added — the open card's active color, on
   * its first picked size without a code yet. No size picked: the code
   * waits and lands on the size picked next. A code already used in this
   * store or elsewhere in the batch warns and changes nothing.
   */
  const adoptCode = (raw: string) => {
    const code = raw.trim();
    const p = draft.find((x) => x.key === openKey);
    if (!code || !p) return;
    const c = p.colors.find((x) => x.key === activeColor) ?? p.colors[p.colors.length - 1];
    if (!c) return;
    const norm = code.toLowerCase();
    const clash = items.find((i) => i.store_id === storeId && !i.archived && (i.sku ?? "").toLowerCase() === norm);
    if (clash) {
      scanBeep(false);
      toast.warning(t("scan.adoptDuplicate", { code, name: clash.name }));
      return;
    }
    const mine = c.pendingCode?.toLowerCase() === norm
      || Object.values(c.codes ?? {}).some((v) => v.toLowerCase() === norm);
    const elsewhere = draft.some((x) => x.colors.some((y) => y.key !== c.key && (
      y.pendingCode?.toLowerCase() === norm
      || Object.values(y.codes ?? {}).some((v) => v.toLowerCase() === norm))));
    if (elsewhere) {
      scanBeep(false);
      toast.warning(t("scan.adoptDuplicateDraft", { code }));
      return;
    }
    if (mine) { scanBeep(true); toast.success(t("scan.adopted", { code, label: c.color || p.name || code })); return; }
    const picked = p.sizes.filter((s) => s in c.qty);
    const size = picked.find((s) => !c.codes?.[s]);
    if (size) {
      updateColor(p.key, c.key, { codes: { ...c.codes, [size]: code } });
      scanBeep(true);
      toast.success(t("scan.adopted", { code, label: [p.name, c.color, size].filter(Boolean).join(" ") || size }));
    } else if (!picked.length && !c.pendingCode) {
      updateColor(p.key, c.key, { pendingCode: code });
      scanBeep(true);
      toast.success(t("scan.adoptPending", { code }));
    } else if (c.pendingCode) {
      scanBeep(false);
      toast.warning(t("scan.adoptPending", { code: c.pendingCode }));
    } else {
      scanBeep(false);
      toast.warning(t("scan.adoptAllCoded"));
    }
  };
  /**
   * Count mode: each scan (gun or camera) is +1 received for the matched
   * variation in the active store. A code on a draft variation raises
   * that size's batch quantity; a code on an item already in the store
   * joins the tally and lands in stock on "Add to stock" (so undo never
   * needs a stock removal). An unknown code opens the same sheet as the
   * Sell tab: copy it here, add it as a new item, or link it.
   */
  const countExisting = (item: Item, code: string) => {
    const label = [item.name, item.color, item.size].filter(Boolean).join(" ");
    const entry: CountEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      kind: "existing", code, label, itemId: item.id,
    };
    setCountLog((log) => [...log, entry]);
    scanBeep(true);
    toast.success(t("scan.counted", {
      label, count: countLog.filter((e) => e.kind === "existing" && e.itemId === item.id).length + 1,
    }), { id: `count-${item.id}` });
  };
  const countScan = (raw: string) => {
    const code = raw.trim();
    if (!code) return;
    const norm = code.toLowerCase();
    for (const p of draft) {
      for (const c of p.colors) {
        const size = Object.entries(c.codes ?? {}).find(([, v]) => v.toLowerCase() === norm)?.[0];
        if (size) {
          const label = [p.name, c.color, size].filter(Boolean).join(" ") || size;
          updateColor(p.key, c.key, { qty: { ...c.qty, [size]: String((parseInt(c.qty[size] || "0", 10) || 0) + 1) } });
          setOpenKey(p.key);
          setActiveColor(c.key);
          setCountLog((log) => [...log, {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            kind: "draft", code, label, productKey: p.key, colorKey: c.key, size,
          }]);
          scanBeep(true);
          toast.success(t("scan.counted", {
            label,
            count: countLog.filter((e) => e.kind === "draft" && e.productKey === p.key && e.colorKey === c.key && e.size === size).length + 1,
          }), { id: `count-${p.key}-${c.key}-${size}` });
          return;
        }
        if (c.pendingCode?.toLowerCase() === norm) {
          setOpenKey(p.key);
          setActiveColor(c.key);
          scanBeep(false);
          toast.warning(t("scan.adoptPending", { code: c.pendingCode }));
          return;
        }
      }
    }
    const item = items.find((i) => i.store_id === storeId && !i.archived && (i.sku ?? "").toLowerCase() === norm);
    if (item) { countExisting(item, code); return; }
    scanBeep(false);
    setUnknownCode(code);
  };
  const undoLastScan = () => {
    const last = countLog[countLog.length - 1];
    if (!last) return;
    setCountLog((log) => log.slice(0, -1));
    if (last.kind === "draft" && last.productKey && last.colorKey && last.size) {
      const p = draft.find((x) => x.key === last.productKey);
      const c = p?.colors.find((x) => x.key === last.colorKey);
      if (p && c) {
        updateColor(p.key, c.key, {
          qty: { ...c.qty, [last.size]: String(Math.max(0, (parseInt(c.qty[last.size] || "0", 10) || 0) - 1)) },
        });
      }
    }
    toast.success(last.kind === "copied" ? t("scan.countCopiedUndo") : t("scan.countUndone", { label: last.label }));
  };
  const pendingReceived = countLog.filter((e) => e.kind === "existing");
  const applyReceived = async () => {
    if (!pendingReceived.length || applyingBusy.current) return;
    applyingBusy.current = true;
    setApplying(true);
    const byItem = new Map<string, { quantity: number; entryIds: string[] }>();
    for (const e of pendingReceived) {
      const g = byItem.get(e.itemId!) ?? { quantity: 0, entryIds: [] };
      g.quantity += 1;
      g.entryIds.push(e.id);
      byItem.set(e.itemId!, g);
    }
    const done = new Set<string>();
    let added = 0;
    const patched: Item[] = [];
    for (const [itemId, { quantity, entryIds }] of byItem) {
      // Same tally = same request id: retrying after a lost response
      // does not add the received stock twice (F-14).
      const res = await actions.addStock({
        itemId, quantity,
        requestId: countRequestIds.idFor(`${itemId}|${[...entryIds].sort().join(",")}`),
      });
      if (res.ok) {
        done.add(itemId); added += quantity;
        const prev = items.find((i) => i.id === itemId);
        if (prev && typeof res.data === "number") {
          patched.push({ ...prev, quantity: res.data, stock_status: stockStatusOf(res.data, prev.low_stock_threshold) });
        }
      } else toast.error(res.error);
    }
    applyingBusy.current = false;
    setApplying(false);
    if (done.size) {
      mergeItems(patched);
      setCountLog((log) => log.filter((e) => !(e.kind === "existing" && done.has(e.itemId!))));
      toast.success(t("scan.countApplied", { count: added }));
    }
    if (done.size < byItem.size) toast.warning(t("scan.countApplyFailed"));
  };
  const countTally = useMemo(() => {
    const groups = new Map<string, { label: string; kind: CountEntry["kind"]; count: number }>();
    for (const e of countLog) {
      const key = `${e.kind}|${e.itemId ?? `${e.productKey}|${e.colorKey}|${e.size}`}|${e.label}`;
      const g = groups.get(key) ?? { label: e.label, kind: e.kind, count: 0 };
      g.count++;
      groups.set(key, g);
    }
    return [...groups.values()];
  }, [countLog]);

  // The gun belongs to this screen (QuickSell stands down on this page):
  // scan-to-adopt normally, +1 received in count mode. Paused while a
  // dialog owns the screen; focus never moves.
  useScannerGun(countMode ? countScan : adoptCode,
    !pickerOpen && !pasteOpen && !saving && !applying && unknownCode === null
    && (countMode || !!openKey));

  const existingProducts = useMemo(
    () => groupProducts(items.filter((i) => i.store_id === storeId && !i.archived)),
    [items, storeId],
  );
  const addExisting = (name: string) => {
    const prod = existingProducts.find((x) => x.name === name);
    if (!prod) return;
    const byColor = new Map<string, { size: string; quantity: number }[]>();
    for (const v of prod.variants) {
      const color = v.color ?? "";
      byColor.set(color, [...(byColor.get(color) ?? []), { size: v.size ?? "", quantity: v.quantity }]);
    }
    const sizes = [...new Set([...prod.variants.map((v) => v.size).filter(Boolean) as string[]])];
    const c = emptyColor();
    const p: DraftProduct = {
      ...emptyProduct(),
      name: prod.name,
      altName: prod.alt_name ?? "",
      price: centsToInput(usualPrice(prod.variants)),
      cost: centsToInput(usualPrice(prod.variants, "cost_cents")),
      category: prod.category ?? "",
      sizes: sizes.length ? sizes : [...emptyProduct().sizes],
      colors: [c],
      existing: {
        image_path: prod.image_path,
        colors: [...byColor.entries()].map(([color, sz]) => ({ color, sizes: sz })),
      },
    };
    setDraft((d) => [...d.filter((x) => !isBlank(x)), p]);
    setOpenKey(p.key);
    setActiveColor(c.key);
    setPickerOpen(false);
    setPickerQ("");
    focusRef.current = `color-${c.key}`;
  };

  const problems = (p: DraftProduct) => {
    const out: string[] = [];
    if (!p.name.trim()) out.push(t("bulk.needName"));
    if (p.name.trim().length > 200) out.push(t("validation.nameTooLong"));
    if (p.category.trim().length > 100) out.push(t("validation.categoryTooLong"));
    const price = parseMoneyToCents(p.price || "x");
    if (!p.price.trim() || Number.isNaN(price)) out.push(t("bulk.needPrice"));
    else if (price > 100_000_000) out.push(t("validation.priceTooBig"));
    const cost = p.cost.trim() ? parseMoneyToCents(p.cost) : 0;
    if (p.cost.trim() && Number.isNaN(cost)) out.push(t("form.priceFormat"));
    else if (cost > 100_000_000) out.push(t("validation.priceTooBig"));
    if (p.colors.length === 0) out.push(t("bulk.needColor"));
    if ((p.colors.length > 1 || p.existing) && p.colors.some((c) => !c.color.trim())) out.push(t("bulk.needColorName"));
    if (p.colors.some((c) => c.color.trim().length > 40)) out.push(t("validation.colorTooLong"));
    if (p.sizes.some((sz) => sz.trim().length > 40)) out.push(t("validation.sizeTooLong"));
    if (p.colors.some((c) => colorPieces(c).some(([, q]) => {
      const n = parseInt(q || "0", 10);
      return !Number.isFinite(n) || n < 0 || n > 100000;
    }))) out.push(t("validation.qtyTooBig"));
    if (p.existing) {
      const taken = new Set(p.existing.colors.map((c) => normalizeIdentity(c.color)));
      if (p.colors.some((c) => taken.has(normalizeIdentity(c.color)))) out.push(t("bulk.needNewColor"));
    }
    if (p.colors.some((c) => colorPieces(c).length === 0)) out.push(t("bulk.needSizes"));
    for (const c of p.colors) if (c.pendingCode) out.push(t("scan.adoptPending", { code: c.pendingCode }));
    const myCodes = p.colors.flatMap((c) => Object.entries(c.codes ?? {})
      .filter(([size]) => size in c.qty).map(([, v]) => v));
    for (const code of myCodes) {
      const norm = code.toLowerCase();
      if (items.some((i) => i.store_id === storeId && !i.archived && (i.sku ?? "").toLowerCase() === norm)
        || draft.some((x) => x.key !== p.key && x.colors.some((y) =>
          Object.values(y.codes ?? {}).some((v) => v.toLowerCase() === norm) || y.pendingCode?.toLowerCase() === norm))
        || myCodes.filter((v) => v.toLowerCase() === norm).length > 1) {
        out.push(t("scan.duplicateInStore", { code }));
        break;
      }
    }
    if (p.colors.reduce((n, c) => n + colorPieces(c).length, 0) > 60) out.push(t("bulk.tooMany"));
    return out;
  };
  const isBlank = isBlankDraft;
  const filled = draft.filter((p) => !isBlank(p));
  const totals = useMemo(() => ({
    products: filled.length,
    units: filled.reduce((n, p) => n + p.colors.reduce((m, c) => m + colorUnits(c), 0), 0),
  }), [filled]);

  const saveAll = async () => {
    if (!store || savingBusy.current) return;
    setShowErrors(true);
    if (filled.length === 0) { toast.error(t("bulk.nothingToSave")); return; }
    const bad = filled.find((p) => problems(p).length);
    if (bad) { setOpenKey(bad.key); toast.error(t("form.fillRequired")); return; }
    const zero = filled.filter((p) => parseMoneyToCents(p.price) === 0);
    if (zero.length && !window.confirm(t("bulk.confirmZero", { list: zero.map((p) => p.name).join(", ") }))) return;

    // Mint stable row ids per variation and persist them with the draft
    // BEFORE saving (F-14): if the response is lost after the save
    // committed, the retry sends the same ids and the card clears as
    // already-saved instead of duplicating or erroring.
    const savingStoreId = store.id;
    const picksOf = (p: DraftProduct): StorePicks => p.storePicks ?? {};
    const withIds = filled.map((p) => {
      const saveIds = { ...(p.saveIds ?? {}) };
      for (const sid of pickedStoreIds(editable, picksOf(p), savingStoreId)) {
        for (const c of p.colors) {
          for (const [size] of colorPieces(c)) {
            const key = `${sid}|${normalizeIdentity(c.color)}|${normalizeIdentity(size)}`;
            const legacy = `${normalizeIdentity(c.color)}|${normalizeIdentity(size)}`;
            if (!saveIds[key]) {
              saveIds[key] = sid === savingStoreId && saveIds[legacy]
                ? saveIds[legacy] : crypto.randomUUID();
            }
          }
        }
      }
      return { ...p, saveIds };
    });
    const draftWithIds = draft.map((p) => withIds.find((x) => x.key === p.key) ?? p);
    setDraft(draftWithIds);
    try {
      window.localStorage.setItem(draftKey(savingStoreId), JSON.stringify(draftWithIds));
    } catch { /* quota */ }

    savingBusy.current = true;
    setSaving(true);
    // One batched call for every card (BIN-13); returned rows merge into
    // catalog state so picker/clash/count/copy see them at once (BIN-04).
    const cards = withIds.map((p) => {
      const itemPhoto = p.colors.find((x) => x.photo)?.photo ?? p.photo ?? p.existing?.image_path ?? null;
      const picks = picksOf(p);
      return pickedStoreIds(editable, picks, savingStoreId).flatMap((sid) =>
        p.colors.flatMap((c) => colorPieces(c).map(([size, q]) => ({
          id: p.saveIds?.[`${sid}|${normalizeIdentity(c.color)}|${normalizeIdentity(size)}`],
          store_id: sid, name: p.name.trim(), category: p.category.trim(), color: c.color.trim(), size,
          sku: c.codes?.[size] ?? "", price_cents: parseMoneyToCents(p.price), cost_cents: p.cost.trim() ? parseMoneyToCents(p.cost) : 0,
          quantity: sid !== savingStoreId && picks[sid]?.qty
            ? parseInt(picks[sid].qty, 10) || 0
            : parseInt(q || "0", 10) || 0,
          low_stock_threshold: 1,
          image_path: itemPhoto, variation_image_path: c.photo,
          alt_name: p.altName?.trim() ? p.altName.trim() : null,
        }))));
    });
    const res = await actions.createItemsBatch(cards);
    let savedProducts = 0, savedVariations = 0, alreadySavedProducts = 0;
    const skipped: string[] = [];
    const storeLines: string[] = [];
    let altNotSaved = false;
    const remaining: DraftProduct[] = [];
    const savedKeys = new Set<string>();
    if (!res.ok) {
      remaining.push(...withIds.map((p) => ({ ...p, error: res.error })));
    } else {
      const merged: Item[] = [];
      withIds.forEach((p, i) => {
        const card = res.data?.cards[i];
        if (card?.ok) {
          if (card.altUnavailable) altNotSaved = true;
          for (const o of card.perStore ?? []) {
            if (o.failed) storeLines.push(t("stores.outcomeFailed", { name: o.storeName, reason: o.failed }));
            else if (o.skipped.length) storeLines.push(`${p.name} — ${t("stores.outcomeSkipped", { name: o.storeName, list: o.skipped.join(", ") })}`);
            else if (o.added && (card.perStore?.length ?? 0) > 1) {
              storeLines.push(`${p.name} — ${t("stores.outcomeAdded", { name: o.storeName, count: o.added })}`);
            }
          }
          merged.push(...card.items);
          if (card.partial) {
            // Some picked store failed: keep the card for a safe retry
            // (saved variations skip), with the exact per-store summary.
            remaining.push({
              ...p,
              error: (card.perStore ?? []).filter((o) => o.failed)
                .map((o) => t("stores.outcomeFailed", { name: o.storeName, reason: o.failed }))
                .join(" · "),
            });
            savedVariations += card.added;
          } else {
            savedKeys.add(p.key);
            if (card.alreadySaved) alreadySavedProducts++;
            else {
              savedProducts++; savedVariations += card.added;
              if (!(card.perStore?.length)) skipped.push(...card.skipped.map((x) => `${p.name} ${x}`));
            }
          }
        } else {
          remaining.push({ ...p, error: card && !card.ok ? card.error : t("errors.generic") });
        }
      });
      mergeItems(merged);
    }
    savingBusy.current = false;
    setSaving(false);
    setShowErrors(false);
    const next = remaining.length ? remaining : [emptyProduct()];
    if (storeIdRef.current !== savingStoreId) {
      // Store switched mid-save (BIN-19): the result belongs to the old
      // store's draft — write it there, never over the current store's.
      try {
        window.localStorage.setItem(draftKey(savingStoreId), JSON.stringify(next));
        const rawCount = window.localStorage.getItem(countKey(savingStoreId));
        if (rawCount) {
          const savedCount = JSON.parse(rawCount) as { mode?: boolean; log?: CountEntry[] };
          const log = (savedCount.log ?? []).filter(
            (e) => !(e.kind === "draft" && e.productKey && savedKeys.has(e.productKey)));
          window.localStorage.setItem(countKey(savingStoreId), JSON.stringify({ ...savedCount, log }));
        }
      } catch { /* quota */ }
    } else {
      setCountLog((log) => log.filter(
        (e) => !(e.kind === "draft" && e.productKey && savedKeys.has(e.productKey))));
      setDraft(next);
      setOpenKey(next[0].key);
    }
    if (savedProducts) toast.success(t("bulk.saved", { count: savedProducts, variations: savedVariations }));
    if (alreadySavedProducts) toast.success(t("bulk.alreadySaved"));
    if (storeLines.length) toast.warning(storeLines.join(" · "), { duration: 12000 });
    if (altNotSaved) toast.warning(t("altName.notSavedYet"), { duration: 10000 });
    if (skipped.length) toast.warning(t("bulk.skipped", { list: skipped.join(", ") }), { duration: 10000 });
    if (remaining.length) toast.error(t("bulk.someFailed", { count: remaining.length }));
  };

  const parsed = useMemo(() => parsePaste(pasteText), [pasteText]);
  const usePasted = () => {
    const ok = parsed.filter((l) => l.name);
    if (!ok.length) { toast.error(t("bulk.pasteNothing")); return; }
    setDraft((d) => mergeParsed(d, ok));
    setPasteText("");
    setPasteOpen(false);
    toast.success(t("bulk.pasteAdded", { count: ok.length }));
  };

  if (!editable.length) {
    return (
      <div className="rounded-lg border bg-card px-4 py-6">
        <EmptyState title={t("bulk.noStores")} icon={<Sheet className="size-8" strokeWidth={1.5} />} />
      </div>
    );
  }

  const pickerList = existingProducts.filter((p) =>
    matchesSearch(pickerQ, [
      p.name, p.alt_name, searchableCategory(p.category),
      ...p.variants.flatMap((v) => [searchableName(v.color), searchableName(v.size), v.sku, v.brand, searchableTags(v.tags)]),
    ])
    && !draft.some((d) => d.existing && normalizeIdentity(d.name) === normalizeIdentity(p.name)));

  return (
    <div className="mx-auto -mt-3 grid w-full max-w-2xl gap-2 pb-24"
      onPointerDown={(e) => {
        // Dismiss the keyboard as soon as anything but a field is tapped.
        const el = e.target as HTMLElement;
        if (!el.closest("input, textarea, select, label")) (document.activeElement as HTMLElement | null)?.blur?.();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") (e.target as HTMLElement).blur();
      }}>
      <ColorSuggestions />
      <datalist id="setup-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
      <Link href="/inventory" className="inline-flex min-h-8 w-fit items-center gap-1 text-[0.8125rem] text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-5 rtl:rotate-180" strokeWidth={1.5} /> {t("nav.inventory")}
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <h1 className="text-[1.625rem] font-bold leading-tight tracking-tight">{t("bulk.title")}</h1>
          <p className="text-[0.8125rem] text-brand-meta">{t("bulk.batchMeta", { count: Math.max(filled.length, 1) })}</p>
        </div>
        <button type="button" onClick={() => setPasteOpen((o) => !o)}
          className="press min-h-8 max-w-full rounded-full px-2 pb-1 text-start text-[0.8125rem] font-semibold text-primary">
          {t("bulk.pasteLink")}
        </button>
      </div>

      {pasteOpen && (
        <div className="grid gap-3 rounded-2xl bg-card p-3">
          <p className="text-sm text-muted-foreground">{t("bulk.pasteHelp")}</p>
          <pre dir="ltr" className="overflow-x-auto rounded-md bg-muted px-3 py-2 text-xs">{"Polly, White, 120, S1 M2 L1\nPolly, Black, 120, S2 M3\nBeanie, Grey, 45, 10"}</pre>
          <textarea
            dir="auto" value={pasteText} onChange={(e) => setPasteText(e.target.value)}
            placeholder={t("bulk.pastePlaceholder")}
            className="min-h-32 w-full rounded-lg border bg-card p-3 font-mono text-sm leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
          />
          {parsed.length > 0 && (
            <>
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-sm">
                  <tbody className="divide-y">
                    {parsed.map((l) => (
                      <tr key={l.line}>
                        <td className="p-2"><bdi>{l.name || "—"}</bdi></td>
                        <td className="p-2"><bdi>{l.color || "—"}</bdi></td>
                        <td className="p-2 tabular-nums">{l.price || "—"}</td>
                        <td className="p-2 text-xs">{l.sizes.map((s) => `${s.size} ${s.qty}`).join(" · ") || "—"}</td>
                        <td className="p-2 text-xs font-semibold">
                          {l.warnings.length === 0
                            ? <span className="text-primary">✓</span>
                            : <span className="text-brand-olive">{l.warnings.map((w) => t(`bulk.warn_${w}`)).join(", ")}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Button size="lg" className="w-full" onClick={usePasted}>{t("bulk.pasteToCards", { count: parsed.filter((l) => l.name).length })}</Button>
            </>
          )}
        </div>
      )}

      <fieldset disabled={saving} aria-busy={saving} className="m-0 min-w-0 border-0 p-0">
      <ul className="grid gap-2">
        {draft.map((p, pi) => {
          const open = openKey === p.key;
          const issues = showErrors && !isBlank(p) ? problems(p) : [];
          const done = !isBlank(p) && problems(p).length === 0;
          const units = p.colors.reduce((n, c) => n + colorUnits(c), 0);
          const thumb = itemImageUrl(p.colors.find((x) => x.photo)?.photo ?? p.photo ?? p.existing?.image_path);
          const priceCents = parseMoneyToCents(p.price || "x");
          const current = p.colors.find((c) => c.key === activeColor) ?? p.colors[p.colors.length - 1];
          const totalVariations = (p.existing?.colors.length ?? 0) + p.colors.length;
          const earlier = Math.max(0, totalVariations - VISIBLE_VARIATIONS);
          return (
            <li key={p.key} className={cn("overflow-hidden rounded-2xl bg-card shadow-[0_1px_2px_rgba(19,63,46,0.05)]",
              open && "border-2 border-primary shadow-[0_2px_10px_rgba(19,63,46,0.10)]",
              (issues.length || p.error) && "ring-1 ring-destructive/60")}>
              <button type="button" aria-expanded={open}
                onClick={() => { setOpenKey(open ? null : p.key); if (!open) setActiveColor(p.colors[p.colors.length - 1]?.key ?? null); }}
                className={cn("press flex w-full items-center gap-2.5 px-3 text-start", open ? "min-h-14 pb-1 pt-2.5" : "min-h-16 py-2.5")}>
                <span className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-xl bg-brand-pale text-primary">
                  {thumb
                    // eslint-disable-next-line @next/next/no-img-element -- user photos; no image optimizer on Workers
                    ? <img src={thumb} alt="" className="size-full object-cover" />
                    : <ImagePlus className="size-5" strokeWidth={1.5} aria-hidden />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <bdi className="truncate text-base font-semibold leading-tight">{p.name.trim() || t("bulk.productN", { n: pi + 1 })}</bdi>
                    <span className={cn("shrink-0 rounded-full px-1.5 py-0.5 text-[0.625rem] font-extrabold tracking-wide",
                      done ? "bg-brand-ink text-white" : p.existing ? "bg-brand-mint text-primary" : "bg-brand-yellow text-brand-ink")}>
                      {done ? t("bulk.badgeDone") : p.existing ? t("bulk.badgeExisting") : t("bulk.badgeNew")}
                    </span>
                  </span>
                  <span className="block text-[0.8125rem] leading-tight tabular-nums text-brand-meta">
                    {p.existing
                      ? `${t("bulk.newColorsCount", { count: p.colors.length })} · ${t("bulk.pcs", { count: units })}`
                      : `${t("bulk.colorsCount", { count: p.colors.length })} · ${t("bulk.pcs", { count: units })}`}
                  </span>
                </span>
                {!Number.isNaN(priceCents) && p.price.trim() && (
                  <span className="shrink-0 text-[0.9375rem] font-bold tabular-nums">{formatMoney(priceCents)}</span>
                )}
                <ChevronDown aria-hidden strokeWidth={2}
                  className={cn("size-5 shrink-0 text-brand-meta transition-transform duration-300", open && "rotate-180")} />
              </button>

              {open && (
                <div className="px-3 pb-3 pt-1">
                  {/* Name + Price, then Category + Cost + photo icon: 48px cream fields. */}
                  <div className="mb-2 flex gap-2">
                    <label className="min-h-12 min-w-0 flex-1 rounded-xl border border-brand-sand bg-[#f6f5f0] px-2.5 py-1.5">
                      <span className="block text-[0.625rem] font-bold uppercase tracking-wide text-brand-meta">{t("bulk.colProduct")}</span>
                      <input id={`name-${p.key}`} value={p.name} disabled={!!p.existing} dir="auto"
                        onChange={(e) => updateProduct(p.key, { name: e.target.value })}
                        placeholder={t("bulk.namePlaceholder")} maxLength={200}
                        aria-invalid={showErrors && !p.name.trim()}
                        className="w-full bg-transparent text-[0.9375rem] font-semibold outline-none placeholder:font-normal placeholder:text-brand-meta disabled:opacity-70" />
                    </label>
                    <label className="min-h-12 w-[5.75rem] shrink-0 rounded-xl border border-brand-sand bg-[#f6f5f0] px-2.5 py-1.5">
                      <span className="block text-[0.625rem] font-bold uppercase tracking-wide text-brand-meta">{t("bulk.price")} ₪</span>
                      <input inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" value={p.price} disabled={!!p.existing}
                        onChange={(e) => updateProduct(p.key, { price: e.target.value })}
                        placeholder="0" maxLength={12} aria-label={t("form.priceLabel")} aria-invalid={showErrors && !p.price.trim()}
                        className="w-full bg-transparent text-[0.9375rem] font-semibold tabular-nums outline-none placeholder:font-normal placeholder:text-brand-meta disabled:opacity-70" />
                    </label>
                    <button type="button" aria-label={t("bulk.removeProduct", { name: p.name || pi + 1 })}
                      onClick={() => setDraft((d) => (d.length > 1 ? d.filter((x) => x.key !== p.key) : [emptyProduct()]))}
                      className="press grid w-9 shrink-0 place-items-center self-center text-brand-meta">
                      <Trash2 className="size-4.5" strokeWidth={1.5} aria-hidden />
                    </button>
                  </div>
                  <div className="mb-1 flex gap-2">
                    <label className="min-h-12 min-w-0 flex-1 rounded-xl border border-brand-sand bg-[#f6f5f0] px-2.5 py-1.5">
                      <span className="block text-[0.625rem] font-bold uppercase tracking-wide text-brand-meta">{t("fields.category")}</span>
                      <input list="setup-categories" value={p.category} disabled={!!p.existing}
                        onChange={(e) => updateProduct(p.key, { category: e.target.value })}
                        placeholder="—" maxLength={100}
                        className="w-full bg-transparent text-[0.9375rem] font-semibold outline-none placeholder:font-normal placeholder:text-brand-meta disabled:opacity-70" />
                    </label>
                    <label className="min-h-12 w-[5.75rem] shrink-0 rounded-xl border border-brand-sand bg-[#f6f5f0] px-2.5 py-1.5">
                      <span className="block text-[0.625rem] font-bold uppercase tracking-wide text-brand-meta">{t("bulk.cost")}</span>
                      <input inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" value={p.cost} disabled={!!p.existing}
                        onChange={(e) => updateProduct(p.key, { cost: e.target.value })}
                        placeholder="0" maxLength={12} aria-label={t("form.costLabel")}
                        className="w-full bg-transparent text-[0.9375rem] font-semibold tabular-nums outline-none placeholder:font-normal placeholder:text-brand-meta disabled:opacity-70" />
                    </label>
                    {/* One photo icon: saves to the variation being added. */}
                    <div className="grid min-h-12 w-[5.75rem] shrink-0 place-items-center rounded-xl border border-brand-sand bg-[#f6f5f0] px-2.5 py-1.5">
                      {current && (
                        <SizePhotoButton
                          value={current.photo}
                          label={current.color || p.name || t("bulk.productN", { n: pi + 1 })}
                          businessId={store?.business_id}
                          storeId={storeId}
                          onChange={(photo) => updateColor(p.key, current.key, { photo })}
                          className="size-8"
                        />
                      )}
                    </div>
                  </div>

                  {/* Variations: capped scroll area, last two fully visible. */}
                  <div className="relative">
                    {earlier > 0 && (
                      <>
                        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-10 h-11 bg-gradient-to-b from-card to-transparent" />
                        <button type="button"
                          onClick={() => varScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
                          className="press absolute left-1/2 top-0.5 z-20 min-h-7 -translate-x-1/2 whitespace-nowrap rounded-full bg-brand-ink px-3 text-xs font-bold text-white shadow">
                          {t("bulk.earlierVariations", { count: earlier })}
                        </button>
                      </>
                    )}
                    <div ref={varScrollRef} className="max-h-[11.5rem] overflow-y-auto overscroll-contain">
                      {p.existing?.colors.map((ec) => (
                        <div key={`ex-${ec.color}`} className="flex items-center gap-2 border-t border-[#f0ede1] py-[0.4375rem] opacity-55">
                          <span aria-hidden className="size-[1.125rem] shrink-0 rounded-full border border-black/10 bg-brand-sand" />
                          <bdi className="w-16 shrink-0 truncate text-sm font-semibold">{ec.color || t("common.noColor")}</bdi>
                          <span className="text-xs text-brand-meta">{t("bulk.inStore")}</span>
                          <span className="ms-auto text-xs tabular-nums text-brand-meta">
                            {ec.sizes.map((sz) => `${sz.size || "·"} ${sz.quantity}`).join(" · ")}
                          </span>
                        </div>
                      ))}
                      {p.colors.map((c) => (
                        <div key={c.key} className={cn("flex items-center gap-2 border-t border-[#f0ede1] py-[0.4375rem] transition-colors duration-700",
                          c.key === newColorKey && "-mx-2 rounded-xl bg-brand-pale px-2 shadow-[inset_0_0_0_1.5px_var(--color-brand-yellow)]")}>
                          <span aria-hidden className="size-[1.125rem] shrink-0 rounded-full border border-black/10 bg-brand-sand" />
                          <input id={`color-${c.key}`} value={c.color}
                            onFocus={() => setActiveColor(c.key)}
                            onChange={(e) => updateColor(p.key, c.key, { color: e.target.value })}
                            placeholder={t("bulk.colorPlaceholder")} aria-label={t("fields.color")} maxLength={40} dir="auto" list={COLOR_LIST_ID} autoComplete="off"
                            className="w-16 shrink-0 bg-transparent text-sm font-semibold outline-none placeholder:font-normal placeholder:text-brand-meta" />
                          <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto overscroll-x-contain pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                            {p.sizes.map((size) => {
                              const on = size in c.qty;
                              return (
                                <div key={size} className="w-[4.75rem] shrink-0 rounded-[0.625rem] bg-[#f6f5f0] px-0.5 pb-1 pt-0.5 text-center">
                                  <button type="button" aria-pressed={on} onClick={() => { setActiveColor(c.key); toggleSize(p, c, size); }}
                                    className={cn("block w-full text-[0.625rem] font-extrabold leading-tight", on ? "text-brand-meta" : "text-brand-meta/50")}>
                                    {size}
                                  </button>
                                  {on ? (
                                    <span className="flex items-center justify-between">
                                      <button type="button" aria-label={`${t("picker.quantityFor", { size })} −`}
                                        disabled={Number(c.qty[size] || 0) <= 0}
                                        onClick={() => updateColor(p.key, c.key, { qty: { ...c.qty, [size]: String(Math.max(0, Number(c.qty[size] || 0) - 1)) } })}
                                        className="press grid h-7 w-[1.375rem] place-items-center text-base font-bold text-primary disabled:opacity-30">−</button>
                                      <input type="number" inputMode="numeric" pattern="[0-9]*" min={0} max={100000} value={c.qty[size]}
                                        aria-label={t("picker.quantityFor", { size })}
                                        onFocus={(e) => { setActiveColor(c.key); e.target.select(); }}
                                        onChange={(e) => updateColor(p.key, c.key, { qty: { ...c.qty, [size]: e.target.value.replace(/\D/g, "").slice(0, 6) } })}
                                        className="h-7 w-7 min-w-0 bg-transparent text-center text-base font-bold tabular-nums outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" />
                                      <button type="button" aria-label={`${t("picker.quantityFor", { size })} +`}
                                        onClick={() => updateColor(p.key, c.key, { qty: { ...c.qty, [size]: String(Math.min(100000, Number(c.qty[size] || 0) + 1)) } })}
                                        className="press grid h-7 w-[1.375rem] place-items-center text-base font-bold text-primary">+</button>
                                    </span>
                                  ) : (
                                    <button type="button" aria-label={t("picker.quantityFor", { size })}
                                      onClick={() => { setActiveColor(c.key); toggleSize(p, c, size); }}
                                      className="press grid h-7 w-full place-items-center text-sm text-brand-meta/50">·</button>
                                  )}
                                </div>
                              );
                            })}
                            <AddSize onAdd={(sz) => addSize(p, sz)} />
                          </div>
                          <button type="button" aria-label={t("bulk.removeColor", { color: c.color || "—" })}
                            onClick={() => updateProduct(p.key, { colors: p.colors.filter((x) => x.key !== c.key) })}
                            className="press grid size-7 shrink-0 place-items-center text-brand-meta">
                            <X className="size-4" strokeWidth={1.5} aria-hidden />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="mt-0.5 flex items-center justify-between gap-2 border-t border-[#f0ede1] pt-2">
                    <span className="text-xs tabular-nums text-brand-meta">
                      {totalVariations > VISIBLE_VARIATIONS
                        ? t("bulk.showingLast", { shown: VISIBLE_VARIATIONS, total: totalVariations })
                        : ""}
                    </span>
                    <button type="button" onClick={() => addVariation(p)}
                      className="press min-h-11 rounded-xl bg-brand-yellow px-4 text-[0.9375rem] font-extrabold text-brand-ink">
                      {t("bulk.addVariationBtn")}
                    </button>
                  </div>


                  {duplicateVariations(p).length > 0 && (
                    <div role="alert" className="mt-2 grid gap-1.5 rounded-xl bg-brand-pale px-3 py-2">
                      <p className="text-xs font-medium text-brand-ink">
                        {t("bulk.duplicateColor", { list: duplicateVariations(p).join(", ") })}
                      </p>
                      {mergeDuplicateColors(p) && (
                        <button type="button"
                          onClick={() => {
                            const merged = mergeDuplicateColors(p);
                            if (merged) updateProduct(p.key, { colors: merged.colors });
                          }}
                          className="press min-h-9 w-fit rounded-lg bg-brand-yellow px-3 text-xs font-extrabold text-brand-ink">
                          {t("bulk.mergeDuplicates")}
                        </button>
                      )}
                    </div>
                  )}

                  {/* More: scan actions folded away by default so the card
                      stays product + variations. Count in progress shows
                      its tally on the collapsed row. */}
                  <div className="mt-1 border-t border-[#f0ede1]" data-testid="quick-more">
                    <button type="button" aria-expanded={moreOpenKey === p.key}
                      onClick={() => setMoreOpenKey(moreOpenKey === p.key ? null : p.key)}
                      className="press flex min-h-11 w-full items-center gap-2 text-start">
                      <Ellipsis className="size-5 text-brand-meta" strokeWidth={1.5} aria-hidden />
                      <span className="text-sm font-semibold text-brand-ink">{t("nav.more")}</span>
                      {extraStoresLabel((count) => t("stores.plusStores", { count }), editable, p.storePicks ?? {}, storeId) && (
                        <span className="rounded-full bg-brand-mint px-2 py-0.5 text-xs font-bold text-primary">
                          {extraStoresLabel((count) => t("stores.plusStores", { count }), editable, p.storePicks ?? {}, storeId)}
                        </span>
                      )}
                      {(countMode || countLog.length > 0) && (
                        <span className="rounded-full bg-brand-yellow px-2 py-0.5 text-xs font-extrabold tabular-nums text-brand-ink">
                          {t("scan.countTotal", { count: countLog.length })}
                        </span>
                      )}
                      <ChevronDown aria-hidden strokeWidth={2}
                        className={cn("ms-auto size-4 text-brand-meta transition-transform duration-300", moreOpenKey === p.key && "rotate-180")} />
                    </button>
                    {moreOpenKey === p.key && (
                      <div className="grid pb-1" data-testid="count-mode">
                        <div className="grid gap-3 border-t border-[#f0ede1] py-2">
                          <StorePicker
                            stores={editable}
                            activeStoreId={storeId}
                            picks={p.storePicks ?? {}}
                            activeQty={false}
                            employeeNote={!isOwner}
                            onChange={(storePicks) => updateProduct(p.key, { storePicks })}
                          />
                          <AltNameField
                            compact
                            id={`alt-${p.key}`}
                            name={p.name}
                            value={p.altName ?? ""}
                            enabled={items.length === 0 || altNamesEnabled(items)}
                            onChange={(altName) => updateProduct(p.key, { altName })}
                          />
                        </div>
                        <button type="button" aria-pressed={countMode}
                          onClick={() => { setCountMode((m) => !m); setCountScanning(false); setScanningKey(null); }}
                          className={cn("press flex min-h-11 items-center gap-2.5 border-t border-[#f0ede1] py-1 text-start", countMode && "text-primary")}>
                          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-mint text-primary">
                            <ScanLine className="size-4.5" strokeWidth={1.5} aria-hidden />
                          </span>
                          <span className="flex-1 text-sm font-semibold">{t("scan.countScanButton")}</span>
                          {countLog.length > 0 && (
                            <span className="rounded-full bg-brand-yellow px-2 py-0.5 text-xs font-extrabold tabular-nums text-brand-ink">{countLog.length}</span>
                          )}
                          <ChevronRight aria-hidden strokeWidth={2} className="size-4 text-brand-meta rtl:rotate-180" />
                        </button>
                        {countMode && (
                          <div className="grid gap-2 pb-2 ps-10">
        {countTally.length === 0
          ? <p className="text-sm text-brand-meta">{t("scan.countEmpty")}</p>
          : (
            <ul className="grid divide-y divide-[#f0ede1]" data-testid="count-tally">
              {countTally.map((g) => (
                <li key={`${g.kind}-${g.label}`} className="flex min-h-11 items-center gap-2 py-1.5">
                  <span className="min-w-0 flex-1">
                    <bdi className="block truncate text-sm font-semibold">{g.label}</bdi>
                    <span className="block text-xs text-brand-meta">
                      {t(g.kind === "draft" ? "scan.countInBatch" : g.kind === "copied" ? "scan.countAlreadyIn" : "scan.countToStock")}
                    </span>
                  </span>
                  <span className="shrink-0 text-base font-extrabold tabular-nums">×{g.count}</span>
                </li>
              ))}
            </ul>
          )}
        <div className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={countScanning}
            onClick={() => setCountScanning((v) => !v)}
            className={cn("press flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 text-sm font-bold",
              countScanning ? "bg-brand-ink text-white" : "bg-[#efece2] text-brand-ink")}>
            <ScanLine className="size-5" strokeWidth={1.5} aria-hidden /> {t("scan.countScanButton")}
          </button>
          <button type="button" disabled={!countLog.length || applying} onClick={undoLastScan}
            className="press flex min-h-11 items-center gap-1.5 rounded-xl bg-[#efece2] px-3.5 text-sm font-bold text-brand-ink disabled:opacity-40">
            <Undo2 className="size-5" strokeWidth={1.5} aria-hidden /> {t("scan.countUndo")}
          </button>
          {pendingReceived.length > 0 && (
            <Button variant="success" className="ms-auto min-h-11 rounded-xl" disabled={applying}
              onClick={applyReceived} aria-busy={applying}>
              {applying ? <Spinner size="sm" shade="inherit" aria-label={t("common.saving")} /> : null}
              {t("scan.countApply", { count: pendingReceived.length })}
            </Button>
          )}
        </div>
        {countScanning && (
          <CameraScanner hint={t("scan.countCameraHint")}
            onCode={countScan} onClose={() => setCountScanning(false)} />
        )}
                          </div>
                        )}
                        <button type="button" aria-pressed={scanningKey === p.key}
                          onClick={() => { setCountMode(false); setCountScanning(false); setScanningKey(scanningKey === p.key ? null : p.key); }}
                          className="press flex min-h-11 items-center gap-2.5 border-t border-[#f0ede1] py-1 text-start">
                          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-pale text-brand-ink">
                            <Barcode className="size-4.5" strokeWidth={1.5} aria-hidden />
                          </span>
                          <span className="flex-1 text-sm font-semibold">{t("scan.adoptButton")}</span>
                          <ChevronRight aria-hidden strokeWidth={2} className="size-4 text-brand-meta rtl:rotate-180" />
                        </button>
                        {scanningKey === p.key && (
                          <div className="pb-2 ps-10" data-testid="adopt-scan">
                            <CameraScanner hint={t("scan.adoptCameraHint")}
                              onCode={adoptCode} onClose={() => setScanningKey(null)} />
                          </div>
                        )}
                        <div className="pb-2 ps-10">
                    {p.colors.some((c) => c.pendingCode || Object.keys(c.codes ?? {}).length) && (
                      <ul className="flex flex-wrap gap-1.5">
                        {p.colors.flatMap((c) => [
                          ...(c.pendingCode ? [{ c, size: null as string | null, code: c.pendingCode }] : []),
                          ...Object.entries(c.codes ?? {})
                            .filter(([size]) => size in c.qty)
                            .map(([size, code]) => ({ c, size: size as string | null, code })),
                        ]).map(({ c, size, code }) => (
                          <li key={`${c.key}-${size ?? "pending"}`}
                            className="flex min-h-9 items-center gap-1.5 rounded-full bg-brand-pale py-1 pe-1.5 ps-3 text-xs font-semibold text-brand-ink">
                            <span>{[c.color, size].filter(Boolean).join(" ")}{size || c.color ? " · " : ""}<bdi dir="ltr" className="tabular-nums">{code}</bdi>
                              {!size && <span className="font-medium text-brand-meta"> · {t("scan.pickSizeForCode")}</span>}</span>
                            <button type="button" aria-label={t("scan.removeCode", { code })}
                              onClick={() => size
                                ? updateColor(p.key, c.key, { codes: Object.fromEntries(Object.entries(c.codes ?? {}).filter(([s]) => s !== size)) })
                                : updateColor(p.key, c.key, { pendingCode: null })}
                              className="press grid size-7 place-items-center rounded-full text-brand-meta">
                              <X className="size-4" strokeWidth={1.5} aria-hidden />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                        </div>
                      </div>
                    )}
                  </div>

                  {(issues.length > 0 || p.error) && (
                    <p role="alert" className="mt-2 text-xs font-medium text-destructive">{[...issues, p.error].filter(Boolean).join(" · ")}</p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      </fieldset>

      {/* Sticky batch bar above the phone tab bar. */}
      <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 border-t border-brand-sand bg-card/95 px-3 py-2.5 md:bottom-0"><div className="mx-auto flex w-full max-w-2xl items-center gap-2">
          <button type="button" onClick={addNew} disabled={saving}
            className="press min-h-12 shrink-0 rounded-[0.875rem] bg-[#efece2] px-3.5 text-[0.9375rem] font-bold text-brand-ink">{t("bulk.addNew")}</button>
          <button type="button" onClick={() => setPickerOpen(true)} disabled={saving}
            className="press min-h-12 shrink-0 rounded-[0.875rem] bg-[#efece2] px-3.5 text-[0.9375rem] font-bold text-brand-ink">{t("bulk.addExisting")}</button>
          <Button variant="success" className="ms-auto h-12 min-h-12 flex-1 rounded-[0.875rem] text-[0.9375rem]" disabled={saving || totals.products === 0} onClick={saveAll} aria-busy={saving}>
            {saving ? <Spinner size="sm" shade="inherit" aria-label={t("common.saving")} /> : null}
            <span className="grid text-start leading-tight">
              <span>{saving ? t("common.saving") : t("bulk.save")}</span>
              <span className="text-[0.6875rem] font-medium tabular-nums opacity-80">
                {t("bulk.summaryProducts", { count: totals.products })} · {t("bulk.pcs", { count: totals.units })}
              </span>
            </span>
          </Button>
        </div>
      </div>

      {/* Unknown code in count mode: same sheet as the Sell tab. Linking
          counts the scanned piece; copying already put it in stock. */}
      <UnknownBarcodeSheet
        code={unknownCode}
        items={items}
        stores={editable}
        storeId={storeId}
        onClose={() => setUnknownCode(null)}
        onLinked={(item) => { if (unknownCode) countExisting(item, unknownCode); }}
        onCopied={(item) => setCountLog((log) => [...log, {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          kind: "copied", code: unknownCode ?? item.sku ?? "",
          label: [item.name, item.color, item.size].filter(Boolean).join(" "),
          itemId: item.id,
        }])}
        copyNote={t("scan.countCopiedNote")}
      />

      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t("bulk.pickExisting")}</DialogTitle></DialogHeader>
          <div className="flex min-h-11 items-center gap-2 rounded-xl bg-brand-sand px-3">
            <Search className="size-5 shrink-0 text-brand-meta" strokeWidth={1.75} aria-hidden />
            <input value={pickerQ} onChange={(e) => setPickerQ(e.target.value)} placeholder={t("bulk.searchProducts")}
              className="min-w-0 flex-1 bg-transparent outline-none" autoFocus />
          </div>
          <ul className="max-h-[50dvh] divide-y overflow-y-auto">
            {pickerList.map((prod) => (
              <li key={prod.key} className="flex min-h-14 items-center gap-3 px-1 py-2">
                  <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg bg-brand-sand text-primary">
                    {itemImageUrl(prod.image_path)
                      // eslint-disable-next-line @next/next/no-img-element -- user photos
                      ? <img src={itemImageUrl(prod.image_path)!} alt="" className="size-full object-cover" />
                      : <ImagePlus className="size-4" strokeWidth={1.5} aria-hidden />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <ProductName name={prod.name} altName={prod.alt_name} nameClassName="font-medium" />
                    <span className="block text-xs tabular-nums text-brand-meta">
                      {`${t("bulk.colorsCount", { count: new Set(prod.variants.map((v) => v.color ?? "")).size })} · ${t("bulk.pcs", { count: prod.quantity })}`}
                    </span>
                  </span>
                  <button type="button" onClick={() => addExisting(prod.name)}
                    aria-label={`${t("bulk.addExisting")}: ${prod.name}`}
                    className="press grid size-11 shrink-0 place-items-center rounded-full bg-brand-mint text-primary">
                    <Plus className="size-5" strokeWidth={2} aria-hidden />
                  </button>
              </li>
            ))}
            {pickerList.length === 0 && <li className="py-6 text-center text-sm text-brand-meta">{t("bulk.noProductsFound")}</li>}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** "+" chip that turns into a small box for a custom size (e.g. 38, One size). */
function AddSize({ onAdd }: { onAdd: (size: string) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState("");
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} aria-label={t("picker.customSize")}
        className="press grid min-h-11 w-8 shrink-0 place-items-center self-center rounded-[0.625rem] border border-dashed border-brand-sand text-brand-meta">
        <Plus className="size-4" strokeWidth={1.5} />
      </button>
    );
  }
  const done = () => { onAdd(v); setV(""); setOpen(false); };
  return (
    <input autoFocus value={v} onChange={(e) => setV(e.target.value)} onBlur={done}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); done(); } if (e.key === "Escape") setOpen(false); }}
      placeholder={t("picker.otherSize")} maxLength={40}
      className="h-11 w-20 shrink-0 self-center rounded-[0.625rem] border bg-card px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40" />
  );
}
