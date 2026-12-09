import { Boxes } from "lucide-react";
import { cn } from "@/lib/utils";

/** AR Systems' site. Binventory is one of its products. */
export const AR_SYSTEMS_URL = "https://arsystems.dev";

/**
 * Product lockup with the parent brand underneath, the way cloud products sit
 * under their company: "Binventory" first, "by AR Systems" quietly below.
 */
export function BrandMark({ className, size = "md" }: { className?: string; size?: "md" | "lg" }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <span className={cn("grid shrink-0 place-items-center rounded-xl bg-foreground text-background shadow-sm",
        size === "lg" ? "size-11" : "size-9")}>
        <Boxes className={size === "lg" ? "size-6" : "size-5"} />
      </span>
      <span className="grid leading-tight">
        <span className={cn("font-bold tracking-tight", size === "lg" ? "text-2xl" : "text-lg")}>Binventory</span>
        <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">by AR Systems</span>
      </span>
    </span>
  );
}

/** Small signature line: "A product of AR Systems · arsystems.dev". */
export function ArSystemsSignature({ label, className }: { label: string; className?: string }) {
  return (
    <p className={cn("text-xs text-muted-foreground", className)}>
      {/* Isolated so Hebrew text and the English link never swap places. */}
      <bdi>{label}</bdi>{" · "}
      <a href={AR_SYSTEMS_URL} target="_blank" rel="noopener" dir="ltr" className="inline-block font-medium text-foreground/80 underline-offset-4 hover:underline">
        arsystems.dev
      </a>
    </p>
  );
}
