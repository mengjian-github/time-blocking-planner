import { Closing, Faq, inline, Points, Section } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { rich, type CopyFaq, type CopySection } from "./sections";

// The weekly workflow guide: the same family as /what-is-time-blocking/ —
// same header, footer, reading column and section kit — no tool of its own.
// It hands the reader to the daily planner and the printable template.
export default function WeeklyTimeBlockingPage({ content, config }: { content: any; config: any }) {
  const sections = (content.sections ?? []) as CopySection[];
  const faq = (content.faq ?? []) as CopyFaq[];
  const ctas = (content.ctas ?? []) as Array<{ label: string; href: string; primary?: boolean }>;
  const cta = ctas[0];
  const secondary = ctas[1];
  const faqItems = faq.map((entry, i) => ({
    key: `faq-${i}`,
    question: entry.question ?? "",
    answer: entry.answer ?? "",
  }));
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
        {faqItems.length ? (
          <Section id="faq" className="ss-wide">
            <Faq items={faqItems} />
          </Section>
        ) : null}
        {cta ? (
          <Closing
            id="next"
            title="Next"
            line={
              <>
                Take the week's decisions back to the planner, one day at a
                time.
                {secondary ? (
                  <>
                    {" "}
                    Or start from paper:{" "}
                    <a href={secondary.href}>{secondary.label}</a>.
                  </>
                ) : null}
              </>
            }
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
