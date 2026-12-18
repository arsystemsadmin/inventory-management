"use client";

import { useId, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";

/**
 * Ruled ledger-line field for the auth screens: small uppercase label,
 * icon at the inline start, hairline underline that thickens to ink on
 * focus and turns red on error. Native input so autocomplete, keyboard
 * types and the iOS 16px zoom rule keep working exactly as before.
 */
export function RuledField({
  label,
  icon: Icon,
  error,
  invalid,
  hint,
  ltrValue,
  passwordToggle,
  className,
  ...inputProps
}: {
  label: string;
  icon: LucideIcon;
  error?: string;
  /** Red underline without a message (the message lives elsewhere, e.g. a banner). */
  invalid?: boolean;
  hint?: string;
  /** Email/password values stay left-to-right inside the RTL layout. */
  ltrValue?: boolean;
  /** Render a Show/Hide text toggle; field starts masked. */
  passwordToggle?: boolean;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "size">) {
  const t = useT();
  const id = useId();
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const [shown, setShown] = useState(false);
  const type = passwordToggle ? (shown ? "text" : "password") : inputProps.type;

  return (
    <div className={cn("group", className)}>
      <label htmlFor={id} className="block text-[11px] font-semibold tracking-[0.04em] text-muted-foreground uppercase">
        {label}
      </label>
      <div
        className={cn(
          "relative flex min-h-12 items-center gap-2.5 border-b border-border",
          error || invalid ? "border-destructive" : "",
        )}
      >
        {/* Focus underline grows from the inline start the moment the
            field is touched; error keeps it red. */}
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-x-0 -bottom-px h-0.5 origin-left scale-x-0 transition-transform duration-200 ease-out rtl:origin-right",
            error || invalid ? "scale-x-100 bg-destructive" : "bg-primary group-focus-within:scale-x-100",
          )}
        />
        <Icon className="size-5 shrink-0 text-primary" strokeWidth={1.8} aria-hidden="true" />
        <input
          {...inputProps}
          id={id}
          type={type}
          aria-invalid={error || invalid ? true : undefined}
          aria-describedby={error ? errorId : hint ? hintId : undefined}
          className={cn(
            "min-w-0 flex-1 bg-transparent py-2.5 text-base outline-none placeholder:text-muted-foreground/70",
            ltrValue && "[direction:ltr] text-end",
          )}
        />
        {passwordToggle && (
          <button
            type="button"
            onClick={() => setShown((s) => !s)}
            aria-pressed={shown}
            className="min-h-11 shrink-0 px-1 text-xs font-semibold text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            {shown ? t("auth.hide") : t("auth.show")}
          </button>
        )}
      </div>
      {error ? (
        <p id={errorId} role="alert" className="mt-1.5 text-[13px] font-semibold text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="mt-1.5 text-[13px] text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
