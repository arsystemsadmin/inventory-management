"use client";

import { useStockT } from "@/lib/stock-words";
import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { Camera, ChevronDown, MapPin, Minus, Plus, Printer, RotateCcw, ScanLine, X } from "lucide-react";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Spinner } from "@astryxdesign/core/Spinner";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BrandInput } from "@/components/inventory/brand-input";
import { UploadPhotoButton } from "@/components/inventory/upload-photo-button";
import { TagPicker, TagChips } from "@/components/inventory/tag-picker";
import { ItemThumb } from "@/components/inventory/item-thumb";
import { useActions } from "@/lib/actions-context";
import { useRequestId } from "@/lib/request-id";
import { mergeCatalogRows } from "@/lib/catalog-cache";
import { storeTypeOf, useActiveStore, useWorkingStoreId } from "@/lib/active-store";
import { storeModule } from "@/lib/store-modules";
import { itemImageUrl, uploadItemImage } from "@/lib/item-images";
import { formatMoney, parseMoneyToCents } from "@/lib/format";
import { categoryKey, categoryLabel, categoryOptions, pieceWord, storedCategory } from "@/lib/tags";
import { useLang, useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import { CameraScanner, scanBeep, useScannerGun } from "@/components/barcodes/camera-scanner";
import type { Item } from "@/lib/types";
import { StorePicker, extraStoresLabel, pickedStoreIds, type StorePicks } from "./store-picker";
import { AltNameField } from "./alt-name-field";
import { altNamesEnabled } from "@/lib/alt-name";

type Added = { id: string; name: string; price_cents: number; image_path: string | null; tags: string[]; store_id: string; sku: string | null };
const OTHER = "__other";

/**
 * Adding one-of-a-kind pieces quickly: photo, price, category, tags, then
 * Save & next. Category and tags stay selected for the next piece, since a
 * batch usually has most of them in common.
 */
export function AddPiecesView({ stores, categories, brands = [], items = [], isOwner = true }: {
  isOwner?: boolean;
  stores: { id: string; name: string; business_id: string }[];
  /** Categories already used in the business. */
  categories: string[];
  /** Brands already used, most used first. */
  brands?: string[];
  /** For the duplicate-barcode check in the active store. */
  items?: Item[];
}) {
  const t = useT();
  const lang = useLang();
  const actions = useActions();
  const { stores: typedStores } = useActiveStore();
  // Follows the top-nav store selector; no second picker here.
  const storeId = useWorkingStoreId(stores);
  const store = stores.find((s) => s.id === storeId);
  // The store being filled decides the categories, tags and extra fields.
  const storeType = storeTypeOf(typedStores, storeId);
  const st = useStockT(storeType);
  const mod = storeModule(storeType);

  const [photo, setPhoto] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [price, setPrice] = useState("");
  const [category, setCategory] = useState("");
  const [otherCategory, setOtherCategory] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [brand, setBrand] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [cost, setCost] = useState("");
  // Rack / spot: usually the same for a whole batch, so it stays.
  const [location, setLocation] = useState("");
  const [more, setMore] = useState(false);
  const [altName, setAltName] = useState("");
  const [storePicks, setStorePicks] = useState<StorePicks>({});
  // Maker barcode adopted by scanning; empty = generated code on save.
  const [sku, setSku] = useState("");
  const [scanning, setScanning] = useState(false);
  const [added, setAdded] = useState<Added[]>([]);
  const [pending, start] = useTransition();
  const [tried, setTried] = useState(false);
  const priceRef = useRef<HTMLInputElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  // Built-in categories for this kind of store first, then the ones already used.
  const choices = useMemo(() => {
    const builtIn = categoryOptions(storeType).map((c) => c.en);
    const seen = new Set(builtIn.map(categoryKey));
    return [...builtIn, ...categories.filter((c) => !seen.has(categoryKey(c)) && seen.add(categoryKey(c)))];
  }, [storeType, categories]);

  const chosenCategory = category === OTHER ? otherCategory.trim() : category;
  const cents = parseMoneyToCents(price || "x");
  const priceOk = Number.isFinite(cents) && cents >= 0 && price.trim() !== "";
  const costCents = cost.trim() ? parseMoneyToCents(cost) : 0;

  const onPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !store) return;
    setUploading(true);
    const res = await uploadItemImage(file, store.business_id, store.id);
    setUploading(false);
    if (!res.ok) { toast.error(res.error); return; }
    setPhoto(res.path);
    priceRef.current?.focus();
  };

  /**
   * Scan-to-adopt: the maker's barcode becomes this piece's code. A code
   * already used in this store warns and keeps whatever was there.
   */
  const adoptCode = (raw: string) => {
    const code = raw.trim();
    if (!code) return;
    // Session pieces count too (BIN-04): the items prop predates them, so
    // scanning the same maker code twice must clash on the second piece.
    const clash = items.find((i) => i.store_id === storeId && !i.archived
      && (i.sku ?? "").toLowerCase() === code.toLowerCase())
      ?? added.find((a) => a.store_id === storeId
        && (a.sku ?? "").toLowerCase() === code.toLowerCase());
    if (clash) {
      scanBeep(false);
      toast.warning(t("scan.adoptDuplicate", { code, name: clash.name }));
      return;
    }
    setSku(code);
    scanBeep(true);
    toast.success(t("scan.adoptedPiece", { code }));
  };
  // The gun belongs to this screen (QuickSell stands down here); focus
  // never moves, and a burst typed into a field stays in that field.
  useScannerGun(adoptCode);

  const pieceId = useRequestId();
  const saveBusy = useRef(false);
  const save = () => {
    if (saveBusy.current) return;
    setTried(true);
    if (!store) { toast.error(t("pieces.noStore")); return; }
    if (!priceOk) { toast.error(t("pieces.priceRequired")); priceRef.current?.focus(); return; }
    saveBusy.current = true;
    start(async () => {
     try {
      const payload = {
        store_id: store.id, title: title.trim(), category: chosenCategory ? storedCategory(chosenCategory) : null,
        price_cents: cents, cost_cents: Number.isFinite(costCents) ? costCents : 0, quantity, tags, image_path: photo,
        ...(mod.tracksLocation && location.trim() ? { location: location.trim() } : {}),
        ...(brand.trim() ? { brand: brand.trim() } : {}),
        ...(sku ? { sku } : {}),
        store_ids: pickedStoreIds(stores, storePicks, store.id).filter((id) => id !== store.id),
        alt_name: altName.trim() || null,
      };
      // Same piece id on retry: a lost response never creates "… #2".
      const res = await actions.createPiece({ ...payload, id: pieceId.idFor(JSON.stringify(payload)) });
      if (!res.ok) { toast.error(res.error); return; }
      pieceId.reset();
      if (res.data?.item) mergeCatalogRows([res.data.item, ...(res.data.items ?? [])]);
      if (res.data?.partial) toast.warning(res.message, { duration: 12000 });
      else toast.success(res.message ?? t("pieces.added", { name: res.data!.name }));
      setAdded((a) => a.some((x) => x.id === res.data!.id) ? a
        : [{ id: res.data!.id, name: res.data!.name, price_cents: cents, image_path: photo, tags, store_id: store.id, sku: res.data!.sku }, ...a]);
      // Next piece: same category and tags, everything else fresh.
      setPhoto(null); setPrice(""); setTitle(""); setAltName(""); setBrand(""); setQuantity(1); setCost(""); setSku(""); setScanning(false); setTried(false);
      topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
     } finally { saveBusy.current = false; }
    });
  };

  if (!stores.length) return (
    <div className="rounded-lg border bg-card px-4 py-6">
      <EmptyState title={t("pieces.noStore")} icon={<Camera className="size-8" strokeWidth={1.5} />} />
    </div>
  );

  const photoUrl = itemImageUrl(photo);
  const example = `${pieceWord(chosenCategory || null, lang)} #…`;
  const labelsHref = `/inventory/labels?store=${added[0]?.store_id ?? storeId}&ids=${added.map((a) => a.id).join(",")}`;

  return (
    <div className="mx-auto grid w-full max-w-xl gap-5 pb-28" ref={topRef}>
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t("pieces.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("pieces.hint")}</p>
        </div>
      </div>

      {/* Photo first: one big target that opens the camera on phones. */}
      <label aria-busy={uploading} className={cn(
        "relative grid aspect-[4/3] w-full cursor-pointer place-items-center overflow-hidden rounded-lg border border-dashed bg-card focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background",
        photoUrl && "border-solid",
      )}>
        {uploading ? <Spinner size="xl" aria-label={t("common.loading")} />
          : photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- user photos; no image optimizer on Workers
            <img src={photoUrl} alt="" className="absolute inset-0 size-full object-cover" />
          ) : (
            <span className="grid justify-items-center gap-2 text-muted-foreground">
              <Camera className="size-10" strokeWidth={1.5} />
              <span className="text-base font-medium">{t("pieces.photo")}</span>
            </span>
          )}
        {photoUrl && !uploading && (
          <span className="absolute bottom-2 end-2 flex min-h-11 items-center gap-1 rounded-md bg-black/60 px-3 text-sm text-white">
            <RotateCcw className="size-5" strokeWidth={1.5} /> {t("pieces.retake")}
          </span>
        )}
        <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={onPhoto} disabled={uploading} data-testid="piece-photo" />
      </label>
      <UploadPhotoButton onChange={onPhoto} disabled={uploading} className="w-full" testId="piece-photo-upload" />

      <div className="grid gap-1.5">
        <Label htmlFor="piece-price">{t("pieces.price")} *</Label>
        <div className="relative">
          <span className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-lg text-muted-foreground">₪</span>
          <Input id="piece-price" ref={priceRef} inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" value={price} onChange={(e) => setPrice(e.target.value)}
            placeholder="0" className="h-14 ps-8 text-2xl font-semibold tabular-nums" aria-invalid={tried && !priceOk} dir="ltr" />
        </div>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="piece-title">{t("pieces.name")}</Label>
        <Input id="piece-title" value={title} maxLength={200} dir="auto" onChange={(e) => setTitle(e.target.value)}
          placeholder={t("pieces.namePlaceholder", { example })} />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="piece-brand">{t("pieces.brand")}</Label>
        <BrandInput id="piece-brand" value={brand} onChange={setBrand} brands={brands} placeholder={t("pieces.brandPlaceholder")} />
      </div>

      {/* Scan-to-adopt: maker's barcode becomes this piece's code. */}
      <div className="grid gap-2" data-testid="adopt-scan">
        <div className="flex items-center gap-2">
          <Button type="button" variant={scanning ? "default" : "outline"} aria-pressed={scanning}
            onClick={() => setScanning((v) => !v)} className="min-h-11 shrink-0">
            <ScanLine className="size-5" strokeWidth={1.5} /> {t("scan.adoptButton")}
          </Button>
          {sku ? (
            <span className="flex min-h-9 items-center gap-1.5 rounded-full bg-brand-pale py-1 pe-1.5 ps-3 text-xs font-semibold text-brand-ink">
              <bdi dir="ltr" className="tabular-nums">{sku}</bdi>
              <button type="button" aria-label={t("scan.removeCode", { code: sku })}
                onClick={() => setSku("")}
                className="press grid size-7 place-items-center rounded-full text-brand-meta">
                <X className="size-4" strokeWidth={1.5} aria-hidden />
              </button>
            </span>
          ) : (
            <p className="min-w-0 text-xs leading-snug text-muted-foreground">{t("scan.adoptHint")}</p>
          )}
        </div>
        {scanning && (
          <CameraScanner hint={t("scan.adoptCameraHint")} onCode={adoptCode} onClose={() => setScanning(false)} />
        )}
      </div>

      <div className="grid gap-1.5">
        <span className="text-sm font-medium">{t("pieces.category")}</span>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("pieces.category")}>
          {[...choices, OTHER].map((c) => {
            const on = category === c;
            return (
              <button key={c} type="button" role="radio" aria-checked={on}
                onClick={() => setCategory(on && c !== OTHER ? "" : c)}
                className={cn(
                  "min-h-11 rounded-md border px-3.5 text-sm font-medium transition-colors",
                  on ? "border-brand-olive/50 bg-brand-yellow text-brand-deep" : "bg-card hover:bg-muted",
                )}>
                {c === OTHER ? t("pieces.otherCategory") : <bdi>{categoryLabel(c, lang)}</bdi>}
              </button>
            );
          })}
        </div>
        {category === OTHER && (
          <Input autoFocus value={otherCategory} maxLength={100} dir="auto" onChange={(e) => setOtherCategory(e.target.value)}
            placeholder={t("pieces.categoryPlaceholder")} aria-label={t("pieces.categoryPlaceholder")} />
        )}
      </div>

      <div className="grid gap-1.5">
        <span className="text-sm font-medium">{t("tags.title")}</span>
        <TagPicker value={tags} onChange={setTags} storeType={storeType} />
        {added.length > 0 && tags.length > 0 && <p className="text-xs text-muted-foreground">{t("pieces.keepTags")}</p>}
      </div>

      {mod.tracksLocation && (
        <div className="grid gap-1.5">
          <Label htmlFor="piece-location" className="flex items-center gap-1.5"><MapPin className="size-5" strokeWidth={1.5} /> {st("pieces.location")}</Label>
          <Input id="piece-location" value={location} maxLength={40} dir="auto" onChange={(e) => setLocation(e.target.value)}
            placeholder={st("pieces.locationPlaceholder")} />
          {added.length > 0 && location.trim() && <p className="text-xs text-muted-foreground">{st("pieces.locationKept")}</p>}
        </div>
      )}

      <div className="grid gap-3 rounded-lg border bg-card p-3">
        <button type="button" onClick={() => setMore((m) => !m)} aria-expanded={more}
          className="flex min-h-11 items-center justify-between text-sm font-medium">
          <span className="flex items-center gap-2">
            {t("pieces.more")}
            {extraStoresLabel((count) => t("stores.plusStores", { count }), stores, storePicks, storeId) && (
              <span className="rounded-full bg-brand-mint px-2 py-0.5 text-xs font-bold text-primary">
                {extraStoresLabel((count) => t("stores.plusStores", { count }), stores, storePicks, storeId)}
              </span>
            )}
          </span>
          <ChevronDown className={cn("size-5 transition-transform", more && "rotate-180")} strokeWidth={1.5} />
        </button>
        {more && (
          <div className="grid gap-3">
            <StorePicker
              stores={stores}
              activeStoreId={storeId}
              picks={storePicks}
              qtyMode="zero"
              employeeNote={!isOwner}
              onChange={setStorePicks}
            />
            <AltNameField
              id="piece-alt-name"
              name={title}
              value={altName}
              enabled={items.length === 0 || altNamesEnabled(items)}
              onChange={setAltName}
            />
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <span className="text-sm font-medium">{t("pieces.quantity")}</span>
                <div className="flex items-center gap-2">
                  <Button type="button" variant="outline" size="icon-lg" aria-label={t("common.decrease")} disabled={quantity <= 1}
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}><Minus className="size-5" strokeWidth={1.5} /></Button>
                  <span className="w-12 text-center text-lg font-semibold tabular-nums">{quantity}</span>
                  <Button type="button" variant="outline" size="icon-lg" aria-label={t("common.increase")}
                    onClick={() => setQuantity((q) => Math.min(10000, q + 1))}><Plus className="size-5" strokeWidth={1.5} /></Button>
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="piece-cost">{t("pieces.cost")}</Label>
                <Input id="piece-cost" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="0" dir="ltr" />
              </div>
            </div>
          </div>
        )}
      </div>

      {added.length > 0 && (
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">{t("pieces.sessionCount", { count: added.length })}</h2>
            <Button asChild variant="outline" size="sm">
              <Link href={labelsHref}><Printer className="size-5" strokeWidth={1.5} /> {t("pieces.printTags", { count: added.length })}</Link>
            </Button>
          </div>
          <ul className="grid divide-y rounded-lg border bg-card" data-testid="added-pieces">
            {added.map((a) => (
              <li key={a.id} className="flex items-center gap-3 p-2.5">
                <ItemThumb path={a.image_path} alt={a.name} className="size-12 shrink-0" />
                <div className="min-w-0 flex-1">
                  <bdi className="block truncate font-medium">{a.name}</bdi>
                  {a.sku && <span dir="ltr" className="block text-xs tabular-nums text-muted-foreground">{a.sku}</span>}
                  <TagChips tags={a.tags} max={4} />
                </div>
                <span className="font-semibold tabular-nums">{formatMoney(a.price_cents)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Thumb-reachable save, above the phone tab bar. */}
      <div className="fixed inset-x-0 z-40 border-t bg-card px-4 py-3 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] md:bottom-0">
        <div className="mx-auto flex max-w-xl gap-2">
          <Button size="lg" variant="success" className="flex-1" disabled={pending || uploading} onClick={save} aria-busy={pending || uploading}>
            {pending ? t("pieces.saving") : priceOk ? `${t("pieces.save")} · ${formatMoney(cents)}` : t("pieces.save")}
          </Button>
          {added.length > 0 && (
            <Button size="lg" variant="outline" asChild>
              <Link href="/inventory">{t("pieces.done")}</Link>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
