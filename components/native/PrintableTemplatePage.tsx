import { Closing, Section, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { Sections, rich } from "./sections";

// The printable-template page: a guide about what comes off the planner — the
// blank sheet and the filled-in plan, both printed or saved as PDF from the
// tool's own print actions. The tool itself lives on the home page; this page
// teaches the task and hands the reader over with a link.
export default function PrintableTemplatePage({ content, config }: { content: any; config: any }) {
  const sections = content.sections as Array<{ id: string; title?: string; body?: string }>;
  const last = sections[sections.length - 1];
  const cta = content.ctas?.[0];
  return (
    <>
      <SiteHeader config={config} route={content.route} />
      <main id="main" tabIndex={-1} className="tbp-reading">
        <section id="template" aria-labelledby="template-title" className="ss-hero ss-lines">
          <div className="ss-hero-head">
            <h1 id="template-title">{content.h1}</h1>
          </div>
          <div className="ss-hero-intro">
            <p>{inline(content.heroText)}</p>
            <p>
              <a className="ss-primary" href="/#plan">{cta?.label ?? "Open the planner"}</a>
            </p>
          </div>
        </section>
        <Sections sections={sections.slice(0, -1)} faq={content.faq} faqSectionId="faq" />
        <Section id="related" title="Related guides">
          <p>
            Prefer the planner to fit the day for you? Follow{" "}
            <a href="/time-block-planner/">
              how to plan your day with a time block planner
            </a>
            . For the row-by-row anatomy of a one-day template, read the{" "}
            <a href="/time-block-template/">time block template guide</a>.
          </p>
        </Section>
        <Closing
          id="print"
          title={last?.title}
          line={rich(last?.body)}
          action={
            <a className="ss-primary" href="/#plan">
              {cta?.label ?? "Print your day"}
            </a>
          }
        />
      </main>
      <SiteFooter config={config} />
    </>
  );
}
