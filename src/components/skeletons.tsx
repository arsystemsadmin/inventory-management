"use client";

import { useT } from "@/i18n/client";
import { cn } from "@/lib/utils";

/**
 * Placeholder pages shown the instant a page is opened, shaped like the page
 * that's on its way, so a tap always changes the screen at once.
 */
function Bone({ className }: { className?: string }) {
  return <div className={cn("rounded-md bg-muted", className)} />;
}

function Shell({ className, children }: { className?: string; children: React.ReactNode }) {
  const t = useT();
  return (
    <div className={cn("grid w-full animate-pulse gap-4 [animation-duration:1.4s]", className)} aria-busy="true" role="status">
      <span className="sr-only">{t("common.loading")}</span>
      {children}
    </div>
  );
}

const Title = ({ w = "w-40" }: { w?: string }) => <Bone className={cn("h-8", w)} />;

function Rows({ count = 6, thumb = false }: { count?: number; thumb?: boolean }) {
  return (
    <div className="grid gap-0 rounded-xl border">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 border-b p-3 last:border-b-0">
          {thumb && <Bone className="size-12 shrink-0 rounded-lg" />}
          <div className="grid flex-1 gap-2">
            <Bone className={cn("h-4", i % 3 === 0 ? "w-1/2" : i % 3 === 1 ? "w-2/3" : "w-2/5")} />
            <Bone className="h-3 w-1/4" />
          </div>
          <Bone className="h-5 w-16" />
        </div>
      ))}
    </div>
  );
}

function Tiles({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="grid gap-2 rounded-lg border p-3">
          <Bone className="h-3 w-16" />
          <Bone className="h-6 w-24" />
        </div>
      ))}
    </div>
  );
}

const Chips = ({ count = 4 }: { count?: number }) => (
  <div className="flex flex-wrap gap-2">
    {Array.from({ length: count }).map((_, i) => <Bone key={i} className="h-10 w-20" />)}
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
        <Bone className="h-9 w-28" />
      </div>
      <Bone className="h-10 w-full" />
      {tiles && <Tiles />}
      <Rows count={7} thumb={thumb} />
    </Shell>
  );
}

export function SalesSkeleton() {
  return (
    <Shell>
      <Title w="w-28" />
      <Chips count={5} />
      <Bone className="h-10 w-full" />
      <div className="grid grid-cols-2 gap-2"><Bone className="h-10" /><Bone className="h-10" /></div>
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
        <Bone className="h-9 w-32" />
      </div>
      <Chips count={4} />
      <Tiles count={4} />
      <Bone className="h-56 w-full rounded-xl" />
      <div className="grid gap-4 md:grid-cols-2">
        <Bone className="h-48 rounded-xl" />
        <Bone className="h-48 rounded-xl" />
      </div>
    </Shell>
  );
}

export function ClockSkeleton() {
  return (
    <Shell className="mx-auto max-w-xl">
      <Title w="w-32" />
      <div className="grid justify-items-center gap-3 rounded-xl border p-6">
        <Bone className="h-4 w-32" />
        <Bone className="h-10 w-40" />
        <Bone className="h-14 w-full rounded-lg" />
      </div>
      <Tiles count={2} />
      <Rows count={4} />
    </Shell>
  );
}

export function InboxSkeleton() {
  return (
    <Shell className="mx-auto max-w-2xl">
      <Title w="w-36" />
      <div className="grid rounded-xl border">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 border-b p-3 last:border-b-0">
            <Bone className="size-10 shrink-0 rounded-full" />
            <div className="grid flex-1 gap-2">
              <Bone className="h-4 w-1/3" />
              <Bone className="h-3 w-2/3" />
            </div>
          </div>
        ))}
      </div>
    </Shell>
  );
}

export function ChatSkeleton() {
  const bubbles: [boolean, string][] = [[false, "w-2/3"], [true, "w-1/2"], [false, "w-1/3"], [true, "w-3/5"], [false, "w-1/2"], [true, "w-1/4"]];
  return (
    <Shell className="mx-auto max-w-2xl">
      <div className="flex items-center gap-3">
        <Bone className="size-9 rounded-full" />
        <Bone className="h-6 w-40" />
      </div>
      <div className="grid gap-3 py-2">
        {bubbles.map(([mine, w], i) => (
          <Bone key={i} className={cn("h-12 rounded-2xl", w, mine && "justify-self-end")} />
        ))}
      </div>
      <Bone className="h-12 w-full rounded-full" />
    </Shell>
  );
}

export function FormSkeleton() {
  return (
    <Shell className="mx-auto max-w-2xl">
      <Title />
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="grid gap-3 rounded-xl border p-4">
          <Bone className="h-5 w-40" />
          <Bone className="h-10 w-full" />
          <Bone className="h-10 w-full" />
        </div>
      ))}
    </Shell>
  );
}
