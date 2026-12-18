"use client";

import { ReceiptHost } from "@/components/sales/receipt-dialog";
import Link from "next/link";
import { Boxes } from "lucide-react";
import { AppNav, MessagesButton } from "@/components/app-nav";
import { LanguageSwitcher } from "@/components/language-switcher";
import { StoreSwitcher } from "@/components/store-switcher";
import { InstallBanner } from "@/components/pwa/install-prompt";
import type { Profile } from "@/lib/types";
import { useT } from "@/i18n/client";

/** Header + navigation shared by the Supabase and browser-demo layouts. */
export function AppShellView({
  businessName, profile, pendingApprovals, unreadMessages = 0, banner, floating, children,
}: {
  businessName: string;
  profile: Pick<Profile, "full_name" | "role">;
  pendingApprovals: number;
  unreadMessages?: number;
  banner?: React.ReactNode;
  /** Floating controls shown on every page (the quick Sell button). */
  floating?: React.ReactNode;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <div className="min-h-dvh flex flex-col">
      <header className="sticky top-0 z-30 border-b border-border bg-card">
        <div className="mx-auto flex h-16 max-w-6xl 2xl:max-w-[96rem] items-center gap-3 px-4">
          <Link href="/app" className="flex min-h-11 min-w-0 items-center gap-2.5 font-semibold md:max-w-56 md:shrink-0">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary text-white"><Boxes className="size-5" strokeWidth={1.5} aria-hidden /></span>
            <bdi className="truncate text-base">{businessName}</bdi>
          </Link>
          <AppNav variant="desktop" role={profile.role} pendingApprovals={pendingApprovals} unreadMessages={unreadMessages} />
          <div className="ms-auto flex shrink-0 items-center gap-2 text-sm">
            <span className="hidden sm:inline md:hidden whitespace-nowrap text-muted-foreground">
              <bdi>{profile.full_name}</bdi> · {profile.role === "owner" ? t("common.owner") : t("common.employee")}
            </span>
            <MessagesButton unread={unreadMessages} />
            <StoreSwitcher isOwner={profile.role === "owner"} />
            <LanguageSwitcher className="hidden sm:inline-flex" />
          </div>
        </div>
      </header>
      {banner}
      <InstallBanner />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-40 md:pb-24">{children}</main>
      {floating}
      <ReceiptHost />
      <AppNav variant="mobile" role={profile.role} pendingApprovals={pendingApprovals} unreadMessages={unreadMessages} />
    </div>
  );
}
