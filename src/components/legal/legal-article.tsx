"use client";

import Link from "next/link";
import { useT } from "@/i18n/client";

export type LegalSection = { title: string; body: string };

/** Turn the contact email and parent-brand site into links inside body text. */
function linkify(text: string): React.ReactNode[] {
  const parts = text.split(/(info@arsystems\.dev|arsystems\.dev)/g);
  return parts.map((part, i) => {
    if (part === "info@arsystems.dev") {
      return (
        <a key={i} href="mailto:info@arsystems.dev" dir="ltr" className="font-medium text-[var(--green)] underline-offset-4 hover:underline">
          {part}
        </a>
      );
    }
    if (part === "arsystems.dev") {
      return (
        <a key={i} href="https://arsystems.dev" dir="ltr" className="font-medium text-[var(--green)] underline-offset-4 hover:underline">
          {part}
        </a>
      );
    }
    return part;
  });
}

/**
 * One legal document: title, date, intro, then ruled sections.
 * Body text uses blank lines for paragraphs and "- " lines for bullets,
 * so the copy can live as plain strings in the locale files.
 */
export function LegalArticle({
  title,
  updated,
  intro,
  sections,
  seeAlsoLabel,
  seeAlsoHref,
  seeAlsoText,
}: {
  title: string;
  updated: string;
  intro: string;
  sections: LegalSection[];
  seeAlsoLabel: string;
  seeAlsoHref: string;
  seeAlsoText: string;
}) {
  return (
    <article className="mx-auto w-full max-w-[65ch] px-4 pt-10 pb-4 sm:pt-14">
      <h1 className="text-3xl font-semibold tracking-tight text-[var(--ink)] sm:text-4xl">{title}</h1>
      <p className="mono mt-3 text-sm text-[var(--faint)]">{updated}</p>
      <p className="mt-5 text-base leading-relaxed text-[var(--ink)]">{linkify(intro)}</p>

      {sections.map((s) => (
        <section key={s.title} className="mt-9 border-t border-[var(--line)] pt-6">
          <h2 className="text-xl font-semibold tracking-tight text-[var(--ink)]">{s.title}</h2>
          <div className="mt-3 grid gap-3 text-base leading-relaxed text-[var(--ink)]">
            {s.body.split("\n\n").map((block, bi) => {
              const lines = block.split("\n");
              const bullets = lines.filter((l) => l.startsWith("- "));
              const lead = lines.filter((l) => !l.startsWith("- "));
              return (
                <div key={bi} className="grid gap-3">
                  {lead.map((l, li) => (
                    <p key={li}>{linkify(l)}</p>
                  ))}
                  {bullets.length > 0 && (
                    <ul className="grid list-disc gap-1.5 ps-5 marker:text-[var(--green)]">
                      {bullets.map((l, li) => (
                        <li key={li}>{linkify(l.slice(2))}</li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}

      <p className="mt-10 border-t border-[var(--line)] pt-6 text-base text-[var(--muted)]">
        {seeAlsoLabel}{" "}
        <Link href={seeAlsoHref} className="inline-flex min-h-11 items-center font-medium text-[var(--green)] underline-offset-4 hover:underline">
          {seeAlsoText}
        </Link>
      </p>
    </article>
  );
}

/**
 * A legal document by locale key, translated on the client so the EN/HE
 * switch flips it in place with zero requests (BIN-03). First paint still
 * comes from the server in the cookie language.
 */
export function LegalDocument({ kind, sectionKeys, seeAlsoHref, seeAlsoKind }: {
  kind: "privacy" | "terms";
  sectionKeys: readonly string[];
  seeAlsoHref: string;
  seeAlsoKind: "privacy" | "terms";
}) {
  const t = useT() as unknown as (key: string) => string;
  return (
    <LegalArticle
      title={t(`legal.${kind}.title`)}
      updated={t("legal.updated")}
      intro={t(`legal.${kind}.intro`)}
      sections={sectionKeys.map((k) => ({
        title: t(`legal.${kind}.sections.${k}.title`),
        body: t(`legal.${kind}.sections.${k}.body`),
      }))}
      seeAlsoLabel={t("legal.seeAlso")}
      seeAlsoHref={seeAlsoHref}
      seeAlsoText={t(`legal.${seeAlsoKind}.title`)}
    />
  );
}
