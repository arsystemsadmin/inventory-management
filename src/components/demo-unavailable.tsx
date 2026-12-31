"use client";

import { useT } from "@/i18n/client";

/**
 * "Not in the demo" note by locale key, translated on the client so the
 * EN/HE switch flips it in place with zero requests (BIN-03).
 */
export function NoteText({ k, boxed = false }: { k: string; boxed?: boolean }) {
  const t = useT() as unknown as (key: string) => string;
  if (boxed) {
    return (
      <div className="rounded-lg border bg-card px-4 py-6">
        <p className="text-center text-sm text-muted-foreground">{t(k)}</p>
      </div>
    );
  }
  return <p className="py-10 text-center text-muted-foreground">{t(k)}</p>;
}

/** Back-compat alias: the demo-unavailable note is a NoteText. */
export const DemoUnavailable = NoteText;
