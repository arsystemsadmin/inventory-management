import type { AgeBand } from "@/lib/store-modules";

/** Badge colours for how long a piece has been out. */
export const AGE_STYLE: Record<AgeBand, string> = {
  fresh: "bg-emerald-600 text-white",
  settling: "bg-black/60 text-white",
  slow: "bg-amber-500 text-black",
  stale: "bg-red-600 text-white",
};
