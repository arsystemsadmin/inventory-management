"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeftRight, BarChart3, Boxes, Clock, CreditCard, FileDown, Languages, LayoutDashboard, PackagePlus, QrCode,
  RotateCcw, ScanBarcode, ShieldCheck, Shirt, ShoppingBag, Sparkles, Store,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useActiveStore } from "@/lib/active-store";
import { demoContactUrl, markToured, pitchMeta, pitchRole, startPitchDemo, switchPitchRole, type DemoRole } from "@/lib/demo/pitch";
import { getState } from "@/lib/demo/store";
import { useLang, useT } from "@/i18n/client";

type FeatureKey = "dashboard" | "sell" | "split" | "restock" | "soldRestock" | "sales" | "vintage" | "shifts" | "clock" | "approvals" | "stores" | "labels" | "languages";
type Feature = { key: FeatureKey; Icon: typeof Boxes; href: string; role: DemoRole; store?: "vintage" | "all" };
/** What to show in a pitch, in the order it's usually shown. */
const FEATURES: Feature[] = [
  { key: "dashboard", Icon: LayoutDashboard, href: "/dashboard", role: "owner", store: "all" },
  { key: "sell", Icon: ShoppingBag, href: "/inventory", role: "employee" },
  { key: "split", Icon: CreditCard, href: "/inventory", role: "employee" },
  { key: "restock", Icon: PackagePlus, href: "/inventory?status=ALERTS", role: "owner" },
  { key: "soldRestock", Icon: FileDown, href: "/sales/restock?period=shift", role: "owner" },
  { key: "sales", Icon: BarChart3, href: "/sales?range=30d", role: "owner" },
  { key: "vintage", Icon: Shirt, href: "/inventory", role: "owner", store: "vintage" },
  { key: "shifts", Icon: Clock, href: "/payroll", role: "owner" },
  { key: "clock", Icon: Clock, href: "/clock", role: "employee" },
  { key: "approvals", Icon: ShieldCheck, href: "/approvals", role: "owner" },
  { key: "stores", Icon: Store, href: "/stores", role: "owner" },
  { key: "labels", Icon: ScanBarcode, href: "/inventory/labels", role: "owner" },
  { key: "languages", Icon: Languages, href: "", role: "owner" },
];

/** Thin bar on every demo screen: it's a demo, the tour, switch role, start over. */
export function PitchBar() {
  const t = useT();
  const lang = useLang();
  const router = useRouter();
  const { setActiveStore } = useActiveStore();
  const [tour, setTour] = useState(false);
  const [qr, setQr] = useState(false);
  const role = pitchRole();

  // First visit after starting: open the tour once.
  useEffect(() => {
    const m = pitchMeta();
    if (m && !m.toured) { setTour(true); markToured(); }
  }, []);

  const other: DemoRole = role === "employee" ? "owner" : "employee";
  const switchTo = (r: DemoRole) => { switchPitchRole(r); router.push("/app"); };
  const restart = async () => {
    if (!window.confirm(t("pitch.restartConfirm"))) return;
    await startPitchDemo(role ?? "owner", lang);
    router.push("/app");
  };
  const show = (f: Feature) => {
    setTour(false);
    if (!f.href) return;
    if (f.role !== role) switchPitchRole(f.role);
    if (f.store === "all") setActiveStore("");
    if (f.store === "vintage") {
      const v = getState().stores.find((s) => s.store_type === "vintage");
      if (v) setActiveStore(v.id);
    }
    router.push(f.href);
  };

  return (
    <>
      <div className="flex items-center gap-2 border-b border-violet-200 bg-violet-50 px-3 py-1.5 text-violet-950 dark:border-violet-900 dark:bg-violet-950 dark:text-violet-100" data-testid="pitch-bar">
        <span className="rounded-full bg-violet-600 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">{t("pitch.badge")}</span>
        <span className="hidden min-w-0 flex-1 truncate text-xs sm:block">
          {role === "employee" ? t("pitch.viewingEmployee") : t("pitch.viewingOwner")} · {t("pitch.nothingReal")}
        </span>
        <span className="flex-1 sm:hidden" />
        <button type="button" onClick={() => setTour(true)} data-testid="pitch-tour"
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold hover:bg-violet-100 dark:hover:bg-violet-900">
          <Sparkles className="size-3.5" /> {t("pitch.tour")}
        </button>
        <button type="button" onClick={() => switchTo(other)} data-testid="pitch-switch"
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold hover:bg-violet-100 dark:hover:bg-violet-900">
          <ArrowLeftRight className="size-3.5" /> {other === "employee" ? t("pitch.asEmployee") : t("pitch.asOwner")}
        </button>
        <button type="button" onClick={restart} aria-label={t("pitch.restart")} title={t("pitch.restart")} data-testid="pitch-restart"
          className="inline-flex items-center rounded-md p-1 hover:bg-violet-100 dark:hover:bg-violet-900">
          <RotateCcw className="size-3.5" />
        </button>
      </div>

      <Dialog open={tour} onOpenChange={setTour}>
        <DialogContent className="flex max-h-[92dvh] flex-col gap-3 sm:max-w-lg" data-testid="pitch-tour-dialog">
          <DialogHeader>
            <DialogTitle>{t("pitch.tourTitle")}</DialogTitle>
            <DialogDescription>{t("pitch.tourIntro")}</DialogDescription>
          </DialogHeader>
          <ul className="-mx-1 grid flex-1 gap-1 overflow-y-auto px-1">
            {FEATURES.map((f) => (
              <li key={f.key}>
                <button type="button" onClick={() => show(f)} disabled={!f.href} data-testid={`pitch-feature-${f.key}`}
                  className="flex w-full items-start gap-3 rounded-lg p-2 text-start hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-900 dark:text-violet-200">
                    <f.Icon className="size-4.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{t(`pitch.f.${f.key}.title`)}</span>
                    <span className="block text-xs text-muted-foreground">{t(`pitch.f.${f.key}.text`)}</span>
                  </span>
                  {f.href && (
                    <span className="shrink-0 self-center text-xs font-semibold text-violet-700 dark:text-violet-300">
                      {f.role === "employee" ? t("pitch.showEmployee") : t("pitch.show")}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <Button type="button" variant="outline" size="sm" onClick={() => { setTour(false); setQr(true); }} data-testid="pitch-share">
              <QrCode /> {t("pitch.share")}
            </Button>
            {demoContactUrl && (
              <Button asChild size="sm" className="ms-auto">
                <a href={demoContactUrl} target="_blank" rel="noopener noreferrer">{t("pitch.getIt")}</a>
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={qr} onOpenChange={setQr}>
        <DialogContent className="sm:max-w-sm" data-testid="pitch-qr">
          <DialogHeader>
            <DialogTitle>{t("pitch.share")}</DialogTitle>
            <DialogDescription>{t("pitch.shareText")}</DialogDescription>
          </DialogHeader>
          <ShareQr />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** QR of this demo's address, to show someone across the table. */
function ShareQr() {
  const [src, setSrc] = useState("");
  const url = typeof window === "undefined" ? "" : `${window.location.origin}/try`;
  useEffect(() => {
    let cancelled = false;
    import("qrcode").then((QR) => QR.toDataURL(url, { width: 480, margin: 1 })).then((u) => { if (!cancelled) setSrc(u); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [url]);
  return (
    <div className="grid justify-items-center gap-2">
      {/* eslint-disable-next-line @next/next/no-img-element -- a generated data: URL */}
      {src ? <img src={src} alt="" className="size-60 rounded-lg border bg-white p-2" /> : <div className="size-60 rounded-lg border bg-muted" />}
      <span className="text-sm font-medium" dir="ltr">{url.replace(/^https?:\/\//, "")}</span>
    </div>
  );
}
