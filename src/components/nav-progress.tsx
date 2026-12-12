"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { finishNavigation, startNavigation, useNavProgress } from "@/lib/nav-progress";

/** A link the app will open itself (same site, same tab, plain click). */
function internalHref(e: MouseEvent): string | null {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!a || a.target && a.target !== "_self" || a.hasAttribute("download")) return null;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin) return null;
  // Only the hash changes: nothing to load.
  if (url.pathname === location.pathname && url.search === location.search) return null;
  return url.pathname + url.search;
}

/**
 * Thin bar along the top of the screen while the next page (or a reload
 * after switching store, language or filter) is on its way, so a tap is
 * answered straight away rather than when the page arrives.
 */
export function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const { loading } = useNavProgress();
  const [phase, setPhase] = useState<"idle" | "running" | "finishing">("idle");
  const [width, setWidth] = useState(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const href = internalHref(e);
      if (href) startNavigation(href);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // The new page is showing.
  useEffect(() => { finishNavigation(); }, [pathname, search]);

  useEffect(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    const later = (ms: number, f: () => void) => timers.current.push(setTimeout(f, ms));
    if (loading) {
      setPhase("running");
      setWidth(8);
      // Creeps towards the end without reaching it until the page is there.
      later(30, () => setWidth(60));
      later(1500, () => setWidth(80));
      later(5000, () => setWidth(92));
      // Never spin forever (e.g. a link that turned out to go nowhere).
      later(20000, finishNavigation);
    } else {
      setPhase((p) => (p === "idle" ? p : "finishing"));
      setWidth((w) => (w ? 100 : 0));
      later(350, () => { setPhase("idle"); setWidth(0); });
    }
    return () => timers.current.forEach(clearTimeout);
  }, [loading]);

  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-[3px]"
      // Appears at once; fades out just after reaching the end.
      style={{ opacity: phase === "running" ? 1 : 0, transition: phase === "running" ? "none" : "opacity 300ms ease 150ms" }}
    >
      <div
        className="h-full bg-emerald-600 shadow-[0_0_8px_rgba(5,150,105,0.6)] ltr:origin-left rtl:origin-right"
        style={{
          transform: `scaleX(${width / 100})`,
          transition: width === 0 ? "none" : width === 100 ? "transform 200ms ease-out" : width === 60 ? "transform 1.2s ease-out" : "transform 3s ease-out",
        }}
      />
    </div>
  );
}
