"use client";

import { useRef } from "react";

/**
 * One stable client request id per intent (F-14). The id is minted for a
 * signature (the cart contents, the item + quantity, …) and reused while
 * that exact intent is retried — a double-tap, or a retry after a timeout
 * whose write actually landed, sends the same id and the server replays
 * the first result instead of selling/adding twice. Changing the intent
 * (different signature) or calling reset() after success mints a fresh id,
 * so a legitimate repeat sale is never swallowed.
 */
export function useRequestId() {
  const current = useRef<{ signature: string; id: string } | null>(null);
  return {
    idFor(signature: string): string {
      if (!current.current || current.current.signature !== signature) {
        current.current = { signature, id: crypto.randomUUID() };
      }
      return current.current.id;
    },
    reset() {
      current.current = null;
    },
  };
}

/** Stable row id for a form row, keyed by what the row contains. */
export function useRowIds() {
  const ids = useRef(new Map<string, string>());
  return {
    idFor(signature: string): string {
      let id = ids.current.get(signature);
      if (!id) {
        id = crypto.randomUUID();
        ids.current.set(signature, id);
      }
      return id;
    },
    reset() {
      ids.current.clear();
    },
  };
}
