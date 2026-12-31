"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePendingPath } from "@/lib/nav-progress";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard, Store, Package, Receipt, ShoppingBag, ClipboardCheck, Users, Wallet, Clock, Settings, Menu, X, CalendarCheck, MessageCircle,
  Camera, Shirt, Gem, BarChart3,
} from "lucide-react";
import { useStoreType } from "@/lib/active-store";
import { storeModule, type StoreModule } from "@/lib/store-modules";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";
import type { Role } from "@/lib/types";

const OWNER = [
  { href: "/dashboard", label: "nav.dashboard", icon: LayoutDashboard },
  { href: "/stores", label: "nav.stores", icon: Store },
  { href: "/inventory", label: "nav.inventory", icon: Package },
  { href: "/sales", label: "nav.sales", icon: Receipt },
  { href: "/sell", label: "nav.sell", icon: ShoppingBag, primary: true },
  { href: "/clock", label: "nav.clock", icon: Clock },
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
  { href: "/sell", label: "nav.sell", icon: ShoppingBag, primary: true },
  { href: "/clock", label: "nav.clock", icon: Clock },
  { href: "/closing", label: "nav.closing", icon: CalendarCheck },
  { href: "/approvals", label: "nav.requests", icon: ClipboardCheck },
  { href: "/messages", label: "nav.messages", icon: MessageCircle },
  { href: "/settings", label: "nav.settings", icon: Settings },
] as const;

type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number; "aria-hidden"?: boolean }>;
  primary?: boolean;
};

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

  // Things waiting for this person, shown as a count on the tab.
  const counts: Record<string, number> = { "/approvals": pendingApprovals, "/messages": unreadMessages };
  const countText = (href: string) => ((counts[href] ?? 0) > 99 ? "99+" : String(counts[href]));
  const named = (label: string, href: string) =>
    (counts[href] ?? 0) > 0 ? `${label} (${countText(href)})` : label;
  const badge = (href: string, className?: string) =>
    (counts[href] ?? 0) > 0 ? (
      <Badge variant="destructive" className={className} aria-hidden>
        {countText(href)}
      </Badge>
    ) : null;

  // On computers Messages is an icon in the header (see MessagesButton), so the bar fits.
  if (variant === "desktop") return (
      // Every label stays visible; the bar scrolls inside itself rather than
      // ever widening the page.
      <nav className="hidden md:flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:thin] xl:gap-1">
        {items.filter((i) => i.href !== "/messages").map(({ href, label, icon: Icon }) => {
          const text = t(label as never);
          const active = isActive(href);
          return (
            <Link prefetch={false}
              key={href}
              href={href}
              title={named(text, href)}
              aria-label={named(text, href)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[13px] transition-colors 2xl:px-3 2xl:text-sm",
                active
                  ? "font-semibold text-primary"
                  : "font-medium text-muted-foreground hover:bg-muted hover:text-foreground active:bg-muted",
              )}
            >
              <Icon className="hidden size-5 shrink-0 2xl:block" strokeWidth={1.5} aria-hidden />
              {text}
              {badge(href)}
              {active && <span aria-hidden className="absolute inset-x-3 bottom-1 h-[3px] rounded-t-sm bg-brand-yellow" />}
            </Link>
          );
        })}
      </nav>
  );
  // Mobile: thumb-reachable bottom tab bar. Must live outside the header:
  // backdrop-filter on an ancestor would make `fixed` relative to it.
  return <MobileNav items={items} mainTabs={mod.mobileTabs[role]} counts={counts} isActive={isActive} badge={badge} named={named} />;
}

function MobileNav({
  items, mainTabs, counts, isActive, badge, named,
}: {
  items: NavItem[];
  mainTabs: string[];
  counts: Record<string, number>;
  isActive: (href: string) => boolean;
  badge: (href: string, className?: string) => React.ReactNode;
  named: (label: string, href: string) => string;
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
  const moreCount = more.reduce((n, i) => n + (counts[i.href] ?? 0), 0);
  const moreBadge = moreCount > 0;

  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const tab = "relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 px-1 py-2 text-xs transition-colors active:bg-muted [-webkit-tap-highlight-color:transparent]";
  return (
    <>
      {open && (
        <div className="md:hidden fixed inset-0 z-40 bg-black/30" onClick={() => setOpen(false)} aria-hidden />
      )}
      {open && (
        <div
          id="more-menu"
          role="menu"
          className="md:hidden fixed inset-x-2 z-50 rounded-lg border border-border bg-card p-2 bottom-[calc(4rem+env(safe-area-inset-bottom))]"
        >
          <ul className="grid gap-1">
            {more.map(({ href, label, icon: Icon }) => {
              const text = t(label as never);
              const active = isActive(href);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    role="menuitem"
                    aria-label={named(text, href)}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "relative flex min-h-12 items-center gap-3 rounded-md px-3 py-2 text-base active:bg-muted",
                      active ? "bg-muted font-semibold text-primary" : "font-medium hover:bg-muted",
                    )}
                  >
                    {active && <span aria-hidden className="absolute inset-y-2 start-0 w-[3px] rounded-e-sm bg-brand-yellow" />}
                    <Icon className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden />
                    <span className="flex-1">{text}</span>
                    {badge(href)}
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="mt-1 flex items-center justify-between border-t border-border px-3 pt-3 pb-1">
            <span className="text-sm text-muted-foreground">{t("common.language")}</span>
            <LanguageSwitcher />
          </div>
          <p className="px-3 pt-2 pb-1 text-center text-xs text-muted-foreground">{t("brand.productOf")}</p>
        </div>
      )}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-50 border-t border-border bg-background pb-[env(safe-area-inset-bottom)]">
        <div className="flex">
          {main.map(({ href, label, icon: Icon, primary }) => {
            const text = t(label as never);
            const active = isActive(href);
            return primary ? (
              // The main action of the store (e.g. photograph a new piece): a raised flat square.
              <Link prefetch={false}
                key={href}
                href={href}
                aria-label={named(text, href)}
                aria-current={active ? "page" : undefined}
                className={cn(tab, active ? "font-semibold text-primary" : "font-medium text-foreground")}
              >
                <span className={cn(
                  href === "/sell" ? "grid h-9 w-14 place-items-center rounded-full bg-brand-yellow text-brand-deep" : "-mt-5 grid size-12 place-items-center rounded-lg bg-primary text-primary-foreground ring-4 ring-background",
                )}>
                  <Icon className="size-5" strokeWidth={1.5} aria-hidden />
                </span>
                {text}
                {active && <span aria-hidden className="absolute bottom-1 h-[3px] w-10 rounded-t-sm bg-brand-yellow" />}
              </Link>
            ) : (
              <Link prefetch={false}
                key={href}
                href={href}
                aria-label={named(text, href)}
                aria-current={active ? "page" : undefined}
                className={cn(tab, active ? "font-semibold text-primary" : "font-medium text-muted-foreground")}
              >
                {active && <span aria-hidden className="absolute top-0 h-[3px] w-10 rounded-b-sm bg-brand-yellow" />}
                <Icon className="size-5" strokeWidth={1.5} aria-hidden />
                {text}
                {badge(href, "absolute top-1.5 end-2")}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="more-menu"
            aria-label={moreBadge ? `${t("nav.more")} (${moreCount > 99 ? "99+" : moreCount})` : t("nav.more")}
            className={cn(tab, moreActive || open ? "font-semibold text-primary" : "font-medium text-muted-foreground")}
          >
            {moreActive && !open && <span aria-hidden className="absolute top-0 h-[3px] w-10 rounded-b-sm bg-brand-yellow" />}
            {open ? <X className="size-5" strokeWidth={1.5} aria-hidden /> : <Menu className="size-5" strokeWidth={1.5} aria-hidden />}
            {t("nav.more")}
            {moreBadge && <span className="absolute top-1.5 end-[30%] size-2.5 rounded-full bg-destructive" aria-hidden />}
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
  const label = unread > 0 ? `${t("nav.messages")} (${unread > 99 ? "99+" : unread})` : t("nav.messages");
  return (
    <Link
      href="/messages"
      aria-label={label}
      title={label}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative hidden size-11 shrink-0 items-center justify-center rounded-md transition-colors md:inline-flex",
        active ? "text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      <MessageCircle className="size-5" strokeWidth={1.5} aria-hidden />
      {unread > 0 && (
        <Badge variant="destructive" className="absolute -top-1 -end-1" aria-hidden>
          {unread > 99 ? "99+" : unread}
        </Badge>
      )}
      {active && <span aria-hidden className="absolute inset-x-2 bottom-1 h-[3px] rounded-t-sm bg-brand-yellow" />}
    </Link>
  );
}
