"use client";

import { useState } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { useT } from "@/i18n/client";

/**
 * Interactive landing proof: a sample Denim Jacket sale that moves the
 * owner ledger. Local state only — no account, no network, no writes.
 */

const PRICE = 180;
type Size = "M" | "L";
type Wash = "dark" | "light";
type StockKey = `${Size}-${Wash}`;

const INITIAL_STOCK: Record<StockKey, number> = {
  "M-dark": 2,
  "M-light": 4,
  "L-dark": 3,
  "L-light": 5,
};
const INITIAL_TODAY = 4670;
const INITIAL_WEEK = 13650;
const INITIAL_RIVERSIDE = 3610;
const MAIN_STREET = 1060;
const INITIAL_ALERTS = 11;

const RESTOCK_BASE = [
  { name: "Leather Belt · M · Brown", qty: 0, s: "OUT" },
  { name: "Vintage Band Tee · L · Black", qty: 0, s: "OUT" },
  { name: "Selvedge Jeans · 32 · Indigo", qty: 1, s: "CRITICAL" },
  { name: "Bucket Hat · Black", qty: 2, s: "CRITICAL" },
] as const;

const fmt = (n: number) => `₪${n.toLocaleString("en-US")}`;

export function HeroProof() {
  const t = useT();
  const [stock, setStock] = useState<Record<StockKey, number>>(INITIAL_STOCK);
  const [size, setSize] = useState<Size>("M");
  const [wash, setWash] = useState<Wash>("dark");
  const [qty, setQty] = useState(2);
  const [today, setToday] = useState(INITIAL_TODAY);
  const [week, setWeek] = useState(INITIAL_WEEK);
  const [riverside, setRiverside] = useState(INITIAL_RIVERSIDE);
  const [alerts, setAlerts] = useState(INITIAL_ALERTS);
  const [jacketOut, setJacketOut] = useState<StockKey | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [feed, setFeed] = useState<{ label: string; amount: number }[]>([
    { label: t("landing.ledger.feedTee"), amount: 80 },
    { label: t("landing.ledger.feedBelt"), amount: 120 },
  ]);

  const key: StockKey = `${size}-${wash}`;
  const left = stock[key];
  const washName = wash === "dark" ? t("landing.sample.dark") : t("landing.sample.light");
  const label = `${size} · ${washName}`;
  const total = left === 0 ? 0 : qty * PRICE;
  const capped = left > 0 && qty >= left;

  function pick(nextSize: Size, nextWash: Wash) {
    setSize(nextSize);
    setWash(nextWash);
    const n = stock[`${nextSize}-${nextWash}`];
    setQty(n >= 2 ? 2 : Math.max(n, 1));
    setMessage(null);
  }

  function confirm() {
    if (left === 0) return;
    const amount = qty * PRICE;
    const next = left - qty;
    const newToday = today + amount;
    setStock((s) => ({ ...s, [key]: next }));
    setToday(newToday);
    setWeek((w) => w + amount);
    setRiverside((r) => r + amount);
    setFeed((f) => [{ label: t("landing.ledger.feedJacket", { label: `${qty} × ${label}` }), amount }, ...f].slice(0, 3));
    if (next === 0) {
      setJacketOut(key);
      setAlerts((a) => a + 1);
      setMessage(t("landing.sample.soldOut", { label, total: fmt(newToday) }));
    } else {
      setMessage(t("landing.sample.sold", { label: `${qty} × ${label}`, total: fmt(amount), today: fmt(newToday) }));
    }
    setQty(next === 0 ? 1 : Math.min(qty, next));
  }

  function reset() {
    setStock(INITIAL_STOCK);
    setSize("M");
    setWash("dark");
    setQty(2);
    setToday(INITIAL_TODAY);
    setWeek(INITIAL_WEEK);
    setRiverside(INITIAL_RIVERSIDE);
    setAlerts(INITIAL_ALERTS);
    setJacketOut(null);
    setMessage(null);
    setFeed([
      { label: t("landing.ledger.feedTee"), amount: 80 },
      { label: t("landing.ledger.feedBelt"), amount: 120 },
    ]);
  }

  const restock = [
    ...(jacketOut
      ? [{ name: `Denim Jacket · ${jacketOut.split("-")[0]} · ${jacketOut.endsWith("dark") ? t("landing.sample.dark") : t("landing.sample.light")}`, qty: 0, s: "OUT" as const }]
      : []),
    ...RESTOCK_BASE,
  ];

  const stores = [
    { name: "Riverside Flea Market", amount: riverside, tag: t("landing.ledger.active") },
    { name: "Main Street Shop", amount: MAIN_STREET, tag: t("landing.ledger.active") },
    { name: "Winter Night Market", amount: 0, tag: t("landing.ledger.upcoming") },
  ];

  const segBtn = (active: boolean) =>
    `min-h-12 rounded-lg border px-5 text-base font-semibold transition-colors ${
      active
        ? "border-[var(--ink)] bg-[var(--ink)] text-white"
        : "border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--pale)]"
    }`;

  return (
    <div>
      <p className="mono mb-2 text-sm font-medium text-[var(--green)]">{t("landing.sample.tryIt")}</p>
    <div className="grid gap-4 lg:grid-cols-2">
      {/* Sell card */}
      <div className="overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--surface)]">
        <div className="border-b border-[var(--line)] bg-[var(--pale)] px-5 py-4 sm:px-8">
          <p className="mono text-sm text-[var(--olive)]">{t("landing.sample.store")}</p>
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-2xl font-semibold sm:text-3xl">{t("landing.sample.title")}</h3>
            <span className="tnum rounded-md bg-[var(--yellow)] px-3 py-1.5 text-xl font-semibold text-[var(--deep)] border border-[var(--olive)]/30">{t("landing.sample.each")}</span>
          </div>
        </div>
        <div className="p-5 sm:p-8">
        <p className="text-base font-semibold">{t("fields.size")}</p>
        <div className="mt-2 flex gap-2" role="group" aria-label={t("fields.size")}>
          {(["M", "L"] as Size[]).map((s) => (
            <button key={s} type="button" aria-pressed={size === s} onClick={() => pick(s, wash)} className={segBtn(size === s)}>
              {s}
            </button>
          ))}
        </div>

        <p className="mt-5 text-base font-semibold">{t("fields.color")}</p>
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={t("fields.color")}>
          {(["dark", "light"] as Wash[]).map((w) => {
            const n = stock[`${size}-${w}`];
            const name = w === "dark" ? t("landing.sample.dark") : t("landing.sample.light");
            return (
              <button key={w} type="button" aria-pressed={wash === w} onClick={() => pick(size, w)} className={segBtn(wash === w)}>
                {name} · <span className="tnum">{n === 0 ? t("landing.sample.out") : t("landing.sample.left", { count: n })}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-2 border-y border-[var(--line-soft)] py-4 text-sm text-[var(--muted)]">
          {(Object.entries(stock) as [StockKey, number][]).map(([k, n]) => {
            const [s, w] = k.split("-") as [Size, Wash];
            const name = w === "dark" ? t("landing.sample.dark") : t("landing.sample.light");
            return (
              <span key={k} className={`flex justify-between gap-2 ${k === key ? "font-semibold text-[var(--ink)]" : ""}`}>
                <span>{s} · {name}</span>
                <span className="tnum">{n === 0 ? t("landing.sample.out") : t("landing.sample.left", { count: n })}</span>
              </span>
            );
          })}
        </div>

        <div className="mt-4 flex items-center gap-3">
          <span className="text-base font-semibold">{t("landing.sample.quantity")}</span>
          <div className="ms-auto flex items-center gap-2">
            <button type="button" aria-label={t("landing.sample.decrease")} disabled={qty <= 1 || left === 0}
              onClick={() => setQty((q) => Math.max(1, q - 1))}
              className="grid size-12 place-items-center rounded-lg border border-[var(--line)] bg-[var(--surface)] disabled:opacity-40">
              <Minus className="size-5" />
            </button>
            <span className="tnum grid h-12 w-14 place-items-center rounded-lg border border-[var(--line)] text-xl font-semibold">{qty}</span>
            <button type="button" aria-label={t("landing.sample.increase")} disabled={left === 0 || qty >= left}
              onClick={() => setQty((q) => Math.min(left, q + 1))}
              className="grid size-12 place-items-center rounded-lg border border-[var(--line)] bg-[var(--surface)] disabled:opacity-40">
              <Plus className="size-5" />
            </button>
          </div>
          <span className="tnum text-3xl font-semibold">{fmt(total)}</span>
        </div>
        {capped && <p className="mt-2 text-sm font-medium text-[var(--olive)]">{t("landing.sample.onlyLeft", { count: left })}</p>}

        <button type="button" onClick={confirm} disabled={left === 0}
          className="mt-5 min-h-12 w-full rounded-lg bg-[var(--ink)] px-4 text-base font-semibold text-white transition-colors hover:bg-[var(--deep)] disabled:cursor-not-allowed disabled:bg-[var(--line)] disabled:text-[var(--muted)]">
          {left === 0 ? t("landing.sample.out") : t("landing.sample.confirm", { label: `${qty} × ${label}` })}
        </button>

        <div aria-live="polite">
          {message && <p className="mt-3 rounded-lg bg-[var(--green-soft)] px-4 py-3 text-base font-medium text-[var(--deep)]">{message}</p>}
        </div>

        {/* Mobile payoff strip: the ledger sits below the fold on phones, so
            mirror Today + last sale inside the sell card below lg. */}
        <div aria-live="polite" className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg bg-[var(--deep)] px-4 py-3 text-white lg:hidden">
          <span className="text-sm text-white/70">{t("landing.ledger.today")}</span>
          <span className="tnum text-xl font-semibold">{fmt(today)}</span>
          <span className="text-sm text-white/70">{t("landing.sample.lastSale")}: {feed[0].label} · <span className="tnum">{fmt(feed[0].amount)}</span></span>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" onClick={reset} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-[var(--green)] hover:bg-[var(--green-soft)]">
            <RotateCcw className="size-4" /> {t("landing.sample.reset")}
          </button>
          <p className="text-sm text-[var(--muted)]">{t("landing.sample.note")}</p>
        </div>
        </div>
      </div>

      {/* Owner ledger */}
      <div className="rounded-lg bg-[var(--deep)] p-6 text-white sm:p-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-3xl font-semibold text-white">{t("landing.ledger.title")}</h3>
          <span className="mono inline-flex items-center gap-1.5 text-sm text-white/70">
            <span className="size-2.5 rounded-full bg-[var(--yellow)]" /> {t("landing.ledger.live")}
          </span>
        </div>

        <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-white/15 bg-white/15">
          {[
            [t("landing.ledger.today"), fmt(today)],
            [t("landing.ledger.week"), fmt(week)],
            [t("landing.ledger.onShift"), `2 · ${fmt(1240)}`],
            [t("landing.ledger.alerts"), String(alerts)],
          ].map(([k, v]) => (
            <div key={k} className="bg-[var(--deep)] p-4">
              <dt className="text-sm text-white/60">{k}</dt>
              <dd className="tnum mt-1 text-3xl font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-sm text-white/70">{t("landing.ledger.wages")}: <span className="tnum text-lg font-semibold text-white">{fmt(1240)}</span></p>

        <h4 className="mt-6 text-base font-semibold text-white">{t("dashboard.salesByStore")}</h4>
        <ul className="mt-2 grid gap-2">
          {stores.map((s) => (
            <li key={s.name}>
              <div className="flex items-baseline justify-between gap-3 text-base">
                <span className="min-w-0 truncate">{s.name} <span className="mono text-xs text-white/60">· {s.tag}</span></span>
                <span className="tnum shrink-0 font-semibold">{fmt(s.amount)}</span>
              </div>
              <div className="mt-1.5 h-2.5 rounded-full bg-white/15" aria-hidden="true">
                <div className="h-full rounded-full bg-[var(--yellow)] transition-[width] duration-300" style={{ width: `${today ? Math.round((s.amount / today) * 100) : 0}%` }} />
              </div>
            </li>
          ))}
        </ul>

        <div className="mt-6 grid gap-6 sm:grid-cols-2">
          <div>
            <h4 className="text-base font-semibold text-white">{t("landing.ledger.feed")}</h4>
            <ul className="mt-2 divide-y divide-white/15 border-y border-white/15">
              {feed.map((f, i) => (
                <li key={`${f.label}-${i}`} className="flex items-baseline justify-between gap-3 py-2.5 text-sm">
                  <span className="min-w-0 truncate">{f.label}</span>
                  <span className="tnum shrink-0 font-semibold">{fmt(f.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h4 className="text-base font-semibold text-white">{t("landing.ledger.restock")}</h4>
            <ul className="mt-2 divide-y divide-white/15 border-y border-white/15">
              {restock.slice(0, 5).map((r) => (
                <li key={r.name} className="flex items-baseline justify-between gap-3 py-2.5 text-sm">
                  <span className="min-w-0 truncate">{r.name}</span>
                  <span className={`tnum shrink-0 font-semibold ${r.s === "OUT" ? "text-red-300" : "text-[var(--yellow)]"}`}>
                    {r.qty} · {t(`stock.${r.s}`)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
    </div>
  );
}
