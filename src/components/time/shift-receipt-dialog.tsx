"use client";

import { useEffect, useRef, useState } from "react";
import { Download, FileText, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  canvasToBlob, canvasToPdf, drawShiftReceipt, receiptFileName, type ShiftReceiptData,
} from "@/lib/shift-receipt";
import { useLang, useLocale, useT } from "@/i18n/client";
import { dirOf } from "@/i18n/settings";

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Work-hours receipt for one or more finished shifts: preview, save as image or PDF, share. */
export function ShiftReceiptDialog({ data, onClose }: { data: ShiftReceiptData | null; onClose: () => void }) {
  const t = useT();
  const lang = useLang();
  const locale = useLocale();
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const png = useRef<Blob | null>(null);
  const [canShare, setCanShare] = useState(false);

  useEffect(() => {
    if (!data?.shifts.length) return;
    let cancelled = false;
    let url: string | null = null;
    setPreview(null);
    (async () => {
      try {
        const c = await drawShiftReceipt(data, { t, locale, dir: dirOf(lang), issuedAt: new Date() });
        const blob = await canvasToBlob(c, "image/png");
        if (cancelled) return;
        canvas.current = c;
        png.current = blob;
        url = URL.createObjectURL(blob);
        setPreview(url);
        const file = new File([blob], receiptFileName(data, "png"), { type: "image/png" });
        setCanShare(typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [file] }));
      } catch {
        if (!cancelled) toast.error(t("shiftReceipt.failed"));
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [data, t, locale, lang]);

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); } catch (e) {
      // The person closing the share sheet is not an error.
      if (!(e instanceof DOMException && e.name === "AbortError")) toast.error(t("shiftReceipt.failed"));
    } finally { setBusy(false); }
  };

  const ready = !!preview && !!data;

  return (
    <Dialog open={!!data} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("shiftReceipt.title")}</DialogTitle>
          <DialogDescription>{t("shiftReceipt.dialogNote")}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2">
          {canShare && (
            <Button className="col-span-2" disabled={!ready || busy} onClick={() => run(async () => {
              const file = new File([png.current!], receiptFileName(data!, "png"), { type: "image/png" });
              await navigator.share({ files: [file], title: t("shiftReceipt.title") });
            })}><Share2 /> {t("shiftReceipt.share")}</Button>
          )}
          <Button variant="outline" disabled={!ready || busy} onClick={() => run(async () => {
            download(png.current!, receiptFileName(data!, "png"));
          })}><Download /> {t("shiftReceipt.saveImage")}</Button>
          <Button variant="outline" disabled={!ready || busy} onClick={() => run(async () => {
            download(await canvasToPdf(canvas.current!), receiptFileName(data!, "pdf"));
          })}><FileText /> {t("shiftReceipt.savePdf")}</Button>
        </div>
        <div className="flex min-h-48 items-center justify-center rounded-lg border bg-muted/40 p-2">
          {preview
            // eslint-disable-next-line @next/next/no-img-element -- local blob URL of the drawn receipt
            ? <img src={preview} alt={t("shiftReceipt.title")} className="w-full rounded bg-white shadow-sm" />
            : <span className="text-sm text-muted-foreground">{t("common.loading")}</span>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
