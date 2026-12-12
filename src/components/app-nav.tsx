"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePendingPath } from "@/lib/nav-progress";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard, Store, Package, Receipt, ClipboardCheck, Users, Wallet, Clock, Settings, Menu, X, CalendarCheck, MessageCircle,
  Camera, Shirt, Gem, BarChart3,
} from "lucide-react";
import { useStoreType } from "@/lib/active-store";
import { storeModule, type StoreModule } from "@/lib/store-modules";
import { LanguageSwitcher } from "@/components/language-switcher";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";
import type { Role } from "@/lib/types";

const OWNER = [
  { href: "/dashboard", label: "nav.dashboard", icon: LayoutDashboard },
  { href: "/stores", label: "nav.stores", icon: Store },
  { href: "/inventory", label: "nav.inventory", icon: Package },
  { href: "/sales", label: "nav.sales", icon: Receipt },
  { href: "/closing", label: "nav.closing", icon: CalendarCheck },
  { href: "/approvals", label: "nav.approvals", icon: ClipboardCheck },
  { href: "/employees", label: "nav.employees", icon: Users },
  { href: "/payroll", label: "nav.payroll", icon: Wallet },
  { href: "/messages", label: "nav.messages", icon: MessageCircle },
  { href: "/settings", label: "nav.settings", icon: Settings },
] as const;
const EMPLOYEE = [
  { href: "/stores", label: "nav.myStores", icon: Store },
  { href: "/inventory", label: "nav.inventory", icon: Package },
  { href: "/sales", label: "nav.sales", icon: Receipt },
  { href: "/clock", label: "nav.clock", icon: Clock },
  { href: "/closing", label: "nav.closing", icon: CalendarCheck },
  { href: "/approvals", label: "nav.requests", icon: ClipboardCheck },
  { href: "/messages", label: "nav.messages", icon: MessageCircle },
  { href: "/settings", label: "nav.settings", icon: Settings },
] as const;

type NavItem = { href: string; label: string; icon: React.ComponentType<{ className?: string }>; primary?: boolean };

/**
 * The tabs for this kind of store: the stock tab takes the store's own name
 * and icon, and stores of one-off pieces get an "Add" tab and a report.
 */
function navFor(role: Role, mod: StoreModule): NavItem[] {
  const base: NavItem[] = (role === "owner" ? OWNER : EMPLOYEE).map((i) => ({ ...i }));
  const out: NavItem[] = [];
  for (const item of base) {
    if (item.href === "/inventory") {
      out.push({ ...item, label: mod.stockLabel, icon: mod.stock === "rack" ? (mod.type === "jewelry" ? Gem : Shirt) : Package });
      if (mod.addFlow === "pieces") out.push({ href: "/inventory/add", label: "nav.add", icon: Camera, primary: true });
      if (role === "owner" && mod.reports === "rack") out.push({ href: "/reports", label: "nav.reports", icon: BarChart3 });
      continue;
    }
    out.push(item);
  }
  return out;
}

export function AppNav({
  role, pendingApprovals, unreadMessages = 0, variant,
}: { role: Role; pendingApprovals: number; unreadMessages?: number; variant: "desktop" | "mobile" }) {
  // The tapped page counts as current straight away, while it loads.
  const pendingPath = usePendingPath();
  const currentPath = usePathname();
  const pathname = pendingPath ?? currentPath;
  const t = useT();
  const mod = storeModule(useStoreType());
  const items = navFor(role, mod);
  // The most specific tab wins: "Add" (/inventory/add) is not also "Rack" (/inventory).
  const matches = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const current = items.map((i) => i.href).filter(matches).sort((a, b) => b.length - a.length)[0];
  const isActive = (href: string) => href === current;

  // Things waiting for this person, shown as a red count on the tab.
  const counts: Record<string, number> = { "/approvals": pendingApprovals, "/messages": unreadMessages };
  const badge = (href: string) =>
    (counts[href] ?? 0) > 0 ? (
      <span className="absolute -top-1 end-0 md:static md:ms-1 min-w-4 h-4 rounded-full bg-red-600 px-1 text-[10px] leading-4 text-white text-center">
        {counts[href] > 99 ? "99+" : counts[href]}
      </span>
    ) : null;

  // On computers Messages is an icon in the header (see MessagesButton), so the bar fits.
  if (variant === "desktop") return (
      // Every label only fits on wide screens; below that the links are icons
      // (with a tooltip) and the current page keeps its label. The bar scrolls
      // inside itself rather than ever widening the page.
      <nav className="hidden md:flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        {items.filter((i) => i.href !== "/messages").map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            title={t(label as never)}
            aria-label={t(label as never)}
            className={cn(
              "relative flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-2 text-sm font-medium transition-colors active:bg-secondary/70",
              isActive(href) ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="size-4" />
            <span className={isActive(href) ? undefined : "hidden 2xl:inline"}>{t(label as never)}</span>
            {badge(href)}
          </Link>
        ))}
      </nav>
  );
  // Mobile: thumb-reachable bottom tab bar. Must live outside the header:
  // backdrop-filter on an ancestor would make `fixed` relative to it.
  return <MobileNav items={items} mainTabs={mod.mobileTabs[role]} counts={counts} isActive={isActive} badge={badge} />;
}

function MobileNav({
  items, mainTabs, counts, isActive, badge,
}: {
  items: NavItem[];
  mainTabs: string[];
  counts: Record<string, number>;
  isActive: (href: string) => boolean;
  badge: (href: string) => React.ReactNode;
}) {
  const t = useT();
  // Closes the menu as soon as a page in it is tapped.
  const pendingPath = usePendingPath();
  const currentPath = usePathname();
  const pathname = pendingPath ?? currentPath;
  const [open, setOpen] = useState(false);
  const main = mainTabs.map((h) => items.find((i) => i.href === h)).filter((i): i is NavItem => !!i);
  const more = items.filter((i) => !mainTabs.includes(i.href));
  const moreActive = more.some((i) => isActive(i.href));
  // Badge on "More" when something inside it needs attention.
  const moreBadge = more.some((i) => (counts[i.href] ?? 0) > 0);

  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const tab = "relative flex flex-1 flex-col items-center gap-0.5 px-1 py-2 text-[11px] font-medium transition-[color,transform] active:scale-90 [-webkit-tap-highlight-color:transparent]";
  return (
    <>
      {open && (
        <div className="md:hidden fixed inset-0 z-40 bg-black/30" onClick={() => setOpen(false)} aria-hidden />
      )}
      {open && (
        <div
          id="more-menu"
          role="menu"
          className="md:hidden fixed inset-x-2 z-50 rounded-2xl border bg-background p-2 shadow-xl bottom-[calc(4.25rem+env(safe-area-inset-bottom))]"
        >
          <ul className="grid gap-1">
            {more.map(({ href, label, icon: Icon }) => (
              <li key={href}>
                <Link
                  href={href}
                  role="menuitem"
                  className={cn(
                    "flex items-center gap-3 rounded-lg px-3 py-3 text-base font-medium active:bg-secondary",
                    isActive(href) ? "bg-secondary" : "hover:bg-muted",
                  )}
                >
                  <Icon className="size-5 text-muted-foreground" />
                  <span className="flex-1">{t(label as never)}</span>
                  {(counts[href] ?? 0) > 0 && (
                    <span className="min-w-5 rounded-full bg-red-600 px-1.5 text-center text-xs leading-5 text-white">{counts[href]}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-1 flex items-center justify-between border-t px-3 pt-3 pb-1">
            <span className="text-sm text-muted-foreground">{t("common.language")}</span>
            <LanguageSwitcher />
          </div>
          <p className="px-3 pt-2 pb-1 text-center text-[11px] text-muted-foreground">{t("brand.productOf")}</p>
        </div>
      )}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-50 border-t bg-background/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
        <div className="flex">
          {main.map(({ href, label, icon: Icon, primary }) => primary ? (
            // The main action of the store (e.g. photograph a new piece): a raised round button.
            <Link key={href} href={href} aria-label={t(label as never)} className={cn(tab, "text-foreground")}>
              <span className={cn(
                "-mt-5 grid size-12 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg ring-4 ring-background",
                isActive(href) && "ring-primary/30",
              )}>
                <Icon className="size-6" />
              </span>
              {t(label as never)}
            </Link>
          ) : (
            <Link key={href} href={href} className={cn(tab, isActive(href) ? "text-foreground" : "text-muted-foreground")}>
              <Icon className={cn("size-6", isActive(href) && "stroke-[2.5]")} />
              {t(label as never)}
              {badge(href)}
            </Link>
          ))}
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="more-menu"
            className={cn(tab, moreActive || open ? "text-foreground" : "text-muted-foreground")}
          >
            {open ? <X className="size-6" /> : <Menu className={cn("size-6", moreActive && "stroke-[2.5]")} />}
            {t("nav.more")}
            {moreBadge && <span className="absolute top-1.5 end-[30%] size-2.5 rounded-full bg-red-600" aria-hidden />}
          </button>
        </div>
      </nav>
    </>
  );
}

/** Header chat icon with the unread count (computers; phones use the tab bar). */
export function MessagesButton({ unread }: { unread: number }) {
  const pendingPath = usePendingPath();
  const currentPath = usePathname();
  const pathname = pendingPath ?? currentPath;
  const t = useT();
  const active = pathname === "/messages" || pathname.startsWith("/messages/");
  const label = unread > 0 ? `${t("nav.messages")} (${unread})` : t("nav.messages");
  return (
    <Link
      href="/messages"
      aria-label={label}
      title={label}
      className={cn(
        "relative hidden size-9 shrink-0 items-center justify-center rounded-md md:inline-flex",
        active ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      <MessageCircle className="size-5" />
      {unread > 0 && (
        <span className="absolute -top-0.5 -end-0.5 min-w-4 h-4 rounded-full bg-red-600 px-1 text-[10px] leading-4 text-white text-center">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}
