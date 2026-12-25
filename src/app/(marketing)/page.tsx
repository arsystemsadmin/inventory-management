import Link from "next/link";
import { redirect } from "next/navigation";
import { isPitchDemo } from "@/lib/demo/pitch-flag";
import {
  ArrowRight, Bell, Boxes, Clock, Coffee, CreditCard, Eye, FileDown, Layers, Lock, Plus, ScanBarcode, ShieldCheck, Shirt,
  Smartphone, Store, Truck, UserCog, Users, WifiOff,
} from "lucide-react";
import { HeroProof } from "@/components/landing/hero-proof";
import { PLANS } from "@/lib/plans";
import { LanguageSwitcher } from "@/components/language-switcher";
import { DemoLandingRedirect } from "@/components/demo/demo-landing-redirect";
import { getT } from "@/i18n/server";
import type { TFunction } from "i18next";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("landing.metaTitle"), description: t("landing.metaDescription") };
}

const NAV = [["why", "#why"], ["how", "#how"], ["features", "#features"], ["pricing", "#pricing"], ["next", "#next"], ["faq", "#faq"]] as const;

function Logo({ t, night = false }: { t: TFunction; night?: boolean }) {
  return (
    <Link href="/" aria-label="Binventory" className="flex min-h-11 shrink-0 items-center gap-2.5">
      <span className={`grid size-8 shrink-0 place-items-center rounded-lg sm:size-9 ${night ? "bg-[var(--yellow)] text-[var(--deep)]" : "bg-[var(--green)] text-white"}`}><Boxes className="size-5" /></span>
      <span className="leading-tight">
        <span className={`hidden text-[17px] font-semibold min-[420px]:block ${night ? "text-white" : ""}`}>Binventory</span>
        <span className={`hidden text-[11px] sm:block ${night ? "text-white/60" : "text-[var(--muted)]"}`}>{t("landing.tagline1")} {t("landing.tagline2")}</span>
      </span>
    </Link>
  );
}

function Heading({ eyebrow, title, night = false }: { eyebrow?: React.ReactNode; title: string; night?: boolean }) {
  return (
    <div className="max-w-3xl">
      {eyebrow && <div className={`eyebrow mb-3 ${night ? "text-[var(--yellow)]" : "text-[var(--green)]"}`}>{eyebrow}</div>}
      <h2 className={`text-3xl font-semibold tracking-tight sm:text-5xl ${night ? "text-white" : ""}`}>{title}</h2>
    </div>
  );
}

function IconTile({ icon: Icon, muted = false, big = false }: { icon: typeof Store; muted?: boolean; big?: boolean }) {
  return (
    <span className={`grid shrink-0 place-items-center rounded-xl ${big ? "size-12" : "size-10"} ${muted ? "bg-[var(--line-soft)] text-[var(--muted)]" : "bg-[var(--green-soft)] text-[var(--green)]"}`}>
      <Icon className={big ? "size-6" : "size-5"} />
    </span>
  );
}

const STEPS = ["setup", "sell", "low", "live"] as const;
const WHY = [[Users, "serve"], [Eye, "twoMarkets"], [Truck, "rightStock"], [Coffee, "closeDay"]] as const;
const HOW = [
  { n: 1, k: "create", ui: () => <span className="rounded-md bg-white/10 px-4 py-2.5 text-sm text-white">Riverside Flea Market · Nov 17–22</span> },
  { n: 2, k: "addStock", ui: (t: TFunction) => <span className="rounded-md bg-white px-4 py-2.5 text-sm text-[var(--ink)]">Linen Shirt · M · Navy · {t("sell.inStock", { count: 4 })}</span> },
  { n: 3, k: "lock", ui: (t: TFunction) => <span className="flex items-center gap-1.5 rounded-md bg-[var(--yellow)] px-4 py-2.5 text-sm font-semibold text-[var(--deep)]"><Lock className="size-4" /> {t("landing.how.lockedBadge")}</span> },
  { n: 4, k: "sell", ui: (t: TFunction) => <span className="rounded-md bg-[var(--green)] px-4 py-2.5 text-sm font-semibold text-white">{t("sell.confirm", { label: "2 × M · Dark wash" })}</span> },
  { n: 5, k: "warn", ui: (t: TFunction) => <span className="rounded-md bg-[var(--pale)] px-4 py-2.5 text-sm font-semibold text-[var(--olive)]">{t("sell.nowCritical", { name: "Bucket Hat (Black)" })}</span> },
  { n: 6, k: "charge", ui: (t: TFunction) => <span className="flex items-center gap-2 rounded-md bg-white px-4 py-2.5 text-sm text-[var(--ink)]"><Bell className="size-4 text-[var(--green)]" /> {t("toasts.newSale", { label: "2 × Denim Jacket" })} · ₪360</span> },
] as const;
const FEATURES = [[Smartphone, "twoTap"], [Shirt, "variants"], [Bell, "alerts"], [ShieldCheck, "approvals"], [Clock, "payroll"], [Store, "stores"]] as const;
const NEXT = [[ScanBarcode, "barcode"], [WifiOff, "offline"], [CreditCard, "cards"], [Layers, "transfers"], [FileDown, "reports"], [UserCog, "managers"]] as const;
const FAQ = ["training", "phones", "payment", "founding", "lastOne", "prices", "pay", "separate", "internet", "export", "hebrew", "start"] as const;
const MOBILE_NAV = [["how", "#how"], ["pricing", "#pricing"], ["faq", "#faq"]] as const;

export default async function LandingPage() {
  if (isPitchDemo) redirect("/try");
  const t = await getT();
  return (
    <div className="landing min-h-dvh">
      <DemoLandingRedirect />
      {/* Fonts for the landing page only */}
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
      {/* eslint-disable-next-line @next/next/no-page-custom-font -- fonts are only for this page */}
      <link rel="stylesheet" precedence="default"
        href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap" />

      <header className="sticky top-0 z-40 border-b border-[var(--line)] bg-[var(--page)]/95 backdrop-blur">
        <div className="mx-auto flex min-h-14 max-w-6xl flex-nowrap items-center gap-2 px-3 py-1 sm:min-h-16 sm:gap-x-4 sm:px-4">
          <Logo t={t} />
          <nav className="ms-4 hidden items-center gap-5 text-sm text-[var(--muted)] lg:flex">
            {NAV.map(([k, h]) => <a key={h} href={h} className="inline-flex min-h-11 items-center hover:text-[var(--ink)]">{t(`landing.nav.${k}`)}</a>)}
          </nav>
          <div className="ms-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
            <LanguageSwitcher className="bg-white [&_button]:min-h-11 [&_button]:min-w-9 [&_button]:px-2" />
            <Link href="/login" className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg px-2 text-sm font-semibold text-[var(--green)] hover:bg-[var(--green-soft)] sm:px-3">{t("landing.logIn")}</Link>
            <Link href="/signup" className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg bg-[var(--green)] px-3 text-sm font-semibold text-white hover:bg-[var(--green-deep)] sm:px-4">{t("landing.getStarted")}</Link>
          </div>
        </div>
        <nav className="border-t border-[var(--line-soft)] lg:hidden" aria-label={t("landing.nav.how")}>
          <div className="mx-auto flex max-w-6xl items-center justify-center gap-1 px-3">
            {MOBILE_NAV.map(([k, h]) => (
              <a key={h} href={h} className="inline-flex min-h-11 flex-1 items-center justify-center px-2 text-sm font-semibold text-[var(--muted)] hover:text-[var(--ink)]">{t(`landing.nav.${k}`)}</a>
            ))}
          </div>
        </nav>
      </header>

      {/* Hero: headline, one line, CTAs — then the proof, big */}
      <section className="mx-auto max-w-6xl px-4 pt-6 sm:pt-12">
        <div className="max-w-4xl">
          <p className="eyebrow inline-flex items-center gap-2 text-[var(--green)]">
            <span className="rounded bg-[var(--green)] px-1.5 py-0.5 text-[11px] font-semibold text-white">V1</span>
            {t("landing.pill")}
          </p>
          <h1 className="mt-3 text-[40px] font-semibold leading-[1.08] tracking-tight sm:mt-4 sm:text-7xl sm:leading-[1.04]">{t("landing.heroTitle")}</h1>
          <p className="mt-3 text-base leading-relaxed text-[var(--muted)] sm:mt-4 sm:text-2xl">{t("landing.heroBody")}</p>
          <p className="mt-2 text-sm leading-relaxed text-[var(--muted)] sm:text-base">{t("landing.paymentNote")}</p>
          <div className="mt-5 flex flex-col gap-2 sm:mt-6 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
            <Link href="/signup" className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-[var(--green)] px-7 text-base font-semibold text-white hover:bg-[var(--green-deep)] sm:w-auto">
              {t("landing.getStarted")} <ArrowRight className="size-5 rtl:rotate-180" />
            </Link>
            <a href="#how" className="inline-flex min-h-12 w-full items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--surface)] px-7 text-base font-semibold hover:bg-[var(--pale)] sm:w-auto">{t("landing.seeHow")}</a>
          </div>
        </div>

        <div className="mt-6 sm:mt-8">
          <HeroProof />
        </div>

        <ol className="mt-8 grid gap-0 border-y border-[var(--line)] sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((k, i) => (
            <li key={k} className="flex items-center gap-4 border-[var(--line-soft)] py-5 pe-4 max-lg:border-b sm:odd:border-e lg:border-e lg:last:border-e-0">
              <span className="mono text-4xl font-medium sm:text-5xl leading-none text-[var(--green)]">{i + 1}</span>
              <span className="text-base font-semibold leading-snug">{t(`landing.steps.${k}`)}</span>
            </li>
          ))}
        </ol>
      </section>

      {/* Why */}
      <section id="why" className="mx-auto max-w-6xl scroll-mt-28 lg:scroll-mt-20 px-4 pt-12 sm:pt-16">
        <Heading eyebrow={t("landing.nav.why")} title={t("landing.why.title")} />
        <div className="mt-8 grid gap-x-10 sm:grid-cols-2">
          {WHY.map(([I, k]) => (
            <div key={k} className="flex items-start gap-4 border-t border-[var(--line)] py-5">
              <IconTile icon={I} big />
              <div className="min-w-0">
                <h3 className="text-lg font-semibold leading-snug sm:text-xl">{t(`landing.why.cards.${k}`)}</h3>
                <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">{t(`landing.why.body.${k}`)}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section id="how" className="mx-auto max-w-6xl scroll-mt-28 lg:scroll-mt-20 px-4 pt-12 sm:pt-16">
        <div className="rounded-2xl bg-[var(--deep)] px-5 py-10 sm:px-10">
          <Heading night eyebrow={t("landing.nav.how")} title={t("landing.how.title")} />
          <ol className="mt-10 grid gap-x-10 gap-y-8 lg:grid-cols-2">
            {HOW.map((s) => (
              <li key={s.n} className="flex gap-4">
                <span className="mono grid size-12 shrink-0 place-items-center rounded-full bg-[var(--yellow)] text-xl font-medium text-[var(--deep)]">{s.n}</span>
                <div>
                  <h3 className="text-lg font-semibold text-white">{t(`landing.how.steps.${s.k}`)}</h3>
                  <div className="mt-3">{s.ui(t)}</div>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="mx-auto max-w-6xl scroll-mt-28 lg:scroll-mt-20 px-4 pt-12 sm:pt-16">
        <Heading
          eyebrow={<span className="inline-flex items-center gap-2"><span className="rounded bg-[var(--green)] px-1.5 py-0.5 text-[11px] font-semibold text-white">V1</span>{t("landing.features.eyebrow")}</span>}
          title={t("landing.features.title")} />
        <div className="mt-8 grid gap-x-10 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(([I, k]) => (
            <div key={k} className="flex items-start gap-4 border-t border-[var(--line)] py-5">
              <IconTile icon={I} big />
              <div className="min-w-0">
                <h3 className="text-base font-semibold leading-snug sm:text-lg">{t(`landing.features.cards.${k}`)}</h3>
                <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">{t(`landing.features.body.${k}`)}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="mx-auto max-w-6xl scroll-mt-28 lg:scroll-mt-20 px-4 pt-12 sm:pt-16">
        <Heading eyebrow={t("landing.nav.pricing")} title={t("landing.pricing.title")} />

        <div className="mt-8 flex flex-wrap items-center gap-4 rounded-xl border border-[var(--olive)]/40 bg-[var(--pale)] p-5">
          <span className="mono rounded bg-[var(--yellow)] px-2 py-1 text-xs font-medium text-[var(--deep)]">{t("landing.pricing.foundingPlaces")}</span>
          <p className="min-w-56 flex-1 text-base font-semibold">{t("landing.pricing.founding")}</p>
          <Link href="/signup" className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[var(--green)] px-5 text-sm font-semibold text-white hover:bg-[var(--green-deep)]">
            {t("landing.getStarted")} <ArrowRight className="size-4 rtl:rotate-180" />
          </Link>
        </div>
        <p className="mt-3 text-sm text-[var(--muted)]">{t("landing.pricing.foundingFirst")}</p>

        <div className="mt-4 divide-y divide-[var(--line)] rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
          {PLANS.map((p) => (
            <div key={p.id} className={`grid gap-3 p-5 sm:grid-cols-[1fr_auto] sm:items-center ${p.id === "solo" ? "bg-[var(--pale)]/60" : ""}`}>
              <div>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <h3 className="flex w-28 flex-wrap items-center gap-2 text-lg font-semibold">
                  {t(`plans.name_${p.id}`)}
                  {p.id === "solo" && <span className="mono rounded bg-[var(--yellow)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--deep)]">{t("landing.pricing.startHere")}</span>}
                </h3>
                <span className="tnum text-3xl font-semibold sm:text-4xl">₪{p.priceIls}<span className="text-sm font-normal text-[var(--muted)]"> / {t("plans.month")}</span></span>
                <span className="flex flex-wrap items-center gap-x-5 gap-y-1 text-base text-[var(--muted)]">
                  <span className="flex items-center gap-1.5"><Store className="size-5 shrink-0 text-[var(--green)]" aria-hidden="true" />{p.stores === null ? t("plans.unlimitedStalls") : t("plans.stalls", { count: p.stores })}</span>
                  <span className="flex items-center gap-1.5"><Users className="size-5 shrink-0 text-[var(--green)]" aria-hidden="true" />{p.employees === null ? t("plans.unlimitedStaff") : t("plans.staff", { count: p.employees })}</span>
                </span>
              </div>
              <p className="mt-1 text-sm text-[var(--muted)]">{t(`plans.who_${p.id}`)}</p>
              </div>
              <Link href={`/signup?plan=${p.id}`} aria-label={`${t("landing.pricing.startWith")} ${t(`plans.name_${p.id}`)}`} className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--green)] px-5 text-sm font-semibold text-[var(--green)] hover:bg-[var(--green)] hover:text-white">
                {t("landing.pricing.startWith")}
              </Link>
            </div>
          ))}
        </div>
        <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-[var(--muted)]">
          <span className="font-medium text-[var(--green)]">{t("landing.pricing.everything")}</span>
          <span>{t("landing.pricing.note")}</span>
        </p>
      </section>

      {/* Coming next */}
      <section id="next" className="mt-16 scroll-mt-28 lg:scroll-mt-20 bg-[var(--green-soft)]/60 px-4 py-14">
        <div className="mx-auto max-w-6xl">
          <Heading
            eyebrow={<span className="inline-flex items-center gap-2"><span className="rounded bg-[var(--ink)] px-1.5 py-0.5 text-[11px] font-semibold text-white">V2</span>{t("landing.next.eyebrow")}</span>}
            title={t("landing.next.title")} />
          <p className="mt-3 text-base font-medium text-[var(--muted)]">{t("landing.next.sub")}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            {NEXT.map(([I, k]) => (
              <span key={k} className="inline-flex min-h-11 items-center gap-2.5 rounded-full border border-[var(--line)] bg-[var(--surface)] py-2 pe-3 ps-2 text-sm font-medium text-[var(--muted)]">
                <IconTile icon={I} muted />
                {t(`landing.next.cards.${k}`)}
                <span className="mono rounded border border-[var(--line)] px-1.5 py-0.5 text-[11px]">{t("landing.next.badge")}</span>
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="mx-auto max-w-3xl scroll-mt-28 lg:scroll-mt-20 px-4 pt-12 sm:pt-16">
        <Heading eyebrow={t("landing.nav.faq")} title={t("landing.faq.title")} />
        <div className="mt-8 divide-y divide-[var(--line)] border-y border-[var(--line)]">
          {FAQ.map((k) => (
            <details key={k} className="group">
              <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-4 py-3 text-base font-semibold">
                {t(`landing.faq.items.${k}.q`)}
                <Plus className="faq-plus size-4 shrink-0 text-[var(--green)] transition-transform" />
              </summary>
              <p className="pb-4 text-sm text-[var(--muted)]">{t(`landing.faq.items.${k}.a`)}</p>
            </details>
          ))}
        </div>
      </section>

      {/* CTA */}
      <section className="mx-auto max-w-6xl px-4 pt-12 sm:pt-16">
        <div className="rounded-2xl bg-[var(--deep)] px-5 py-12 sm:px-10">
          <h2 className="max-w-2xl text-3xl font-semibold tracking-tight text-white sm:text-5xl">{t("landing.cta.title")}</h2>
          <p className="mt-3 text-lg text-white/70">{t("landing.cta.body")}</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link href="/signup" className="inline-flex min-h-12 items-center gap-2 rounded-lg bg-[var(--yellow)] px-7 text-base font-semibold text-[var(--deep)] hover:bg-[var(--pale)]">
              {t("landing.getStarted")} <ArrowRight className="size-5 rtl:rotate-180" />
            </Link>
            <Link href="/login" className="inline-flex min-h-12 items-center rounded-lg border border-white/40 px-7 text-base font-semibold text-white hover:bg-white/10">{t("landing.logIn")}</Link>
          </div>
        </div>
      </section>

      <footer className="mt-16 bg-[var(--deep)] px-4 py-12 text-sm text-white/70">
        <div className="mx-auto max-w-6xl">
          <div className="flex flex-col gap-8 sm:flex-row sm:items-start sm:justify-between">
            <div className="grid max-w-sm gap-3">
              <Logo t={t} night />
              {/* Parent-brand endorsement: who builds, hosts and supports Binventory. */}
              <p className="text-white/80">{t("landing.brand.about")}</p>
            </div>
            <div className="grid grid-cols-2 gap-x-10 gap-y-1">
              <span className="py-1 text-xs font-semibold text-white">Binventory</span>
              <span className="py-1 text-xs font-semibold text-white">AR Systems</span>
              <a href="#features" className="inline-flex min-h-11 items-center hover:text-[var(--yellow)]">{t("landing.nav.features")}</a>
              <a href="https://arsystems.dev" className="inline-flex min-h-11 items-center hover:text-[var(--yellow)]">arsystems.dev</a>
              <a href="#pricing" className="inline-flex min-h-11 items-center hover:text-[var(--yellow)]">{t("landing.nav.pricing")}</a>
              <a href="mailto:info@arsystems.dev" className="inline-flex min-h-11 items-center hover:text-[var(--yellow)]">info@arsystems.dev</a>
              <Link href="/login" className="inline-flex min-h-11 items-center hover:text-[var(--yellow)]">{t("landing.logIn")}</Link>
              <span className="inline-flex min-h-11 items-center">{t("landing.brand.support")}</span>
              <Link href="/privacy" className="inline-flex min-h-11 items-center hover:text-[var(--yellow)]">{t("legal.privacy.title")}</Link>
              <Link href="/terms" className="inline-flex min-h-11 items-center hover:text-[var(--yellow)]">{t("legal.terms.title")}</Link>
            </div>
          </div>
          <p className="mt-8 text-xs text-white/50">{t("landing.brand.copyright", { year: new Date().getFullYear() })}</p>
        </div>
      </footer>
    </div>
  );
}
