"use client";

import { useState, useTransition } from "react";
import { setBusinessPlan } from "@/app/actions/dev";
import { PLANS } from "@/lib/plans";

export function PlanSelect({ businessId, plan }: { businessId: string; plan: string | null }) {
  const [value, setValue] = useState(plan ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex items-center gap-2">
      <select
        value={value}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.value;
          const prev = value;
          setValue(next);
          start(async () => {
            const res = await setBusinessPlan(businessId, next);
            if (!res.ok) { setValue(prev); setMsg(res.error ?? "Failed"); } else setMsg("Saved");
          });
        }}
        className="h-9 rounded-md border bg-background px-2"
      >
        {!plan && <option value="">—</option>}
        {PLANS.map((p) => <option key={p.id} value={p.id}>{p.id} · ₪{p.priceIls}</option>)}
      </select>
      {msg && <span className={msg === "Saved" ? "text-emerald-700" : "text-red-700"}>{pending ? "…" : msg}</span>}
    </span>
  );
}
