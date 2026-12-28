// The approved long copy renders in the order its JSON gives it: one section
// at a time, its body, steps or items, its table, and (where the draft puts
// the questions) the page's FAQ inside its own section.
import { Fragment, type ReactNode } from "react";
import { Section, Points, Faq, inline } from "@/components/Layout";

export type CopyStep = { title?: string; body?: string; text?: string };
export type CopySection = {
  id: string;
  title?: string;
  body?: string;
  steps?: CopyStep[];
  items?: Array<CopyStep | string>;
  paragraphs?: string[];
  table?: unknown;
};
export type CopyFaq = { question?: string; answer?: string };

/** Control names in the approved copy are written **like this**; they render as semantic <strong>, links stay inline in the same sentence. */
export function rich(node: string | undefined): ReactNode {
  if (!node) return node;
  const parts: ReactNode[] = [];
  let last = 0;
  // Bold control names **like this**, and the template's fill-in blanks
  // ____ , which render as drawn lines to write on — never raw markdown or
  // bare underscores.
  for (const match of node.matchAll(/\*\*([^*]+)\*\*|_{2,}/g)) {
    if (match.index > last) parts.push(inline(node.slice(last, match.index)));
    if (match[0].startsWith("**")) {
      parts.push(<strong key={match.index}>{inline(match[1])}</strong>);
    } else {
      parts.push(
        <span
          key={`blank-${match.index}`}
          className="ss-blank"
          style={{ width: `${Math.min(match[0].length * 0.45, 12)}em` }}
        />,
      );
    }
    last = match.index + match[0].length;
  }
  if (last < node.length) parts.push(inline(node.slice(last)));
  return parts;
}

function TableView({ table }: { table: unknown }) {
  if (Array.isArray(table)) {
    const rows = table as Array<Record<string, unknown>>;
    const heads = Object.keys(rows[0] ?? {});
    return (
      <table>
        <thead>
          <tr>{heads.map((h) => <th key={h}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>{heads.map((h) => <td key={h}>{inline(String(row[h] ?? ""))}</td>)}</tr>
          ))}
        </tbody>
      </table>
    );
  }
  const rows = (table as { rows?: unknown } | null)?.rows;
  if (Array.isArray(rows) && rows.some((row) => typeof row === "object" && row !== null && "cells" in row)) {
    const cols = (table as { columns?: string[] }).columns ?? [];
    return (
      <table>
        {cols.length ? (
          <thead>
            <tr>{cols.map((h) => <th key={h}>{h}</th>)}</tr>
          </thead>
        ) : null}
        <tbody>
          {rows.map((row, i) => {
            const cells = (row as { cells?: string[] }).cells ?? [];
            return <tr key={i}>{cells.map((cell, j) => <td key={j}>{inline(cell)}</td>)}</tr>;
          })}
        </tbody>
      </table>
    );
  }
  const t = table as { head?: string[]; rows?: string[][] } | null;
  if (!t || !t.rows) return null;
  return (
    <table>
      {t.head ? (
        <thead>
          <tr>{t.head.map((h) => <th key={h}>{h}</th>)}</tr>
        </thead>
      ) : null}
      <tbody>
        {t.rows.map((row, i) => (
          <tr key={i}>{row.map((cell, j) => <td key={j}>{inline(cell)}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}

export function Sections({
  showOpenGaps,
  sections,
  faq,
  faqSectionId,
  sectionVisuals,
  sectionAsides,
}: {
  showOpenGaps?: boolean;
  sections: readonly CopySection[];
  sectionVisuals?: Record<string, ReactNode>;
  sectionAsides?: Record<string, ReactNode>;
  faq?: readonly CopyFaq[];
  faqSectionId?: string;
}) {
  const faqInsideSection = Boolean(faq && sections.some((section) => section.id === faqSectionId));
  const faqItems = faq?.map((entry, i) => ({
    key: `faq-${i}`,
    question: entry.question ?? "",
    answer: entry.answer ?? "",
  }));
  return (
    <>
      {sections.map((section) => (
        <Section key={section.id} id={section.id} title={section.title} aside={sectionAsides?.[section.id]} className={faq && faqSectionId === section.id ? "ss-wide" : undefined}>
          {section.body ? <p>{rich(section.body)}</p> : null}
          {showOpenGaps && section.id === "how-it-works" ? (
            <img src="/images/open-gaps.png" width={560} height={100} loading="lazy" alt="Abstract time blocks separated by fixed gaps, with one block waiting below the strip." />
          ) : null}
          {section.steps?.length ? (
            <Points
              ordered
              items={section.steps.map((step, i) => ({
                key: `${section.id}-step-${i}`,
                title: step.title,
                text: rich(step.body ?? step.text),
              }))}
            />
          ) : null}
          {section.items?.length ? (
            <div className={section.items.length >= 4 ? "ss-points-cols" : undefined}>
              <Points
                items={section.items.map((item, i) => ({
                  key: `${section.id}-item-${i}`,
                  title: typeof item === "string" ? undefined : item.title,
                  text: rich(typeof item === "string" ? item : item.body ?? item.text),
                }))}
              />
            </div>
          ) : null}
          {section.paragraphs?.length
            ? section.paragraphs.map((p, i) => <p key={`${section.id}-p-${i}`}>{rich(p)}</p>)
            : null}
          {sectionVisuals?.[section.id] ?? null}
          {section.table ? (
            <div className="ss-scroll" role="region" aria-label={section.title} tabIndex={0}>
              <TableView table={section.table} />
            </div>
          ) : null}
          {faq && faqSectionId === section.id ? <Faq items={faqItems ?? []} /> : null}
        </Section>
      ))}
      {faq && !faqInsideSection ? (
        <Section id={faqSectionId ?? "faq"} className="ss-wide">
          <Faq items={faqItems ?? []} />
        </Section>
      ) : null}
    </>
  );
}

export const fragments = Fragment;
