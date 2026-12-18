"use client";
import type * as React from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";
import { useLang } from "@/i18n/client";
import { dirOf } from "@/i18n/settings";

/**
 * Toasts in the Kitchen table system: flat white surface, hairline border,
 * 8px radius, no shadow, no richColors palette (the status icon carries
 * the meaning). Position, direction, close button and durations keep
 * Sonner's behavior; only the surface tokens change.
 */
export function Toaster(props: ToasterProps) {
  return (
    <Sonner
      position="top-center"
      closeButton
      dir={dirOf(useLang())}
      style={
        {
          fontFamily: "inherit",
          "--border-radius": "8px",
          "--normal-bg": "var(--card)",
          "--normal-bg-hover": "var(--muted)",
          "--normal-border": "var(--border)",
          "--normal-border-hover": "var(--border)",
          "--normal-text": "var(--card-foreground)",
          "--success-bg": "var(--card)",
          "--success-border": "var(--border)",
          "--success-text": "var(--card-foreground)",
          "--error-bg": "var(--card)",
          "--error-border": "var(--border)",
          "--error-text": "var(--card-foreground)",
          "--info-bg": "var(--card)",
          "--info-border": "var(--border)",
          "--info-text": "var(--card-foreground)",
          "--warning-bg": "var(--card)",
          "--warning-border": "var(--border)",
          "--warning-text": "var(--card-foreground)",
        } as React.CSSProperties
      }
      toastOptions={{ style: { boxShadow: "none" } }}
      {...props}
    />
  );
}
