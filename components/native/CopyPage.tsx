import { Closing, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { Sections } from "./sections";

// The legal and reference pages: one honest article on the content column,
// the page's own link forward at the end, nothing between it and the tool.
export default function CopyPage({ route, content, config }: { route: { path: string; lastModified?: string }; content: any; config: any }) {
  const cta = content.ctas?.[0];
  const updated = route.path === "/terms/" ? route.lastModified : undefined;
  return (
    <>
      <SiteHeader config={config} route={content.route} />
      <main id="main" tabIndex={-1} className={["/privacy/", "/cookies/"].includes(route.path) ? "tbp-copy tbp-reading" : "tbp-copy"}>
        <section className="ss-hero ss-lines" aria-labelledby="page-title">
          <div className="ss-hero-head">
            <h1 id="page-title">{content.h1}</h1>
          </div>
          <div className="ss-hero-intro">
            <p>{inline(content.heroText)}</p>
            {updated && (
              <p className="ss-updated">Last updated: <time dateTime={updated}>
                {new Date(updated).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}
              </time></p>
            )}
          </div>
        </section>
        <Sections sections={content.sections} faq={content.faq} faqSectionId="faq" />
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
