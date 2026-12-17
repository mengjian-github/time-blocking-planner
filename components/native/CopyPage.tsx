import { contactEmail } from "@/lib/site-config";
import { Closing, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { Sections } from "./sections";

// The legal and reference pages: one honest article on the content column,
// the page's own link forward at the end, nothing between it and the tool.
export default function CopyPage({ content, config }: { content: any; config: any }) {
  const cta = content.ctas?.[0];
  return (
    <>
      <SiteHeader config={config} route={content.route} />
      <main id="main" className="tbp-copy">
        <section className="ss-hero ss-lines" aria-labelledby="page-title">
          <div className="ss-hero-head">
            <h1 id="page-title">{content.h1}</h1>
          </div>
          <div className="ss-hero-intro">
            <p>{inline(content.heroText)}</p>
          </div>
        </section>
        <Sections sections={content.sections} faq={content.faq} faqSectionId="faq" />
        <p>Questions? Email <a href={`mailto:${contactEmail}`} style={{ overflowWrap: "anywhere" }}>{contactEmail}</a></p>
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
