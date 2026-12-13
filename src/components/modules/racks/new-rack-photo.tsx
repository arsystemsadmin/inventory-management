"use client";

import { useStockT } from "@/lib/stock-words";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Camera, ChevronDown, FlipHorizontal2, Loader2, PenSquare, RotateCcw } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { TagPicker } from "@/components/inventory/tag-picker";
import { BrandInput } from "@/components/inventory/brand-input";
import { UploadPhotoButton } from "@/components/inventory/upload-photo-button";
import { useActions } from "@/lib/actions-context";
import { storeTypeOf, useActiveStore } from "@/lib/active-store";
import { storeModule } from "@/lib/store-modules";
import { itemImageUrl, uploadImageBlob, uploadItemImage } from "@/lib/item-images";
import { cutOut, detectInImage, loadImage, matchBack, photoForUpload } from "@/lib/rack-photo-image";
import type { Box, Detection } from "@/lib/rack-detect";
import type { RackPhoto, RackSpot } from "@/lib/rack-photos";
import { formatMoney, parseMoneyToCents } from "@/lib/format";
import { categoryKey, categoryLabel, categoryOptions, hasTag, pieceWord, shortTagLabel, storedCategory, tagGroups, toggleTag } from "@/lib/tags";
import { cn } from "@/lib/utils";
import { useLang, useT } from "@/i18n/client";
import { BoxEditor } from "./box-editor";

type Store = { id: string; name: string; business_id: string };
type Step = "photo" | "boxes" | "price";

/** Overlap of two boxes, as a share of the smaller one. */
function overlap(a: Box, b: Box) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w <= 0 || h <= 0 ? 0 : (w * h) / Math.min(a.w * a.h, b.w * b.h);
}

/**
 * Turning a photo of a real rack (or tray) into items:
 * 1. snap it: the items are found and boxed on the phone,
 * 2. fix the boxes (remove, move, resize, draw missed ones),
 * 3. price each item from its cut-out, one tap per size or tag.
 * Adding to an existing rack photo skips items that already have a box.
 */
/**
 * Front + back stitching (rack-stitch.ts) is switched off for now: the
 * results aren't good enough yet. Set to true to offer the back photo again.
 */
const BACK_PHOTO = false;

export function NewRackPhoto({ stores, categories, brands: knownBrands = [], existing }: {
  stores: Store[];
  categories: string[];
  /** Brands already used, most used first. */
  brands?: string[];
  existing?: RackPhoto | null;
}) {
  const t = useT();
  const lang = useLang();
  const router = useRouter();
  const actions = useActions();
  const { activeStoreId, stores: typed } = useActiveStore();
  const [storeId, setStoreId] = useState(existing?.store_id ?? stores.find((s) => s.id === activeStoreId)?.id ?? stores[0]?.id ?? "");
  const store = stores.find((s) => s.id === storeId);
  const type = storeTypeOf(typed, storeId);
  const st = useStockT(type);
  const mod = storeModule(type);

  const [step, setStep] = useState<Step>("photo");
  const [name, setName] = useState(existing?.name ?? "");
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [det, setDet] = useState<Detection | null>(null);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [photoId, setPhotoId] = useState<string | null>(existing?.id ?? null);
  // Optional photo from behind the rack: fills in item sides hidden in front.
  const [back, setBack] = useState<{ img: HTMLImageElement; src: string } | null>(null);
  const backMatch = useRef<{ det: Detection; pairs: (Box | null)[] } | null>(null);
  const [stitched, setStitched] = useState<Record<number, boolean>>({});
  const spotsRef = useRef<RackSpot[]>(existing?.spots ?? []);

  // Pricing state: kept from one item to the next (category, tags), except price.
  const [idx, setIdx] = useState(0);
  const [cuts, setCuts] = useState<Record<number, string>>({});
  const blobs = useRef<Record<number, Blob>>({});
  const [closeUp, setCloseUp] = useState<string | null>(null);
  const [price, setPrice] = useState("");
  const [title, setTitle] = useState("");
  const [brand, setBrand] = useState("");
  // Brands typed during this batch are offered first for the next items.
  const [newBrands, setNewBrands] = useState<string[]>([]);
  const brands = useMemo(() => {
    const seen = new Set<string>();
    return [...newBrands, ...knownBrands].filter((b) => !seen.has(b.toLowerCase()) && seen.add(b.toLowerCase()));
  }, [newBrands, knownBrands]);
  const [category, setCategory] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [moreTags, setMoreTags] = useState(false);
  const [added, setAdded] = useState(0);
  const priceRef = useRef<HTMLInputElement>(null);

  // Adding to an existing rack photo: start from that photo.
  useEffect(() => {
    if (!existing) return;
    const url = itemImageUrl(existing.image_path);
    if (!url) return;
    setBusy(true);
    loadImage(url).then((im) => {
      const d = detectInImage(im);
      setImg(im); setSrc(url); setDet(d);
      setBoxes(d.boxes.filter((b) => existing.spots.every((s) => overlap(b, s) < 0.5)));
      setStep("boxes");
    }).catch(() => toast.error(t("photo.readFailed"))).finally(() => setBusy(false));
  }, [existing, t]);

  const onPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      const im = await loadImage(file);
      const d = detectInImage(im);
      setImg(im); setSrc(im.src); setDet(d); setBoxes(d.boxes);
      setStep("boxes");
      if (!d.boxes.length) toast(st("racks.noneFound"));
    } catch {
      toast.error(t("photo.readFailed"));
    } finally {
      setBusy(false);
    }
  };

  const onBack = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const im = await loadImage(file);
      setBack({ img: im, src: im.src });
    } catch {
      toast.error(t("photo.readFailed"));
    }
  };

  const findAgain = (mode: "rack" | "tray") => {
    if (!img) return;
    const d = detectInImage(img, mode);
    setDet(d);
    setBoxes(d.boxes.filter((b) => (existing?.spots ?? []).every((s) => overlap(b, s) < 0.5)));
  };

  // Left to right, top to bottom: the order they hang in.
  const ordered = useMemo(() => [...boxes].sort((a, b) => (Math.abs(a.y - b.y) > 0.25 ? a.y - b.y : a.x - b.x)), [boxes]);

  const startPricing = async () => {
    if (!store || !img || !ordered.length) return;
    setBusy(true);
    try {
      // Pair each box with the same item seen from behind.
      backMatch.current = back && det ? matchBack(img, det, ordered, back.img) : null;
      blobs.current = {}; setCuts({}); setStitched({});
      if (backMatch.current) {
        const n = backMatch.current.pairs.filter(Boolean).length;
        toast(st("racks.backMatched", { n, count: ordered.length }));
      }
      if (!photoId) {
        const up = await uploadImageBlob(await photoForUpload(img), store.business_id, store.id);
        if (!up.ok) { toast.error(up.error); return; }
        let backPath: string | undefined;
        if (back) {
          const b = await uploadImageBlob(await photoForUpload(back.img), store.business_id, store.id);
          if (b.ok) backPath = b.path;
        }
        const r = await actions.createRackPhoto({ store_id: store.id, name: name.trim(), image_path: up.path, ...(backPath ? { back_image_path: backPath } : {}) });
        if (!r.ok) { toast.error(r.error); return; }
        setPhotoId(r.data!.id);
      }
      setIdx(0);
      setStep("price");
    } finally {
      setBusy(false);
    }
  };

  // Cut-outs are made one ahead, so the next item shows straight away.
  useEffect(() => {
    if (step !== "price" || !img || !det) return;
    let alive = true;
    for (const i of [idx, idx + 1]) {
      if (i >= ordered.length || blobs.current[i]) continue;
      const pair = backMatch.current?.pairs[i];
      const other = pair && back && backMatch.current ? { img: back.img, box: pair, det: backMatch.current.det } : null;
      void cutOut(img, ordered[i], det, other).then((b) => {
        if (!alive) return;
        blobs.current[i] = b;
        setCuts((c) => ({ ...c, [i]: URL.createObjectURL(b) }));
        if (b.stitched) setStitched((m) => ({ ...m, [i]: true }));
      });
    }
    return () => { alive = false; };
  }, [step, idx, img, det, ordered, back]);
  useEffect(() => { if (step === "price") priceRef.current?.focus(); }, [step, idx]);

  const cents = parseMoneyToCents(price || "x");
  const priceOk = price.trim() !== "" && Number.isFinite(cents) && cents >= 0;
  const quickGroup = tagGroups(type).find((g) => g.key === mod.cardGroups[0]);
  const categoryChoices = useMemo(() => {
    const builtIn = categoryOptions(type).map((c) => c.en);
    const seen = new Set(builtIn.map(categoryKey));
    return [...builtIn, ...categories.filter((c) => !seen.has(categoryKey(c)) && seen.add(categoryKey(c)))];
  }, [type, categories]);

  const finish = () => router.push(photoId ? `/inventory/racks?id=${photoId}` : "/inventory/racks");
  const next = () => {
    setPrice(""); setTitle(""); setBrand(""); setCloseUp(null);
    // Size is per item; category and the other tags carry over.
    if (quickGroup) setTags((tg) => tg.filter((x) => !quickGroup.tags.some((d) => hasTag([d.en], x))));
    if (idx + 1 >= ordered.length) finish(); else setIdx(idx + 1);
  };

  const saveItem = async () => {
    if (!store || !photoId) return;
    if (!priceOk) { toast.error(t("pieces.priceRequired")); priceRef.current?.focus(); return; }
    setBusy(true);
    try {
      let image = closeUp;
      if (!image) {
        const blob = blobs.current[idx] ?? (img && det ? await cutOut(img, ordered[idx], det) : null);
        if (blob) {
          const up = await uploadImageBlob(blob, store.business_id, store.id);
          if (!up.ok) { toast.error(up.error); return; }
          image = up.path;
        }
      }
      const r = await actions.createPiece({
        store_id: store.id, title: title.trim(), category: category ? storedCategory(category) : null, price_cents: cents,
        cost_cents: 0, quantity: 1, tags, image_path: image,
        ...(mod.tracksLocation && name.trim() ? { location: name.trim().slice(0, 40) } : {}),
        ...(brand.trim() ? { brand: brand.trim() } : {}),
      });
      if (!r.ok) { toast.error(r.error); return; }
      const b = ordered[idx];
      spotsRef.current = [...spotsRef.current, { item_id: r.data!.id, x: b.x, y: b.y, w: b.w, h: b.h }];
      const s = await actions.saveRackSpots({ id: photoId, spots: spotsRef.current });
      if (!s.ok) { toast.error(s.error); return; }
      setAdded((n) => n + 1);
      const b2 = brand.trim();
      if (b2) setNewBrands((list) => [b2, ...list.filter((x) => x.toLowerCase() !== b2.toLowerCase())]);
      toast.success(t("pieces.added", { name: r.data!.name }));
      next();
    } finally {
      setBusy(false);
    }
  };

  const onCloseUp = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !store) return;
    setBusy(true);
    const up = await uploadItemImage(file, store.business_id, store.id);
    setBusy(false);
    if (!up.ok) { toast.error(up.error); return; }
    setCloseUp(up.path);
  };

  if (!stores.length) return <p className="py-10 text-center text-muted-foreground">{t("pieces.noStore")}</p>;

  // ---------------------------------------------------------------- photo --
  if (step === "photo") return (
    <div className="mx-auto grid w-full max-w-xl gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{st("racks.newTitle")}</h1>
        <p className="text-sm text-muted-foreground">{st("racks.newHint")}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="rack-name">{st("racks.name")}</Label>
          <Input id="rack-name" value={name} maxLength={60} dir="auto" onChange={(e) => setName(e.target.value)} placeholder={st("racks.namePlaceholder")} />
        </div>
        {stores.length > 1 && (
          <div className="grid gap-1.5">
            <Label htmlFor="rack-store">{t("pieces.store")}</Label>
            <NativeSelect id="rack-store" value={storeId} onChange={(e) => setStoreId(e.target.value)}>
              {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </NativeSelect>
          </div>
        )}
      </div>
      <label className="grid aspect-[4/3] cursor-pointer place-items-center rounded-2xl border-2 border-dashed bg-muted/40 transition-transform active:scale-[0.99]">
        {busy ? <Loader2 className="size-8 animate-spin text-muted-foreground" /> : (
          <span className="grid justify-items-center gap-2 px-6 text-center text-muted-foreground">
            <Camera className="size-10" />
            <span className="text-base font-medium text-foreground">{st("racks.snap")}</span>
            <span className="text-sm">{st("racks.snapTip")}</span>
          </span>
        )}
        <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={onPhoto} disabled={busy} data-testid="rack-photo-input" />
      </label>
      <UploadPhotoButton onChange={onPhoto} disabled={busy} size="lg" className="w-full" testId="rack-photo-upload" />
    </div>
  );

  // ---------------------------------------------------------------- boxes --
  if (step === "boxes") return (
    <div className="mx-auto grid w-full max-w-xl gap-3 pb-28">
      <div>
        <h1 className="text-2xl font-semibold">{existing ? st("racks.addTo", { name: existing.name || st("racks.untitled") }) : st("racks.checkTitle")}</h1>
        <p className="text-sm text-muted-foreground">{st("racks.checkHint")}</p>
      </div>
      {src && (
        <BoxEditor src={src} boxes={boxes} onChange={setBoxes} locked={existing?.spots} drawing={drawing} onDrawn={() => setDrawing(false)} />
      )}
      <p className="rounded-lg bg-muted px-3 py-2 text-sm" data-testid="found-count">
        {boxes.length ? st("racks.found", { count: boxes.length }) : st("racks.noneFound")}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant={drawing ? "default" : "outline"} size="sm" onClick={() => setDrawing((d) => !d)} aria-pressed={drawing}>
          <PenSquare className="size-4" /> {drawing ? st("racks.drawing") : st("racks.draw")}
        </Button>
        <Button variant="outline" size="sm" onClick={() => findAgain(det?.mode === "rack" ? "tray" : "rack")}>
          <RotateCcw className="size-4" /> {det?.mode === "rack" ? st("racks.findTray") : st("racks.findRack")}
        </Button>
        {!existing && (
          <label className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "cursor-pointer")}>
            <Camera className="size-4" /> {t("pieces.retake")}
            <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={onPhoto} />
          </label>
        )}
        {!existing && <UploadPhotoButton onChange={onPhoto} short size="sm" className="border-0 shadow-none" />}
      </div>
      {BACK_PHOTO && !existing && (
        <div className="flex items-center gap-3 rounded-xl border p-3" data-testid="back-photo">
          {back ? (
            // eslint-disable-next-line @next/next/no-img-element -- local photo
            <img src={back.src} alt="" className="size-14 shrink-0 rounded-md object-cover" />
          ) : (
            <span className="grid size-14 shrink-0 place-items-center rounded-md bg-muted"><FlipHorizontal2 className="size-6 text-muted-foreground" /></span>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{back ? st("racks.backAdded") : st("racks.backTitle")}</p>
            <p className="text-xs text-muted-foreground">{st("racks.backHint")}</p>
          </div>
          {back ? (
            <Button variant="ghost" size="sm" onClick={() => setBack(null)}>{st("racks.backRemove")}</Button>
          ) : (
            <label className={cn(buttonVariants({ variant: "outline", size: "sm" }), "cursor-pointer")}>
              <Camera className="size-4" /> {st("racks.backSnap")}
              <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={onBack} data-testid="rack-back-input" />
            </label>
          )}
        </div>
      )}
      <div className="fixed inset-x-0 z-40 border-t bg-background/95 px-4 py-3 backdrop-blur bottom-[calc(4.25rem+env(safe-area-inset-bottom))] md:bottom-0">
        <div className="mx-auto max-w-xl">
          <Button size="xl" className="w-full" disabled={busy || !boxes.length} onClick={() => void startPricing()}>
            {busy ? <Loader2 className="size-5 animate-spin" /> : st("racks.next", { count: boxes.length })}
          </Button>
        </div>
      </div>
    </div>
  );

  // ---------------------------------------------------------------- price --
  const shown = closeUp ? itemImageUrl(closeUp) : cuts[idx];
  return (
    <div className="mx-auto grid w-full max-w-xl gap-3 pb-28">
      <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        <span data-testid="price-step">{st("racks.itemOf", { n: idx + 1, count: ordered.length })}</span>
        <span className="flex gap-0.5" aria-hidden>
          {ordered.map((_, i) => <i key={i} className={cn("h-1 w-3 rounded-full", i < idx ? "bg-emerald-600" : i === idx ? "bg-foreground" : "bg-muted")} />)}
        </span>
      </div>
      <div className="relative grid h-60 place-items-center overflow-hidden rounded-2xl border bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:18px_18px]">
        {shown ? (
          // eslint-disable-next-line @next/next/no-img-element -- cut-out preview
          <img src={shown} alt="" className="max-h-56 max-w-full object-contain drop-shadow" data-testid="cutout" />
        ) : <Loader2 className="size-6 animate-spin text-muted-foreground" />}
        {!closeUp && stitched[idx] && (
          <span className="absolute start-2 top-2 flex items-center gap-1 rounded-full bg-background/90 px-2 py-0.5 text-xs font-medium shadow-sm" data-testid="stitched-badge">
            <FlipHorizontal2 className="size-3.5" /> {st("racks.stitched")}
          </span>
        )}
        <div className="absolute bottom-2 end-2 flex gap-1.5">
          <UploadPhotoButton onChange={onCloseUp} short size="sm" className="bg-background/90" />
          <label className={cn(buttonVariants({ variant: "outline", size: "sm" }), "cursor-pointer bg-background/90")}>
            <Camera className="size-4" /> {closeUp ? t("pieces.retake") : st("racks.closeUp")}
            <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={onCloseUp} />
          </label>
        </div>
      </div>

      <div className="relative">
        <span className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-lg text-muted-foreground">₪</span>
        <Input ref={priceRef} id="rack-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} dir="ltr"
          placeholder="0" aria-label={t("pieces.price")} className="h-14 ps-8 text-2xl font-semibold tabular-nums"
          onKeyDown={(e) => { if (e.key === "Enter") void saveItem(); }} />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="rack-title">{t("pieces.name")}</Label>
        <Input id="rack-title" value={title} maxLength={200} dir="auto" onChange={(e) => setTitle(e.target.value)}
          placeholder={t("pieces.namePlaceholder", { example: `${pieceWord(category || null, lang)} #…` })} />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="rack-brand">{t("pieces.brand")}</Label>
        <BrandInput id="rack-brand" value={brand} onChange={setBrand} brands={brands} placeholder={t("pieces.brandPlaceholder")} />
      </div>

      {quickGroup && quickGroup.tags.length > 0 && (
        <div className="grid gap-1.5">
          <span className="text-sm font-medium">{quickGroup[lang]}</span>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={quickGroup[lang]}>
            {quickGroup.tags.map((d) => {
              const on = hasTag(tags, d.en);
              return (
                <button key={d.en} type="button" role="radio" aria-checked={on}
                  onClick={() => setTags((tg) => {
                    const rest = tg.filter((x) => !quickGroup.tags.some((q) => hasTag([q.en], x)));
                    return on ? rest : toggleTag(rest, d.en);
                  })}
                  className={cn("min-h-10 min-w-10 rounded-full border px-3 text-sm font-medium active:scale-95",
                    on ? "border-foreground bg-foreground text-background" : "bg-background hover:bg-muted")}>
                  <bdi>{shortTagLabel(d.en, lang)}</bdi>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {categoryChoices.length > 0 && (
        <div className="grid gap-1.5">
          <span className="text-sm font-medium">{t("pieces.category")}</span>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("pieces.category")}>
            {categoryChoices.map((c) => {
              const on = category === c;
              return (
                <button key={c} type="button" role="radio" aria-checked={on} onClick={() => setCategory(on ? "" : c)}
                  className={cn("min-h-10 rounded-full border px-3.5 text-sm font-medium active:scale-95",
                    on ? "border-foreground bg-foreground text-background" : "bg-background hover:bg-muted")}>
                  <bdi>{categoryLabel(c, lang)}</bdi>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="rounded-xl border p-3">
        <button type="button" onClick={() => setMoreTags((m) => !m)} aria-expanded={moreTags} className="flex w-full items-center justify-between text-sm font-medium">
          {t("tags.title")}{tags.length ? ` (${tags.length})` : ""}
          <ChevronDown className={cn("size-4 transition-transform", moreTags && "rotate-180")} />
        </button>
        {moreTags && <TagPicker value={tags} onChange={setTags} storeType={type} className="mt-3" />}
      </div>

      <div className="flex items-center justify-between text-sm">
        <span className="text-muted-foreground">{added > 0 && t("pieces.sessionCount", { count: added })}</span>
        <Link href={photoId ? `/inventory/racks?id=${photoId}` : "/inventory/racks"} className="underline">{st("racks.finishNow")}</Link>
      </div>

      <div className="fixed inset-x-0 z-40 border-t bg-background/95 px-4 py-3 backdrop-blur bottom-[calc(4.25rem+env(safe-area-inset-bottom))] md:bottom-0">
        <div className="mx-auto flex max-w-xl gap-2">
          <Button size="xl" variant="outline" disabled={busy} onClick={next}>{st("racks.skip")}</Button>
          <Button size="xl" variant="success" className="flex-1" disabled={busy} onClick={() => void saveItem()}>
            {busy ? <Loader2 className="size-5 animate-spin" /> : priceOk ? `${t("pieces.save")} · ${formatMoney(cents)}` : t("pieces.save")}
          </Button>
        </div>
      </div>
    </div>
  );
}
