import type { ReactNode } from "react";
import { Closing, inline, Section } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { rich, type CopyFaq, type CopySection } from "./sections";

// The hour-by-hour schedule guide: a copyable reference day plus two more,
// estimation, buffer and interruption rules, and the weekly check. Same
// family as /what-is-time-blocking/ — same header, footer, reading column
// and section kit, no tool of its own. Its approved copy carries the
// schedules as markdown tables inside the body text, so this page renders
// body blocks (paragraphs, tables, ordered lists) as they are written.

const RULE_LINE = /^\|[-| :]+\|$/;
const OL_LINE = /^\d+\.\s/;

function Rows({ block }: { block: string }) {
  const lines = block.split("\n").filter((line) => line.trim());
  const cells = (line: string) =>
    line.replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
  const [head, ...rest] = lines;
  const heads = cells(head);
  const rows = rest.filter((line) => !RULE_LINE.test(line)).map(cells);
  return (
    <div className="ss-scroll" role="region" aria-label="Schedule table" tabIndex={0}>
      <table>
        <thead>
          <tr>{heads.map((h, i) => <th key={i}>{inline(h)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>{row.map((cell, j) => <td key={j}>{inline(cell)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One blank-line-delimited body block: a paragraph, a pipe table or an ordered list. */
function Block({ block }: { block: string }) {
  const lines = block.split("\n").filter((line) => line.trim());
  if (lines[0].trim().startsWith("|")) return <Rows block={block} />;
  if (lines.every((line) => OL_LINE.test(line.trim()))) {
    return (
      <ol>
        {lines.map((line, i) => (
          <li key={i}>{rich(line.trim().replace(OL_LINE, ""))}</li>
        ))}
      </ol>
    );
  }
  return <p>{rich(block)}</p>;
}

function Body({ text }: { text?: string }) {
  return (
    <>
      {(text ?? "")
        .split(/\n{2,}/)
        .filter((block) => block.trim())
        .map((block, i) => (
          <Block key={i} block={block} />
        ))}
    </>
  );
}

export default function TimeBlockingSchedulePage({ content, config }: { content: any; config: any }) {
  const sections = (content.sections ?? []) as CopySection[];
  const cta = content.ctas?.[0];
  return (
    <>
      <SiteHeader config={config} route={content.route} />
      <main id="main" className="tbp-reading">
        <section id="guide" aria-labelledby="guide-title" className="ss-hero ss-lines">
          <div className="ss-hero-head">
            <h1 id="guide-title">{content.h1}</h1>
          </div>
          <div className="ss-hero-intro">
            <p>{inline(content.heroText)}</p>
          </div>
        </section>
        {sections.map((section) => (
          <Section key={section.id} id={section.id} title={section.title}>
            <Body text={section.body} />
            {section.items?.length ? (
              <div className="ss-cards">
                {section.items.map((item, i) => (
                  <article key={i} className="ss-card">
                    {typeof item === "string" ? (
                      <Body text={item} />
                    ) : (
                      <>
                        <h3>{inline(item.title ?? "")}</h3>
                        <Body text={item.body ?? item.text} />
                      </>
                    )}
                  </article>
                ))}
              </div>
            ) : null}
          </Section>
        ))}
        {cta ? (
          <Closing
            id="next"
            title="Next"
            line="Take what you just read back to the planner."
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
