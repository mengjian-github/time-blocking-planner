import { Closing, Faq, inline, Points, Section } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { rich, type CopyFaq, type CopySection } from "./sections";

// The page's own last-modified date, shown where the visitor reads it.
function UpdatedLine({ date }: { date?: string }) {
  const label = date
    ? new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    : null;
  return label ? <p className="ss-updated">Last updated {label}</p> : null;
}

// The definitional guide: what time blocking is, read beside the planner's own
// worked example. Same family as /printable-template/ — same header, footer,
// reading column and section kit — no tool of its own.
export default function WhatIsTimeBlockingPage({ content, config }: { content: any; config: any }) {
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
            <p>{inline(content.heroText)}</p>
          </div>
        </section>
        <UpdatedLine date={content.dateModified} />
        {sections.map((section) => (
          <Section key={section.id} id={section.id} title={section.title}>
            {(section.body ?? "")
              .split(/\n{2,}/)
              .filter((paragraph) => paragraph.trim())
              .map((paragraph, i) => (
                <p key={i}>{rich(paragraph)}</p>
              ))}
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
            Want the procedure in full? Read{" "}
            <a href="/time-blocking-method/">
              the time blocking method, step by step
            </a>{" "}
            — the five moves plus a worked example day — or see how to run it in{" "}
            <a href="/google-calendar-time-blocking/">Google Calendar</a>.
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
