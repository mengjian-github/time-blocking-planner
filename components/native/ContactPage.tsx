import { contactEmail } from "@/lib/site-config";
import { Section, Closing, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { Sections } from "./sections";
import ContactForm from "./ContactForm";

// The contact page: the form where the eye lands, what to send beside it,
// and the honest limits of a one-owner site below.
export default function ContactPage({ content, config }: { content: any; config: any }) {
  const cta = content.ctas?.[0];
  return (
    <>
      <SiteHeader config={config} route={content.route} />
      <main id="main">
        <section className="ss-hero ss-lines" aria-labelledby="page-title">
          <div className="ss-hero-head">
            <h1 id="page-title">{content.h1}</h1>
          </div>
          <div className="ss-hero-intro">
            <p>{inline(content.heroText)}</p>
          </div>
        </section>
        <Section id="write" title="Write to the owner">
          <ContactForm />
          <p>Or email <a href={`mailto:${contactEmail}`} style={{ overflowWrap: "anywhere" }}>{contactEmail}</a></p>
        </Section>
        <Sections
          sections={(content.sections as Array<{ id: string }>).filter((s) => s.id !== "write")}
          faq={content.faq}
          faqSectionId="faq"
        />
        {cta ? (
          <Closing
            id="next"
            title="Next"
            line="Back to planning your day."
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
