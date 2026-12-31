"use client";

import { altLangFor, suggestAltName } from "@/lib/alt-name";
import { useLang, useT } from "@/i18n/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Optional name in the other language (REQ-1). Labelled by the other
 * language ("Name in English" for a Hebrew name and vice versa).
 * A dictionary suggestion is offered as a tap, never auto-filled or
 * auto-stored. When migration 39 has not run (enabled=false) the field
 * is disabled with a plain note instead of erroring on save.
 */
export function AltNameField({
  id, name, value, onChange, enabled = true, compact = false,
}: {
  id: string;
  /** The entered name, for labelling and the suggestion. */
  name: string;
  value: string;
  onChange: (value: string) => void;
  enabled?: boolean;
  compact?: boolean;
}) {
  const t = useT();
  const lang = useLang();
  const altLang = altLangFor(name, lang);
  const label = !name.trim()
    ? t("altName.nameOtherLanguage")
    : altLang === "en" ? t("altName.nameInEnglish") : t("altName.nameInHebrew");
  const suggestion = enabled && !value.trim() ? suggestAltName(name) : null;
  if (compact) {
    return (
      <label className="grid gap-1">
        <span className="text-xs font-bold uppercase tracking-wide text-brand-meta">{label}</span>
        <input
          id={id} value={value} disabled={!enabled} dir="auto" maxLength={200}
          onChange={(e) => onChange(e.target.value)}
          placeholder={enabled ? "—" : t("altName.unavailable")}
          className="min-h-11 w-full rounded-xl border border-brand-sand bg-[#f6f5f0] px-2.5 font-semibold outline-none placeholder:font-normal placeholder:text-brand-meta disabled:opacity-60"
        />
        {suggestion && (
          <button
            type="button"
            className="press min-h-11 w-fit text-start text-xs font-bold text-primary underline"
            onClick={() => onChange(suggestion)}
          >
            {t("altName.useSuggestion")}: <bdi>{suggestion}</bdi>
          </button>
        )}
        {!enabled && <span className="text-xs text-brand-meta">{t("altName.unavailable")}</span>}
      </label>
    );
  }
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id} value={value} disabled={!enabled} dir="auto" maxLength={200}
        onChange={(e) => onChange(e.target.value)}
        placeholder={enabled ? undefined : t("altName.unavailable")}
      />
      {suggestion ? (
        <button
          type="button"
          className="press min-h-11 w-fit text-start text-xs font-bold text-primary underline"
          onClick={() => onChange(suggestion)}
        >
          {t("altName.useSuggestion")}: <bdi>{suggestion}</bdi>
        </button>
      ) : (
        <p className="text-xs text-muted-foreground">
          {enabled ? t("altName.note") : t("altName.unavailable")}
        </p>
      )}
    </div>
  );
}
