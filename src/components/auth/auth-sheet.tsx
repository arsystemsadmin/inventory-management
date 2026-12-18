"use client";

import { useEffect, useRef } from "react";

/**
 * Material sheet for the auth screens. It rises from the bottom over the
 * artwork band on a spring (Apple sheet values: damping 0.8, response
 * 0.3) animated from the current on-screen value, so it can be
 * redirected mid-flight and never locks input. Reduced motion swaps
 * the slide for a short fade. Exit follows the same path (the sheet
 * simply unmounts with the route; no separate exit choreography).
 */
export function AuthSheet({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      el.style.opacity = "0";
      const id = requestAnimationFrame(() => {
        el.style.transition = "opacity 200ms ease";
        el.style.opacity = "1";
      });
      return () => cancelAnimationFrame(id);
    }
    // Spring integrator: damping ratio 0.8, response 0.3s.
    const stiffness = 260;
    const damping = 2 * 0.8 * Math.sqrt(stiffness);
    let y = 28;
    let v = 0;
    let last = performance.now();
    let raf = 0;
    el.style.transform = `translateY(${y}px)`;
    el.style.opacity = "0.4";
    const step = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.032);
      last = now;
      const force = -stiffness * y - damping * v;
      v += force * dt;
      y += v * dt;
      el.style.transform = `translateY(${y.toFixed(2)}px)`;
      el.style.opacity = String(Math.min(1, 1 - Math.abs(y) / 48));
      if (Math.abs(y) > 0.1 || Math.abs(v) > 1) {
        raf = requestAnimationFrame(step);
      } else {
        el.style.transform = "";
        el.style.opacity = "";
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <div
      ref={ref}
      className="relative z-10 -mt-5 flex w-full max-w-md flex-1 flex-col rounded-t-[20px] bg-background px-5 pt-2.5 pb-6 shadow-[0_-8px_24px_rgba(19,63,46,0.18)] will-change-transform"
    >
      <div aria-hidden="true" className="mx-auto mb-3.5 h-[5px] w-9 rounded-full bg-border" />
      {children}
    </div>
  );
}
