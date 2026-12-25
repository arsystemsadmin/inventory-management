"use client";

import { useEffect, useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A flat white section with a tap-to-collapse header. With `storageKey`,
 * the open/closed choice is remembered on this device.
 *
 * Kept as a local component (not Astryx Collapsible) so the header stays
 * a real heading wrapping the toggle button and the summary can wrap
 * instead of truncating; open state, persistence and summary behavior
 * are unchanged.
 */
export function CollapsibleSection({
  title, summary, storageKey, defaultOpen = true, children, className,
}: {
  title: React.ReactNode;
  /** Shown in the header (e.g. a total), handy while collapsed. */
  summary?: React.ReactNode;
  storageKey?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  useEffect(() => {
    if (!storageKey) return;
    try {
      const v = window.localStorage.getItem(`binventory-section-${storageKey}`);
      if (v !== null) setOpen(v === "1");
    } catch { /* ignore */ }
  }, [storageKey]);
  const toggle = () => {
    setOpen((o) => {
      if (storageKey) { try { window.localStorage.setItem(`binventory-section-${storageKey}`, o ? "0" : "1"); } catch { /* ignore */ } }
      return !o;
    });
  };
  return (
    <section className={cn("min-w-0 rounded-lg border border-border bg-card", className)}>
      <h2>
        <button type="button" onClick={toggle} aria-expanded={open} aria-controls={id}
          className="flex min-h-12 w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg px-4 py-3 text-start outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          <span className="min-w-0 break-words font-semibold">{title}</span>
          {summary !== undefined && <span className="ms-auto min-w-0 break-words text-end text-sm tabular-nums text-muted-foreground">{summary}</span>}
          <ChevronDown className={cn("size-5 shrink-0 text-muted-foreground transition-transform", summary === undefined && "ms-auto", open && "rotate-180")} strokeWidth={1.5} aria-hidden />
        </button>
      </h2>
      {open && <div id={id} className="border-t border-border px-4 py-3">{children}</div>}
    </section>
  );
}
