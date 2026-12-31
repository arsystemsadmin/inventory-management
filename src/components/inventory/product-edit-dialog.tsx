"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { useActions } from "@/lib/actions-context";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { centsToInput, parseMoneyToCents } from "@/lib/format";
import type { Product } from "@/lib/products";
import { PhotoField } from "./photo-field";
import { useT } from "@/i18n/client";
import { AltNameField } from "./alt-name-field";

/**
 * Product-wide edit: name, category, photo, and optionally one price/cost/
 * alert level for every variation. Only fields you change are sent.
 */
export function ProductEditDialog({
  product, onClose, needsApproval, categories,
}: {
  product: Product | null;
  onClose: () => void;
  needsApproval: boolean;
  categories: string[];
}) {
  const actions = useActions();
  const [pending, startTransition] = useTransition();
  const [uploading, setUploading] = useState(false);
  const [f, setF] = useState({ name: "", category: "", price: "", cost: "", threshold: "" });
  const [imagePath, setImagePath] = useState<string | null>(null);
  // Default: a new photo changes the product photo only, so each variation
  // keeps its own picture. "all" writes the photo to every variation.
  const [photoScope, setPhotoScope] = useState<"product" | "all">("product");
  const [reason, setReason] = useState("");
  const [altName, setAltName] = useState("");
  const [keepAlt, setKeepAlt] = useState(false);
  const [confirmZero, setConfirmZero] = useState(false);
  const t = useT();

  const base = product?.variants[0];
  const samePrice = !!product && product.minPrice === product.maxPrice;

  useEffect(() => {
    if (!product || !base) return;
    setF({
      name: product.name, category: product.category ?? "",
      price: samePrice ? centsToInput(base.price_cents) : "",
      cost: product.variants.every((v) => v.cost_cents === base.cost_cents) ? centsToInput(base.cost_cents) : "",
      threshold: product.variants.every((v) => v.low_stock_threshold === base.low_stock_threshold) ? String(base.low_stock_threshold) : "",
    });
    setAltName(product.alt_name ?? "");
    setKeepAlt(false);
    setImagePath(product.image_path);
    setPhotoScope("product");
    setReason("");
    setConfirmZero(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product?.key]);

  if (!product || !base) return null;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => {
    if (k === "price") setConfirmZero(false);
    setF((s) => ({ ...s, [k]: e.target.value }));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const changes: Record<string, unknown> = {};
    if (f.name.trim() !== product.name) changes.name = f.name.trim();
    if (product.alt_name !== undefined) {
      if (altName.trim() !== (product.alt_name ?? "")) {
        changes.alt_name = altName.trim() || null;
      } else if ("name" in changes && keepAlt && altName.trim()) {
        changes.alt_name = altName.trim();
      }
    }
    if ((f.category.trim() || null) !== (product.category ?? null)) changes.category = f.category.trim();
    if (imagePath !== product.image_path) changes.image_path = imagePath;
    // Blank price/cost/alert = leave each variation as it is.
    if (f.price.trim()) {
      const p = parseMoneyToCents(f.price);
      if (Number.isNaN(p)) { toast.error(t("form.priceFormat")); return; }
      // Setting every variation to ₪0 needs a second tap.
      if (p === 0 && !confirmZero) { setConfirmZero(true); return; }
      if (product.variants.some((v) => v.price_cents !== p)) changes.price_cents = p;
    }
    if (f.cost.trim()) {
      const c = parseMoneyToCents(f.cost);
      if (Number.isNaN(c)) { toast.error(t("form.priceFormat")); return; }
      if (product.variants.some((v) => v.cost_cents !== c)) changes.cost_cents = c;
    }
    if (f.threshold.trim()) {
      const t = Number(f.threshold);
      if (product.variants.some((v) => v.low_stock_threshold !== t)) changes.low_stock_threshold = t;
    }
    if (!Object.keys(changes).length) { toast.error(t("errors.NO_CHANGES")); return; }
    startTransition(async () => {
      const res = await actions.saveProductEdit({
        storeId: product.store_id, name: product.name,
        itemIds: product.variants.map((v) => v.id), changes, reason,
        photoScope, photoItemId: base.id,
      });
      if (!res.ok) { toast.error(res.error); return; }
      toast.success(res.message);
      onClose();
    });
  };

  return (
    <Dialog open={!!product} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("form.editTitle", { name: product.name })}</DialogTitle>
          <DialogDescription>
            {t("productEdit.appliesTo", { count: product.variants.length })}
            {needsApproval && ` ${t("productEdit.approvalNote")}`}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="p-name">{t("form.productName")}</Label>
            <Input id="p-name" value={f.name} onChange={set("name")} required maxLength={200} dir="auto" />
          </div>
          <AltNameField
            id="p-alt-name"
            name={f.name}
            value={altName}
            enabled={product.alt_name !== undefined}
            onChange={setAltName}
          />
          {product.alt_name && f.name.trim() !== product.name
            && altName.trim() === (product.alt_name ?? "") && (
            <label className="flex min-h-11 items-center gap-2.5 text-sm font-medium">
              <input type="checkbox" checked={keepAlt} onChange={(e) => setKeepAlt(e.target.checked)}
                className="size-6 shrink-0 accent-brand-green-deep" />
              {t("altName.keepAfterRename")}
            </label>
          )}
          {product.alt_name && f.name.trim() !== product.name && !keepAlt
            && altName.trim() === (product.alt_name ?? "") && (
            <p className="text-xs text-muted-foreground">{t("altName.renameClears")}</p>
          )}
          <PhotoField value={imagePath} onChange={setImagePath} businessId={base.business_id} storeId={product.store_id} onUploadingChange={setUploading} />
          {product.variants.length > 1 && imagePath !== product.image_path && (
            <fieldset className="grid gap-1.5">
              <legend className="text-sm font-medium">{t("productEdit.photoScopeLabel")}</legend>
              {([
                ["product", t("productEdit.photoScopeProduct")],
                ["all", t("productEdit.photoScopeAll")],
              ] as const).map(([value, label]) => (
                <label key={value} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md border px-3 text-sm has-checked:border-primary has-checked:bg-brand-mint/40">
                  <input
                    type="radio" name="photo-scope" value={value}
                    checked={photoScope === value}
                    onChange={() => setPhotoScope(value)}
                    className="size-4 shrink-0 accent-primary"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </fieldset>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="p-category">{t("fields.category")}</Label>
            <Input id="p-category" list="p-category-options" value={f.category} onChange={set("category")} maxLength={100} dir="auto" />
            <datalist id="p-category-options">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="p-price">{t("form.priceLabel")}</Label>
              <Input id="p-price" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" value={f.price} onChange={set("price")} placeholder={samePrice ? "" : t("productEdit.varies")} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="p-cost">{t("form.costLabel")}</Label>
              <Input id="p-cost" inputMode="decimal" pattern="[0-9]*[.,]?[0-9]*" value={f.cost} onChange={set("cost")} placeholder={t("productEdit.varies")} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="p-threshold">{t("productEdit.alertAt")}</Label>
              <Input id="p-threshold" inputMode="numeric" pattern="[0-9]*" value={f.threshold} onChange={set("threshold")} placeholder={t("productEdit.varies")} />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t("productEdit.note")}</p>
          {confirmZero && (
            <p role="alert" className="rounded-md border border-brand-yellow/70 bg-brand-pale p-2.5 text-sm text-brand-olive">
              {t("form.zeroPriceWarningAll")}
            </p>
          )}
          {needsApproval && (
            <div className="grid gap-1.5">
              <Label htmlFor="p-reason">{t("form.reasonForOwner")}</Label>
              <Textarea id="p-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
            </div>
          )}
          {/* Always reachable: stays at the bottom of the sheet while the fields scroll. */}
          <div className="sticky -bottom-5 -mx-5 border-t bg-background px-5 pt-3 pb-5">
            <Button type="submit" size="lg" className="w-full" disabled={pending || uploading}>
              {pending ? t("common.saving") : confirmZero ? t("form.saveAtZero") : needsApproval ? t("productEdit.saveOrRequest") : t("productEdit.saveAll")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
