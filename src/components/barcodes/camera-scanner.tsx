"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";

/**
 * A short beep so the cashier knows the outcome without looking: high for
 * added, low for not found / out of stock / already at the stock cap.
 * The caller beeps (it knows the outcome), not the reader.
 */
export function scanBeep(ok: boolean) {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = ok ? 1400 : 440; g.gain.value = 0.08;
    o.connect(g); g.connect(ctx.destination);
    o.start(); o.stop(ctx.currentTime + (ok ? 0.09 : 0.18));
    o.onended = () => ctx.close();
  } catch { /* no audio */ }
  try { navigator.vibrate?.(ok ? 40 : [40, 60, 40]); } catch { /* ignore */ }
}

/**
 * Live camera barcode reader (EAN-13, Code 128, QR…). Keeps scanning until
 * closed; the same code is ignored for 1.5 s so one item isn't added twice.
 */
export function CameraScanner({ onCode, onClose, hint }: { onCode: (code: string) => void; onClose: () => void; hint?: string }) {
  const t = useT();
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const last = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const handler = useRef(onCode);
  handler.current = onCode;

  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    (async () => {
      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        if (cancelled || !video.current) return;
        const reader = new BrowserMultiFormatReader();
        const controls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: "environment" } }, audio: false },
          video.current,
          (result) => {
            if (!result) return;
            const code = result.getText().trim();
            const now = Date.now();
            if (code === last.current.code && now - last.current.at < 1500) return;
            last.current = { code, at: now };
            handler.current(code);
          },
        );
        if (cancelled) controls.stop(); else stop = () => controls.stop();
      } catch (e) {
        const name = (e as { name?: string })?.name;
        setError(name === "NotAllowedError" ? t("scan.cameraDenied") : name === "NotFoundError" ? t("scan.noCamera") : t("scan.cameraError"));
      }
    })();
    return () => { cancelled = true; stop?.(); };
  }, [t]);

  return (
    <div className="space-y-2">
      <div className="relative overflow-hidden rounded-lg bg-black">
        <video ref={video} className="aspect-[4/3] w-full object-cover" muted playsInline />
        <div className="pointer-events-none absolute inset-x-8 top-1/2 h-0.5 -translate-y-1/2 bg-red-500/80" />
        <Button size="icon" variant="secondary" className="absolute end-2 top-2 size-8" onClick={onClose} aria-label={t("scan.close")}>
          <X className="size-4" />
        </Button>
      </div>
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Camera className="size-4" /> {error ?? hint ?? t("scan.hint")}
      </p>
    </div>
  );
}

/**
 * USB / Bluetooth scanners act as a keyboard: they type the code in a fast
 * burst and finish with Enter (some are set to Tab). Catches that burst
 * anywhere on the page and reports it, without moving focus.
 *
 * Context rules: a burst that lands in a focused input / textarea / select /
 * contentEditable is left alone — the field owns those keys (the Sell search
 * box handles its own exact-match Enter). Slow typing never qualifies: each
 * key must follow the last within 60 ms and the code needs 6+ characters.
 * Callers pass `enabled=false` while a dialog or sheet owns the screen, so a
 * scan never adds behind a payment or variation picker.
 */
export function useScannerGun(onCode: (code: string) => void, enabled = true) {
  const handler = useRef(onCode);
  handler.current = onCode;
  useEffect(() => {
    if (!enabled) return;
    let buf = "";
    let lastAt = 0;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const now = Date.now();
      if (now - lastAt > 60) buf = "";
      lastAt = now;
      if (e.key === "Enter" || e.key === "Tab") {
        if (buf.length >= 6) { e.preventDefault(); handler.current(buf); }
        buf = "";
        return;
      }
      if (e.key.length === 1) buf += e.key;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}
