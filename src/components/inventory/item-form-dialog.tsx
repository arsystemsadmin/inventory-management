"use client";

import { ChevronDown, Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { TagPicker } from "./tag-picker";
import { tagKey } from "@/lib/tags";
import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import { mergeCatalogRows } from "@/lib/catalog-cache";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { centsToInput, formatMoney, parseMoneyToCents } from "@/lib/format";
import { usualPrice, type Product } from "@/lib/products";
import type { Item } from "@/lib/types";
import { PhotoField } from "./photo-field";
import { SizeQuantityPicker, type SizeRow } from "./size-quantity-picker";
import { useT } from "@/i18n/client";
import { useNames } from "@/lib/use-names";
import { COLOR_LIST_ID, ColorSuggestions } from "@/components/inventory/color-suggestions";

type StoreOpt = { id: string; name: string; business_id: string };

const empty = { name: "", sku: "", category: "", brand: "", size: "", color: "", price: "", cost: "", quantity: "1", threshold: "1" };

/**
 * Three modes:
 *  - new product:     name, photo, category, color, sizes (+qty each), price…
 *  - add variations:  `product` given; name/category/photo come from it
 *  - edit variation:  `item` given; size, color, price, cost, alert, SKU
 */
export function ItemFormDialog({
  open, onClose, item, product, siblings, presetColor, stores, defaultStoreId, needsApproval, categories, brands = [],
}: {
  open: boolean;
  onClose: () => void;
  item?: Item | null;
  product?: Product | null;
  /** When editing one variation: the product's other variations (for its usual price). */
  siblings?: Item[];
  /** Adding sizes to one color: start with that color filled in. */
  presetColor?: string;
  stores: StoreOpt[];
  defaultStoreId?: string;
  needsApproval: (storeId: string) => boolean;
  categories: string[];
  /** Brands already used, offered while typing. */
  brands?: string[];
}) {
  const names = useNames();
  const [f, setF] = useState(empty);
  const [storeId, setStoreId] = useState(defaultStoreId ?? stores[0]?.id ?? "");
  // New product: which stores carry it, each with its own starting quantity
  // (per size; empty = the size quantities below). Shared catalog, per-store stock.
  const [storePicks, setStorePicks] = useState<Record<string, { on: boolean; qty: string }>>({});
  // Store picker starts collapsed to one summary row; tap to expand.
  const [storesOpen, setStoresOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [sizes, setSizes] = useState<SizeRow[]>([]);
  const [imagePath, setImagePath] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  // A ₪0 price needs a second, deliberate tap.
  const [confirmZero, setConfirmZero] = useState(false);
  const [pending, startTransition] = useTransition();
  const actions = useActions();
  const t = useT();
  const colorRef = useRef<HTMLInputElement>(null);

  const mode: "new" | "variations" | "edit" = item ? "edit" : product ? "variations" : "new";

  useEffect(() => {
    if (!open) return;
    setReason("");
    setSizes([]);
    setShowErrors(false);
    setConfirmZero(false);
    setStoresOpen(false);
    setTags(item?.tags ?? []);
    if (item) {
      setStoreId(item.store_id);
      setImagePath(item.image_path ?? null);
      setF({
        name: item.name, sku: item.sku ?? "", category: item.category ?? "", brand: item.brand ?? "", size: item.size ?? "", color: item.color ?? "",
        price: centsToInput(item.price_cents), cost: centsToInput(item.cost_cents), quantity: String(item.quantity),
        threshold: String(item.low_stock_threshold),
      });
    } else if (product) {
      const base = product.variants[0];
      // New variations start at the price most of this product's variations
      // sell at (never a stray ₪0 one).
      const price = usualPrice(product.variants);
      const cost = usualPrice(product.variants, "cost_cents");
      setStoreId(product.store_id);
      setImagePath(product.image_path);
      setF({
        ...empty, name: product.name, category: product.category ?? "", brand: base.brand ?? "", color: presetColor ?? "",
        price: price ? centsToInput(price) : "", cost: cost ? centsToInput(cost) : "", threshold: String(base.low_stock_threshold),
      });
    } else {
      setF(empty);
      setImagePath(null);
      const first = defaultStoreId ?? stores[0]?.id ?? "";
      setStoreId(first);
      setStorePicks(Object.fromEntries(stores.map((st) => [st.id, { on: st.id === first, qty: "" }])));
    }
    // Only reset when the dialog opens or switches target, not when a live
    // refresh hands us new props (that would wipe "Save & add another").
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item?.id, product?.key]);

  const set = (k: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement>) => {
    if (k === "price") setConfirmZero(false);
    setF((s) => ({ ...s, [k]: e.target.value }));
  };
  // Editing a ₪0 variation: offer the price the rest of the product uses.
  const suggested = mode === "edit" ? usualPrice((siblings ?? []).filter((v) => v.id !== item!.id)) : 0;
  const enteredPrice = parseMoneyToCents(f.price || "x");
  const approval = mode === "edit" && needsApproval(item!.store_id);
  const businessId = item?.business_id ?? product?.variants[0].business_id ?? stores.find((x) => x.id === storeId)?.business_id;

  // The details that matter for selling and stock: name, color, size(s), price.
  const missing = {
    name: mode !== "variations" && !f.name.trim(),
    color: mode !== "edit" && !f.color.trim(),
    sizes: mode !== "edit" && sizes.length === 0,
    price: !f.price.trim(),
  };
  const req = <span className="text-destructive" aria-hidden> *</span>;
  const errorFor = (k: keyof typeof missing) =>
    showErrors && missing[k] ? <p className="text-xs font-medium text-destructive">{t("form.required")}</p> : null;

  const submit = (addAnother: boolean) => {
    if (Object.values(missing).some(Boolean)) {
      setShowErrors(true);
      toast.error(t("form.fillRequired"));
      return;
    }
    const price = parseMoneyToCents(f.price || "0");
    const cost = parseMoneyToCents(f.cost || "0");
    if (Number.isNaN(price) || Number.isNaN(cost)) { toast.error(t("form.priceFormat")); return; }
    if (price === 0 && !confirmZero) { setConfirmZero(true); return; }

    startTransition(async () => {
      if (mode === "edit") {
        const fields = {
          name: f.name.trim(),
          sku: f.sku, brand: f.brand.trim(), size: f.size, color: f.color, price_cents: price, cost_cents: cost, low_stock_threshold: Number(f.threshold || 0),
        };
        const before: Record<string, unknown> = {
          name: item!.name,
          sku: item!.sku ?? "", brand: item!.brand ?? "", size: item!.size ?? "", color: item!.color ?? "", price_cents: item!.price_cents,
          cost_cents: item!.cost_cents, low_stock_threshold: item!.low_stock_threshold,
        };
        const changes: Record<string, unknown> = Object.fromEntries(Object.entries(fields).filter(([k, v]) => before[k] !== v));
        const tagsBefore = (item!.tags ?? []).map(tagKey).sort().join("|");
        if (tags.map(tagKey).sort().join("|") !== tagsBefore) changes.tags = tags;
        const res = await actions.saveItemEdit({
          itemId: item!.id, changes, reason,
          // Renaming from a variation renames the whole product.
          renameProduct: "name" in changes,
        });
        if (!res.ok) { toast.error(res.error); return; }
        toast.success(res.message);
        onClose();
        return;
      }

      // New product or more variations: one variation per selected size (each
      // with its own quantity), or a single variation without a size.
      const shared = {
        name: f.name, category: f.category, color: f.color, image_path: imagePath, store_id: storeId, tags,
        ...(f.brand.trim() ? { brand: f.brand.trim() } : {}),
        price_cents: price, cost_cents: cost, low_stock_threshold: Number(f.threshold || 0),
      };
      const sku = f.sku.trim();
      const skuFor = (size: string) => (sku ? `${sku}-${size.replace(/\s+/g, "").toUpperCase()}`.slice(0, 64) : "");
      const baseRows = sizes.length
        // A photo picked for a row belongs to that exact variation (this size in this color);
        // rows without one simply show the product photo.
        ? sizes.map((r) => ({ ...shared, size: r.size, sku: skuFor(r.size), quantity: Number(r.qty || 0),
            variation_image_path: r.photo && r.photo !== imagePath ? r.photo : null }))
        : [{ ...shared, size: "", sku, quantity: Number(f.quantity || 0) }];
      // New product into one, some, or all stores in one go. A store quantity
      // overrides the per-size quantities for that store only.
      const picked = mode === "new" && stores.length > 1
        ? stores.filter((st) => storePicks[st.id]?.on)
        : [];
      if (mode === "new" && stores.length > 1 && picked.length === 0) {
        setStoresOpen(true);
        toast.error(t("stores.addToStores"));
        return;
      }
      const rows = picked.length
        ? picked.flatMap((st) => baseRows.map((r) => ({
            ...r, store_id: st.id,
            quantity: storePicks[st.id].qty.trim() === "" ? r.quantity : Number(storePicks[st.id].qty || 0),
          })))
        : baseRows;
      const res = await actions.createItems(rows);
      if (!res.ok) { toast.error(res.error); return; }
      mergeCatalogRows(res.data?.items ?? []);
      const color = f.color ? ` · ${f.color}` : "";
      // Some sizes already existed: say exactly which were skipped.
      if (res.data?.skipped.length) toast.warning(res.message);
      else toast.success(sizes.length
        ? t("form.addedSizes", { name: `${f.name}${color}`, count: sizes.length, sizes: sizes.map((r) => r.size).join(", ") })
        : t("form.added", { name: `${f.name}${color}` }));
      if (addAnother) {
        // Same product in another color: keep details and sizes, reset color, quantities and
        // photos (each size goes back to showing the product photo, or none).
        setF((s) => ({ ...s, sku: "", color: "", quantity: "1" }));
        setSizes((rs) => rs.map((r) => ({ ...r, qty: "1", photo: null })));
        colorRef.current?.focus();
      } else {
        onClose();
      }
    });
  };

  // Collapsed store-picker summary: "Dizengoff (current) — 5" for the active
  // store alone, "Dizengoff · Jaffa — 5 + 2" once more stores are picked.
  // Numbers are total starting units per store (per-size qty × sizes, or the
  // size quantities when no store quantity is set).
  const activeStoreId = defaultStoreId ?? stores[0]?.id ?? "";
  const pickedStores = stores.filter((st) => storePicks[st.id]?.on);
  const storeUnits = (st: StoreOpt) => {
    const qty = storePicks[st.id]?.qty.trim();
    if (qty) return Number(qty) * Math.max(sizes.length, 1);
    return sizes.reduce((sum, r) => sum + Number(r.qty || 0), 0);
  };
  const storesSummary = pickedStores.length === 0
    ? t("stores.addToStores")
    : pickedStores.map((st) =>
        pickedStores.length === 1 && st.id === activeStoreId
          ? `${st.name} (${t("stores.currentStore")})`
          : st.name,
      ).join(" · ")
      + (sizes.length || pickedStores.some((st) => storePicks[st.id]?.qty.trim())
        ? ` — ${pickedStores.map(storeUnits).join(" + ")}`
        : "");

  const title = mode === "edit"
    ? t("form.editTitle", { name: `${item!.name}${names.variant(item!.size, item!.color) ? ` · ${names.variant(item!.size, item!.color)}` : ""}` })
    : mode === "variations" ? t("form.addVariationsTitle", { name: product!.name }) : t("inventory.addProduct");
  const description = approval
    ? t("form.needsApprovalNote")
    : mode === "edit" ? t("form.editNote")
    : mode === "variations" ? t("form.variationsNote")
    : t("form.newNote");

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <ColorSuggestions />
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); submit(false); }}>
          {mode === "new" && stores.length > 1 && (
            <div className="overflow-hidden rounded-xl border bg-card">
              <button
                type="button" aria-expanded={storesOpen}
                className="flex min-h-12 w-full items-center gap-2.5 px-3.5 py-3 text-start"
                onClick={() => setStoresOpen((o) => !o)}
              >
                <span className="shrink-0 text-xs font-bold tracking-wide text-brand-olive uppercase">
                  {t("stores.storesLabel")}
                </span>
                <span className="min-w-0 flex-1 truncate text-[0.9375rem] font-semibold">{storesSummary}</span>
                <ChevronDown aria-hidden strokeWidth={1.5}
                  className={cn("size-5 shrink-0 text-muted-foreground transition-transform duration-300 motion-reduce:transition-none",
                    storesOpen && "rotate-180")} />
              </button>
              <div aria-hidden={!storesOpen}
                className={cn("grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none",
                  storesOpen ? "[grid-template-rows:1fr]" : "[grid-template-rows:0fr]")}>
                <div className="min-h-0 overflow-hidden" inert={!storesOpen}>
                  <div className="border-t px-3.5 pt-2 pb-1.5">
                    <p className="pb-1 text-xs text-muted-foreground">{t("stores.addToStoresNote")}</p>
                    <ul>
                      {stores.map((st) => {
                        const pick = storePicks[st.id] ?? { on: false, qty: "" };
                        const setQty = (qty: string) =>
                          setStorePicks((p) => ({ ...p, [st.id]: { ...pick, qty } }));
                        const step = (delta: number) => {
                          const base = pick.qty.trim() !== ""
                            ? Number(pick.qty)
                            : sizes.length === 1 ? Number(sizes[0].qty || 0) : 0;
                          setQty(String(Math.max(0, base + delta)));
                        };
                        return (
                          <li key={st.id} className="flex min-h-12 items-center gap-2.5 border-b py-1.5 last:border-b-0">
                            <input
                              type="checkbox" checked={pick.on} aria-label={st.name}
                              className="size-6 shrink-0 accent-brand-green-deep"
                              onChange={(e) => {
                                setStorePicks((p) => ({ ...p, [st.id]: { ...pick, on: e.target.checked } }));
                                if (e.target.checked) setStoreId(st.id);
                              }}
                            />
                            <span className="flex min-w-0 flex-1 items-center gap-1.5">
                              <span className="truncate text-[0.9375rem] font-medium">{st.name}</span>
                              {st.id === activeStoreId && (
                                <span className="shrink-0 rounded-full bg-brand-mint px-2 py-0.5 text-[0.6875rem] font-bold text-brand-green-deep">
                                  {t("stores.currentStore")}
                                </span>
                              )}
                            </span>
                            {pick.on ? (
                              <span className="flex shrink-0 items-center gap-0.5 rounded-[0.625rem] bg-brand-sand/60 p-[3px]">
                                <button type="button" aria-label={`${st.name} −`}
                                  className="flex size-[30px] items-center justify-center rounded-lg bg-card font-bold text-brand-green-deep"
                                  onClick={() => step(-1)}>
                                  <Minus className="size-4" strokeWidth={2} />
                                </button>
                                <input
                                  inputMode="numeric" pattern="[0-9]*" value={pick.qty}
                                  placeholder={sizes.length === 1 && sizes[0].qty ? sizes[0].qty : t("stores.catalogQty")}
                                  aria-label={`${st.name} ${t("stores.addToStoresQty")}`}
                                  className="h-[30px] w-11 bg-transparent text-center text-[0.9375rem] font-bold tabular-nums outline-none placeholder:text-[0.6875rem] placeholder:font-medium placeholder:text-muted-foreground"
                                  onChange={(e) => setQty(e.target.value.replace(/[^0-9]/g, ""))}
                                />
                                <button type="button" aria-label={`${st.name} +`}
                                  className="flex size-[30px] items-center justify-center rounded-lg bg-card font-bold text-brand-green-deep"
                                  onClick={() => step(1)}>
                                  <Plus className="size-4" strokeWidth={2} />
                                </button>
                              </span>
                            ) : (
                              <span className="shrink-0 pe-1.5 text-[0.8125rem] text-muted-foreground">
                                {t("stores.notAdded")}
                              </span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          )}
          {mode === "new" && (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="name">{t("form.productName")}{req}</Label>
                <Input id="name" value={f.name} onChange={set("name")} required maxLength={200} dir="auto" placeholder={t("form.namePlaceholder")}
                  aria-invalid={showErrors && missing.name} />
                {errorFor("name")}
              </div>
              <PhotoField value={imagePath} onChange={setImagePath} businessId={businessId} storeId={storeId} onUploadingChange={setUploading} />
            </>
          )}

          {mode === "edit" && (
            <div className="grid gap-1.5">
              <Label htmlFor="edit-name">{t("form.productName")}{req}</Label>
              <Input id="edit-name" value={f.name} onChange={set("name")} required maxLength={200} dir="auto"
                aria-invalid={showErrors && missing.name} />
              {errorFor("name")}
              <p className="text-xs text-muted-foreground">{t("form.renameProductHint")}</p>
            </div>
          )}
          {mode === "edit" ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="size">{t("fields.size")}</Label>
                <Input id="size" value={f.size} onChange={set("size")} maxLength={40} dir="auto" placeholder="XS, S, M, L, XL…" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="color">{t("fields.color")}</Label>
                <Input id="color" ref={colorRef} value={f.color} onChange={set("color")} maxLength={40} dir="auto" placeholder={t("form.colorPlaceholder")} list={COLOR_LIST_ID} autoComplete="off" />
              </div>
            </div>
          ) : (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="color">{t("fields.color")}{req}</Label>
                <Input id="color" ref={colorRef} value={f.color} onChange={set("color")} maxLength={40} dir="auto" placeholder={t("form.colorPlaceholder")} list={COLOR_LIST_ID} autoComplete="off"
                  aria-invalid={showErrors && missing.color} />
                {errorFor("color")}
              </div>
              <div className="grid gap-1.5">
                <Label>{t("form.sizes")}{req} <span className="font-normal text-muted-foreground">{t("form.sizesHint")}</span></Label>
                <SizeQuantityPicker rows={sizes} onChange={setSizes} businessId={businessId} storeId={storeId} defaultPhoto={imagePath} />
                {errorFor("sizes")}
              </div>
            </>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="price">{t("form.priceLabel")}{req}</Label>
              <Input id="price" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" value={f.price} onChange={set("price")} required placeholder="0.00"
                aria-invalid={showErrors && missing.price} />
              {errorFor("price")}
              {suggested > 0 && enteredPrice !== suggested && (
                <button type="button" className="w-fit text-xs font-medium text-primary underline"
                  onClick={() => { setConfirmZero(false); setF((s) => ({ ...s, price: centsToInput(suggested) })); }}>
                  {t("form.useUsualPrice", { price: formatMoney(suggested) })}
                </button>
              )}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="cost">{t("form.costLabel")}</Label>
              <Input id="cost" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" value={f.cost} onChange={set("cost")} placeholder="0.00" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="threshold">{t("form.alertAt")}</Label>
              <Input id="threshold" inputMode="numeric" pattern="[0-9]*" value={f.threshold} onChange={set("threshold")} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {mode === "new" && (
              <div className="grid gap-1.5">
                <Label htmlFor="category">{t("fields.category")}</Label>
                <Input id="category" list="category-options" value={f.category} onChange={set("category")} maxLength={100} dir="auto" />
                <datalist id="category-options">{categories.map((c) => <option key={c} value={c} />)}</datalist>
              </div>
            )}
            <div className="grid gap-1.5">
              <Label htmlFor="brand">{t("pieces.brandShort")}</Label>
              <Input id="brand" list="brand-options" value={f.brand} onChange={set("brand")} maxLength={60} dir="auto"
                placeholder={t("pieces.brandPlaceholder")} />
              <datalist id="brand-options">{brands.map((b) => <option key={b} value={b} />)}</datalist>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="sku">{t("fields.sku")}</Label>
              <Input id="sku" value={f.sku} onChange={set("sku")} maxLength={58}
                placeholder={mode !== "edit" && sizes.length ? t("form.skuHint") : ""} />
            </div>
          </div>
          <details className="group rounded-lg border px-3 py-2" open={tags.length > 0 || undefined}>
            <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium">
              <span>{t("tags.title")}{tags.length > 0 && <span className="ms-1 text-muted-foreground">({tags.length})</span>}</span>
              <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
            </summary>
            <TagPicker value={tags} onChange={setTags} className="pt-3" />
          </details>
          {confirmZero && (
            <p role="alert" className="rounded-md border border-brand-yellow/70 bg-brand-pale p-2.5 text-sm text-brand-olive">
              {t("form.zeroPriceWarning")}
            </p>
          )}
          {approval && (
            <div className="grid gap-1.5">
              <Label htmlFor="reason">{t("form.reasonForOwner")}</Label>
              <Textarea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder={t("form.reasonPlaceholder")} />
            </div>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end pt-1">
            {mode !== "edit" && (
              <Button type="button" variant="outline" size="lg" disabled={pending || uploading} onClick={() => submit(true)}>
                {t("form.saveAndAddColor")}
              </Button>
            )}
            <Button type="submit" size="lg" disabled={pending || uploading}>
              {pending ? t("common.saving") : confirmZero ? t("form.saveAtZero") : approval ? t("common.requestApproval") : t("common.save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
