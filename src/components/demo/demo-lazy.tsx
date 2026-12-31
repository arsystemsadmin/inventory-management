"use client";

/**
 * Lazy demo pages (BIN-11). Production routes import these tiny wrappers;
 * the demo-pages chunk (every view + demo data) is downloaded only when a
 * wrapper actually renders, which happens only in demo mode. React.lazy
 * in a client component avoids next/dynamic's server preload, which put
 * the whole demo chunk back into every app route's First Load JS.
 */
import { lazy, Suspense, type ComponentType } from "react";

type AnyProps = Record<string, unknown>;

function demoPage(name: string): ComponentType<AnyProps> {
  const Lazy = lazy(async () => {
    const mod = (await import("./demo-pages")) as unknown as Record<string, ComponentType<AnyProps>>;
    return { default: mod[name] };
  });
  return function DemoPage(props: AnyProps) {
    return (
      <Suspense fallback={null}>
        <Lazy {...props} />
      </Suspense>
    );
  };
}

export const DemoHome = demoPage("DemoHome");
export const DemoStoresPage = demoPage("DemoStoresPage");
export const DemoStorePage = demoPage("DemoStorePage");
export const DemoInventoryPage = demoPage("DemoInventoryPage");
export const DemoSellPage = demoPage("DemoSellPage");
export const DemoSalesPage = demoPage("DemoSalesPage");
export const DemoApprovalsPage = demoPage("DemoApprovalsPage");
export const DemoClockPage = demoPage("DemoClockPage");
export const DemoEmployeesPage = demoPage("DemoEmployeesPage");
export const DemoDashboardPage = demoPage("DemoDashboardPage");
export const DemoPayrollPage = demoPage("DemoPayrollPage");
export const DemoSettingsPage = demoPage("DemoSettingsPage");
export const DemoProductPage = demoPage("DemoProductPage");
export const DemoColorPage = demoPage("DemoColorPage");
export const DemoAddPiecesPage = demoPage("DemoAddPiecesPage");
export const DemoQuickSetupPage = demoPage("DemoQuickSetupPage");
export const DemoReportsPage = demoPage("DemoReportsPage");
export const DemoRacksPage = demoPage("DemoRacksPage");
export const DemoNewRackPage = demoPage("DemoNewRackPage");
export const DemoSoldRestockPage = demoPage("DemoSoldRestockPage");

const LazyShell = lazy(async () => {
  const mod = await import("./demo-shell");
  return { default: mod.DemoShell };
});

export function DemoShell({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <LazyShell>{children}</LazyShell>
    </Suspense>
  );
}

const LazyOnboarding = lazy(async () => {
  const mod = await import("@/components/onboarding/demo-onboarding");
  return { default: mod.DemoOnboarding };
});

export function DemoOnboarding() {
  return (
    <Suspense fallback={null}>
      <LazyOnboarding />
    </Suspense>
  );
}
