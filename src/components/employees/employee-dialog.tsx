"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useActions } from "@/lib/actions-context";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { centsToInput, parseMoneyToCents } from "@/lib/format";
import { useT } from "@/i18n/client";

export type EmployeeRow = {
  id: string; full_name: string; email: string; active: boolean; rate_cents: number | null; store_ids: string[];
};

/** Email/password fields stay left-to-right inside the RTL layout. */
const LTR_FIELD = "[&_input]:[direction:ltr] [&_input]:text-end";

export function EmployeeDialog({
  open, onClose, employee, stores,
}: {
  open: boolean; onClose: () => void; employee?: EmployeeRow | null; stores: { id: string; name: string }[];
}) {
  const [f, setF] = useState({ full_name: "", email: "", password: "", rate: "" });
  const [storeIds, setStoreIds] = useState<Set<string>>(new Set());
  const [fieldErrors, setFieldErrors] = useState<{ full_name?: string; email?: string; password?: string; rate?: string }>({});
  const t = useT();
  const [pending, startTransition] = useTransition();
  const actions = useActions();

  useEffect(() => {
    if (!open) return;
    setFieldErrors({});
    setF({ full_name: employee?.full_name ?? "", email: employee?.email ?? "", password: "",
      rate: employee?.rate_cents != null ? centsToInput(employee.rate_cents) : "" });
    setStoreIds(new Set(employee?.store_ids ?? []));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, employee?.id]);

  const set = (k: keyof typeof f) => (v: string) => {
    setF((s) => ({ ...s, [k]: k === "full_name" ? v.slice(0, 200) : v }));
    setFieldErrors((s) => ({ ...s, [k]: undefined }));
  };
  const status = (k: keyof typeof fieldErrors) => (fieldErrors[k] ? { type: "error" as const, message: fieldErrors[k] } : undefined);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    // Same rules the native required/minLength attributes used to enforce.
    const errs: { full_name?: string; email?: string; password?: string; rate?: string } = {};
    if (!f.full_name.trim()) errs.full_name = t("form.required");
    if (!employee && !f.email.trim()) errs.email = t("form.required");
    if (!employee && f.password.length < 8) errs.password = t("invites.passwordShort");
    if (!f.rate.trim()) errs.rate = t("form.required");
    setFieldErrors(errs);
    if (Object.keys(errs).length) return;
    const rate = parseMoneyToCents(f.rate || "0");
    if (Number.isNaN(rate)) { toast.error(t("employees.rateFormat")); return; }
    startTransition(async () => {
      const res = employee
        ? await actions.updateEmployee({ profile_id: employee.id, full_name: f.full_name, hourly_rate_cents: rate, store_ids: [...storeIds] })
        : await actions.createEmployee({ full_name: f.full_name, email: f.email, password: f.password, hourly_rate_cents: rate, store_ids: [...storeIds] });
      if (res.ok) { toast.success(res.message); onClose(); } else toast.error(res.error);
    });
  };

  const toggleActive = () => startTransition(async () => {
    if (!employee) return;
    const res = await actions.setEmployeeActive(employee.id, !employee.active);
    if (res.ok) { toast.success(res.message); onClose(); } else toast.error(res.error);
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{employee ? t("form.editTitle", { name: employee.full_name }) : t("employees.add")}</DialogTitle>
          {!employee && <DialogDescription>{t("employees.addNote")}</DialogDescription>}
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <TextInput
            label={t("employees.fullName")}
            value={f.full_name}
            onChange={set("full_name")}
            autoComplete="name"
            enterKeyHint="next"
            size="lg"
            width="100%"
            status={status("full_name")}
          />
          {!employee && (
            <>
              <TextInput
                label={t("auth.email")}
                type="email"
                value={f.email}
                onChange={set("email")}
                enterKeyHint="next"
                autoCapitalize="off"
                hasAutoCorrect={false}
                hasSpellCheck={false}
                size="lg"
                width="100%"
                containerClassName={LTR_FIELD}
                status={status("email")}
              />
              <TextInput
                label={t("employees.tempPassword")}
                value={f.password}
                onChange={set("password")}
                autoComplete="off"
                autoCapitalize="off"
                hasAutoCorrect={false}
                hasSpellCheck={false}
                description={t("invites.passwordShort")}
                enterKeyHint="next"
                size="lg"
                width="100%"
                containerClassName={LTR_FIELD}
                status={status("password")}
              />
            </>
          )}
          <TextInput
            label={t("employees.hourlyRate")}
            value={f.rate}
            onChange={set("rate")}
            inputMode="decimal"
            placeholder="40.00"
            description={employee ? t("employees.rateNote") : undefined}
            enterKeyHint="done"
            size="lg"
            width="100%"
            containerClassName="[&_input]:[direction:ltr] [&_input]:text-start [&_input]:tabular-nums"
            status={status("rate")}
          />
          <div className="grid gap-1">
            <Label>{t("nav.stores")}</Label>
            {stores.map((s) => (
              <label key={s.id} className="flex min-h-11 items-center gap-3 rounded-md px-2 transition-colors hover:bg-muted">
                <Checkbox checked={storeIds.has(s.id)} onCheckedChange={(c) => setStoreIds((prev) => {
                  const n = new Set(prev); if (c) n.add(s.id); else n.delete(s.id); return n;
                })} />
                <bdi>{s.name}</bdi>
              </label>
            ))}
          </div>
          <Button type="submit" size="lg" disabled={pending} className="w-full">{pending ? t("common.saving") : employee ? t("common.save") : t("employees.create")}</Button>
          {employee && (
            <Button type="button" variant={employee.active ? "ghost" : "outline"} className={employee.active ? "w-full text-destructive" : "w-full"}
              disabled={pending} onClick={toggleActive}>
              {employee.active ? t("employees.deactivate") : t("employees.reactivate")}
            </Button>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
