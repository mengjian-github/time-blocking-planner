import { Closing, Faq, Points, Section } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { rich, type CopyFaq, type CopySection } from "./sections";

// The template-anatomy guide: what each row of a one-day time block template
// holds, with a copyable example day. Same family as /what-is-time-blocking/
// and /time-blocking-method/ — same header, footer, reading column and
// section kit, no tool of its own. The approved copy renders in order, its
// markdown links live.
export default function TimeBlockTemplatePage({ content, config }: { content: any; config: any }) {
  const sections = (content.sections ?? []) as CopySection[];
  const faq = (content.faq ?? []) as CopyFaq[];
  const cta = content.ctas?.[0];
  const faqItems = faq.map((entry, i) => ({
    key: `faq-${i}`,
    question: entry.question ?? "",
    answer: entry.answer ?? "",
  }));
  return (
    <>
      <SiteHeader config={config} route={content.route} />
      <main id="main" tabIndex={-1} className="tbp-reading">
        <section id="guide" aria-labelledby="guide-title" className="ss-hero ss-lines">
          <div className="ss-hero-head">
            <h1 id="guide-title">{content.h1}</h1>
          </div>
          <div className="ss-hero-intro">
            <p>{rich(content.heroText)}</p>
          </div>
        </section>
        {sections.map((section) => (
          <Section key={section.id} id={section.id} title={section.title}>
            {(section.body ?? "")
              .split(/\n{2,}/)
              .filter((block) => block.trim())
              .map((block, i) =>
                block
                  .split("\n")
                  .every((line) => line.trim().startsWith("- ")) ? (
                  <ul key={i}>
                    {block
                      .split("\n")
                      .filter((line) => line.trim())
                      .map((line, j) => (
                        <li key={j}>{rich(line.trim().slice(2))}</li>
                      ))}
                  </ul>
                ) : (
                  <p key={i}>{rich(block)}</p>
                ),
              )}
            {section.items?.length ? (
              <Points
                items={section.items.map((item, i) => ({
                  key: `${section.id}-item-${i}`,
                  title: typeof item === "string" ? undefined : item.title,
                  text: rich(typeof item === "string" ? item : item.body ?? item.text),
                }))}
              />
            ) : null}
            {section.table ? (
              <div className="ss-scroll" role="region" aria-label={section.title} tabIndex={0}>
                <TableView table={section.table} />
              </div>
            ) : null}
          </Section>
        ))}
        <Section id="related" title="Related guides">
          <p>
            For the blank sheet to print or save as a PDF, use the{" "}
            <a href="/printable-template/">free printable template</a>, and for the whole planning
            practice behind the rows, follow the{" "}
            <a href="/time-blocking-method/">time blocking method, step by step</a>.
          </p>
        </Section>
        {faqItems.length ? (
          <Section id="faq" className="ss-wide">
            <Faq items={faqItems} />
          </Section>
        ) : null}
        {cta ? (
          <Closing
            id="next"
            title="Next"
            line="Open the planner and turn this template into today's schedule."
            action={
              <a className="ss-primary" href={cta.href}>
                {cta.label}
              </a>
            }
          />
        ) : null}
      </main>
      <SiteFooter config={config} />
    </>
  );
}

// The same table renderer sections.tsx uses, kept local so the guide's
// example-day table renders without importing the whole Sections pipeline.
function TableView({ table }: { table: unknown }) {
  const t = table as { head?: string[]; rows?: string[][] } | null;
  const rows = Array.isArray(t?.rows) ? t!.rows! : [];
  if (!rows.length) return null;
  return (
    <table>
      {t?.head ? (
        <thead>
          <tr>{t.head.map((h) => <th key={h}>{h}</th>)}</tr>
        </thead>
      ) : null}
      <tbody>
        {rows.map((row, i) => (
          <tr key={i}>{row.map((cell, j) => <td key={j}>{rich(cell)}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}
