"use client";

import { Skeleton } from "@astryxdesign/core/Skeleton";
import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";

/**
 * Placeholder pages shown the instant a page is opened, shaped like the page
 * that's on its way, so a tap always changes the screen at once. Bones are
 * Astryx Skeletons sized to the flat surfaces they stand in for (48px
 * fields, 44px buttons, 8px-radius sections).
 */
type BoneProps = {
  width?: number | string;
  height?: number | string;
  radius?: 0 | 1 | 2 | 3 | 4 | "rounded" | "none";
  index?: number;
};

function Bone({ width = "100%", height = 16, radius = 3, index = 0 }: BoneProps) {
  return <Skeleton width={width} height={height} radius={radius} index={index} />;
}

function Shell({ className, children }: { className?: string; children: React.ReactNode }) {
  const t = useT();
  return (
    <div
      className={cn("grid w-full gap-4 [&_*]:motion-reduce:animate-none", className)}
      aria-busy="true"
      role="status"
    >
      <span className="sr-only">{t("common.loading")}</span>
      {children}
    </div>
  );
}

const Title = ({ width = 160 }: { width?: number }) => <Bone width={width} height={32} />;

function Rows({ count = 6, thumb = false }: { count?: number; thumb?: boolean }) {
  return (
    <div className="divide-y rounded-lg border bg-card">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 p-3">
          {thumb && <Bone width={48} height={48} index={i} />}
          <div className="grid min-w-0 flex-1 gap-2">
            <Bone width={i % 3 === 0 ? "50%" : i % 3 === 1 ? "66%" : "40%"} height={16} index={i} />
            <Bone width="25%" height={12} index={i} />
          </div>
          <Bone width={64} height={20} index={i} />
        </div>
      ))}
    </div>
  );
}

function Tiles({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="grid gap-2 rounded-lg border bg-card p-3">
          <Bone width={64} height={12} index={i} />
          <Bone width={96} height={24} index={i} />
        </div>
      ))}
    </div>
  );
}

const Chips = ({ count = 4 }: { count?: number }) => (
  <div className="flex flex-wrap gap-2">
    {Array.from({ length: count }).map((_, i) => <Bone key={i} width={80} height={44} index={i} />)}
  </div>
);

/** Any page: a title, a few figures and a list. */
export function PageSkeleton() {
  return (
    <Shell>
      <Title />
      <Tiles />
      <Rows />
    </Shell>
  );
}

/** Lists with a search box (inventory, stores, employees…). */
export function ListSkeleton({ thumb = true, tiles = false }: { thumb?: boolean; tiles?: boolean }) {
  return (
    <Shell>
      <div className="flex items-center justify-between gap-2">
        <Title />
        <Bone width={112} height={44} />
      </div>
      <Bone height={48} />
      {tiles && <Tiles />}
      <Rows count={7} thumb={thumb} />
    </Shell>
  );
}

export function SalesSkeleton() {
  return (
    <Shell>
      <Title width={112} />
      <Chips count={5} />
      <Bone height={48} />
      <div className="grid grid-cols-2 gap-2"><Bone height={48} /><Bone height={48} index={1} /></div>
      <Rows count={5} />
      <Tiles />
    </Shell>
  );
}

export function DashboardSkeleton() {
  return (
    <Shell>
      <div className="flex items-center justify-between gap-2">
        <Title />
        <Bone width={128} height={44} />
      </div>
      <Chips count={4} />
      <Tiles count={4} />
      <Bone height={224} radius={4} />
      <div className="grid gap-4 md:grid-cols-2">
        <Bone height={192} radius={4} />
        <Bone height={192} radius={4} index={1} />
      </div>
    </Shell>
  );
}

export function ClockSkeleton() {
  return (
    <Shell className="mx-auto max-w-xl">
      <Title width={128} />
      <div className="grid justify-items-center gap-3 rounded-lg border bg-card p-6">
        <Bone width={128} height={16} />
        <Bone width={160} height={40} />
        <Bone height={56} />
      </div>
      <Tiles count={2} />
      <Rows count={4} />
    </Shell>
  );
}

export function InboxSkeleton() {
  return (
    <Shell className="mx-auto max-w-2xl">
      <Title width={144} />
      <div className="divide-y rounded-lg border bg-card">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 p-3">
            <Bone width={40} height={40} radius="rounded" index={i} />
            <div className="grid min-w-0 flex-1 gap-2">
              <Bone width="33%" height={16} index={i} />
              <Bone width="66%" height={12} index={i} />
            </div>
          </div>
        ))}
      </div>
    </Shell>
  );
}

export function ChatSkeleton() {
  const bubbles: [boolean, string][] = [[false, "66%"], [true, "50%"], [false, "33%"], [true, "60%"], [false, "50%"], [true, "25%"]];
  return (
    <Shell className="mx-auto max-w-2xl">
      <div className="flex items-center gap-3">
        <Bone width={36} height={36} radius="rounded" />
        <Bone width={160} height={24} />
      </div>
      <div className="grid gap-3 py-2">
        {bubbles.map(([mine, w], i) => (
          <div key={i} className={cn("flex", mine && "justify-end")}>
            <Bone width={w} height={48} radius={4} index={i} />
          </div>
        ))}
      </div>
      <Bone height={48} radius={4} />
    </Shell>
  );
}

export function FormSkeleton() {
  return (
    <Shell className="mx-auto max-w-2xl">
      <Title />
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="grid gap-3 rounded-lg border bg-card p-4">
          <Bone width={160} height={20} index={i} />
          <Bone height={48} index={i} />
          <Bone height={48} index={i} />
        </div>
      ))}
    </Shell>
  );
}
