import { Closing, Faq, Points, Section } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { rich, type CopyFaq, type CopySection } from "./sections";

// The page's own last-modified date, shown where the visitor reads it.
function UpdatedLine({ date }: { date?: string }) {
  const label = date
    ? new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    : null;
  return label ? <p className="ss-updated">Last updated {label}</p> : null;
}

// The how-to guide for planning a day on the planner: read beside the homepage
// tool it walks through. Same family as /what-is-time-blocking/ and
// /time-blocking-method/ — same header, footer, reading column and section
// kit, no tool of its own.
export default function TimeBlockPlannerPage({ content, config }: { content: any; config: any }) {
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
            {cta ? (
              <p>
                <a className="ss-primary" href={cta.href}>
                  {cta.label}
                </a>
              </p>
            ) : null}
          </div>
        </section>
        <UpdatedLine date={content.dateModified} />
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
          </Section>
        ))}
        <Section id="related" title="Related guides">
          <p>
            For the week-level loop on top of these day plans — carrying over what did not fit and
            reviewing planned against actual — follow the{" "}
            <a href="/time-block-planning/">weekly time block planning workflow</a>.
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
            line="Plan today with the same five tasks and two fixed blocks."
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
