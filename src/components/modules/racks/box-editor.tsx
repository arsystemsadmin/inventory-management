"use client";

import { useStockT } from "@/lib/stock-words";
import { useRef, useState } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Box } from "@/lib/rack-detect";

type Drag =
  | { mode: "draw"; x0: number; y0: number }
  | { mode: "move"; idx: number; px: number; py: number; orig: Box; moved: boolean }
  | { mode: "resize"; idx: number; corner: "tl" | "tr" | "bl" | "br"; orig: Box };

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const MIN = 0.03;

/**
 * The photo with a box on each item found. Tap a box to select it, then drag
 * it, pull a corner to resize, or ✕ to remove it. In draw mode, drag on the
 * photo to add a box the app missed. Boxes already linked to items (when
 * adding to an existing rack photo) are shown greyed and can't be changed.
 */
export function BoxEditor({ src, boxes, onChange, locked = [], drawing, onDrawn }: {
  src: string;
  boxes: Box[];
  onChange: (boxes: Box[]) => void;
  locked?: Box[];
  /** Drag on the photo adds a box (otherwise the page scrolls normally). */
  drawing: boolean;
  onDrawn: () => void;
}) {
  const st = useStockT();
  const ref = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [draft, setDraft] = useState<Box | null>(null);

  const at = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };
  const update = (idx: number, b: Box) => onChange(boxes.map((x, i) => (i === idx ? b : x)));

  const down = (e: React.PointerEvent, d: Drag) => {
    e.stopPropagation();
    ref.current?.setPointerCapture(e.pointerId);
    setDrag(d);
  };
  const move = (e: React.PointerEvent) => {
    if (!drag) return;
    const p = at(e);
    if (drag.mode === "draw") {
      setDraft({ x: Math.min(drag.x0, p.x), y: Math.min(drag.y0, p.y), w: Math.abs(p.x - drag.x0), h: Math.abs(p.y - drag.y0) });
    } else if (drag.mode === "move") {
      const dx = p.x - drag.px, dy = p.y - drag.py;
      if (!drag.moved && Math.hypot(dx, dy) < 0.01) return;
      const o = drag.orig;
      update(drag.idx, { ...o, x: clamp(Math.min(o.x + dx, 1 - o.w)), y: clamp(Math.min(o.y + dy, 1 - o.h)) });
      if (!drag.moved) setDrag({ ...drag, moved: true });
    } else {
      const o = drag.orig;
      let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
      if (drag.corner.includes("l")) x0 = Math.min(p.x, x1 - MIN); else x1 = Math.max(p.x, x0 + MIN);
      if (drag.corner.includes("t")) y0 = Math.min(p.y, y1 - MIN); else y1 = Math.max(p.y, y0 + MIN);
      update(drag.idx, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
  };
  const up = () => {
    if (drag?.mode === "draw") {
      if (draft && draft.w > MIN && draft.h > MIN) {
        onChange([...boxes, draft]);
        setSel(boxes.length);
        onDrawn();
      }
      setDraft(null);
    }
    setDrag(null);
  };

  return (
    <div ref={ref} data-testid="box-editor"
      className={cn("relative select-none overflow-hidden rounded-xl border", drawing ? "cursor-crosshair touch-none" : "touch-pan-y")}
      onPointerDown={(e) => {
        if (drawing) { const p = at(e); down(e, { mode: "draw", x0: p.x, y0: p.y }); }
        else setSel(null);
      }}
      onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {/* eslint-disable-next-line @next/next/no-img-element -- local photo being edited */}
      <img src={src} alt="" className="pointer-events-none block w-full" draggable={false} />
      {locked.map((b, i) => (
        <span key={`l${i}`} aria-hidden className="absolute rounded-md border-2 border-white/70 bg-black/35"
          style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }} />
      ))}
      {boxes.map((b, i) => {
        const on = sel === i;
        return (
          <div key={i} data-testid="detected-box"
            role="button" tabIndex={0} aria-pressed={on} aria-label={st("racks.boxN", { n: i + 1 })}
            onPointerDown={(e) => { if (drawing) return; setSel(i); const p = at(e); down(e, { mode: "move", idx: i, px: p.x, py: p.y, orig: b, moved: false }); }}
            onKeyDown={(e) => { if (e.key === "Delete" || e.key === "Backspace") { onChange(boxes.filter((_, j) => j !== i)); setSel(null); } }}
            className={cn("absolute rounded-md border-[2.5px] outline-none", on
              ? "z-20 touch-none border-blue-600 bg-blue-600/10 shadow-[0_0_0_1px_white]"
              : "z-10 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.45)]")}
            style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}>
            <span className={cn("absolute -top-px -start-px rounded-br-md rounded-tl px-1 text-[10px] font-bold text-white", on ? "bg-blue-600" : "bg-black")}>{i + 1}</span>
            {on && (
              <>
                <button type="button" aria-label={st("racks.removeBox", { n: i + 1 })} data-testid="remove-box"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => { e.stopPropagation(); onChange(boxes.filter((_, j) => j !== i)); setSel(null); }}
                  className="absolute start-1/2 top-1.5 z-10 grid size-7 -translate-x-1/2 place-items-center rounded-full bg-red-600 text-white shadow rtl:translate-x-1/2">
                  <X className="size-4" />
                </button>
                {(["tl", "tr", "bl", "br"] as const).map((c) => (
                  <span key={c} onPointerDown={(e) => down(e, { mode: "resize", idx: i, corner: c, orig: b })}
                    className={cn("absolute size-5 touch-none rounded-full border-2 border-blue-600 bg-white",
                      c.includes("t") ? "-top-2.5" : "-bottom-2.5", c.includes("l") ? "-left-2.5" : "-right-2.5")} />
                ))}
              </>
            )}
          </div>
        );
      })}
      {draft && (
        <span className="absolute rounded-md border-2 border-dashed border-emerald-600 bg-emerald-600/10"
          style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, width: `${draft.w * 100}%`, height: `${draft.h * 100}%` }} />
      )}
    </div>
  );
}
