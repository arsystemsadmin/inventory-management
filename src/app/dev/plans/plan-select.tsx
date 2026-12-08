"use client";

import { useState, useTransition } from "react";
import { setBusinessPlan } from "@/app/actions/dev";
import { PLANS } from "@/lib/plans";

const in30Days = () => new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

export function PlanSelect({ businessId, plan, endsAt }: { businessId: string; plan: string | null; endsAt?: string | null }) {
  const [value, setValue] = useState(plan ?? "");
  const [ends, setEnds] = useState(endsAt ? endsAt.slice(0, 10) : in30Days());
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = (p: string, e: string | null) => start(async () => {
    const res = await setBusinessPlan(businessId, p, e);
    setMsg(res.ok ? "Saved" : res.error ?? "Failed");
  });
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <select value={value} disabled={pending} className="h-9 rounded-md border bg-background px-2"
        onChange={(e) => {
          const next = e.target.value;
          setValue(next);
          setMsg(null);
          if (next !== "test") save(next, null); // test waits for its end date
        }}>
        {!plan && <option value="">—</option>}
        {PLANS.map((p) => <option key={p.id} value={p.id}>{p.id} · ₪{p.priceIls}</option>)}
        <option value="test">test · setup (free, unlimited)</option>
      </select>
      {value === "test" && (
        <>
          <input type="date" value={ends} onChange={(e) => setEnds(e.target.value)} className="h-9 rounded-md border px-2" aria-label="Test ends on" />
          <button type="button" disabled={pending || !ends} onClick={() => save("test", ends)} className="h-9 rounded-md border px-3">Save</button>
        </>
      )}
      {msg && <span className={msg === "Saved" ? "text-emerald-700" : "text-red-700"}>{pending ? "…" : msg}</span>}
    </span>
  );
}
