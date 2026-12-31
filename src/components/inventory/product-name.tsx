"use client";

import { useState } from "react";
import { Languages } from "lucide-react";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";
import Link from "next/link";

/**
 * Entered name + tap-to-translate (REQ-1). The entered name is shown
 * exactly as typed and never changes with the app language. Tapping
 * the translate button swaps in the other-language name (already in
 * the loaded data — client state only, zero requests) with the entered
 * name as a small secondary line. No alt name yet: a plain inline
 * state, with an add action when the caller allows editing.
 * altName === undefined means migration 39 has not run: no control.
 */
export function ProductName({
  name, altName, onAddTranslation, className, nameClassName, showSecondaryWhenMatched = false, href,
}: {
  name: string;
  altName?: string | null;
  onAddTranslation?: () => void;
  /** Entered name links here; the translate toggle never navigates. */
  href?: string;
  className?: string;
  nameClassName?: string;
  /** Search matched the alt name: keep the entered name visible under it. */
  showSecondaryWhenMatched?: boolean;
}) {
  const t = useT();
  const [shown, setShown] = useState<"entered" | "alt" | "none">("entered");
  if (altName === undefined) {
    return (
      <span className={cn("block min-w-0", className)}>
        {href ? (
          <Link href={href} onClick={(e) => e.stopPropagation()}
            className={cn("block truncate hover:underline", nameClassName)}>
            <bdi>{name}</bdi>
          </Link>
        ) : (
          <bdi className={cn("block truncate", nameClassName)}>{name}</bdi>
        )}
      </span>
    );
  }
  const alt = altName?.trim() || null;
  const showingAlt = shown === "alt" && !!alt;
  return (
    <span className={cn("block min-w-0", className)}>
      <span className="flex min-w-0 items-center gap-1">
        {href && !showingAlt ? (
          <Link href={href} onClick={(e) => e.stopPropagation()}
            className={cn("min-w-0 truncate hover:underline", nameClassName)}>
            <bdi>{name}</bdi>
          </Link>
        ) : (
          <bdi className={cn("min-w-0 truncate", nameClassName)}>{showingAlt ? alt : name}</bdi>
        )}
        <button
          type="button"
          aria-pressed={showingAlt}
          aria-label={showingAlt ? t("altName.showEntered") : t("altName.showOther")}
          title={showingAlt ? t("altName.showEntered") : t("altName.showOther")}
          data-testid="alt-name-toggle"
          onClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
            setShown((s) => (alt ? (s === "alt" ? "entered" : "alt") : s === "none" ? "entered" : "none"));
          }}
          className={cn(
            "press grid size-11 shrink-0 place-items-center rounded-full text-brand-meta",
            showingAlt && "bg-brand-mint text-primary",
          )}
        >
          <Languages className="size-5" strokeWidth={1.5} aria-hidden />
        </button>
      </span>
      {showingAlt && (
        <bdi className="block truncate text-xs text-brand-meta">{name}</bdi>
      )}
      {!showingAlt && showSecondaryWhenMatched && alt && (
        <bdi className="block truncate text-xs text-brand-meta">{alt}</bdi>
      )}
      {shown === "none" && !alt && (
        <span className="flex flex-wrap items-center gap-2 text-xs text-brand-meta">
          {t("altName.noTranslation")}
          {onAddTranslation && (
            <button
              type="button"
              className="press min-h-11 font-bold text-primary underline"
              onClick={(e) => { e.stopPropagation(); e.preventDefault(); onAddTranslation(); }}
            >
              {t("altName.addTranslation")}
            </button>
          )}
        </span>
      )}
    </span>
  );
}
