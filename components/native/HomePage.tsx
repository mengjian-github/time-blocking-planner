import { HeroTool, ToolFrame, Closing } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import { Sections } from "./sections";
import DayPlanner from "./DayPlanner";

// The planner's home: the tool first, whole and working on the first screen,
// the short answer under it, the sections the draft gives in their order,
// and the page's one closing action back to the tool.
export default function HomePage({ content, config }: { content: any; config: any }) {
  const t = uiStringsFor((config as { language?: string }).language ?? "en");
  const sections = content.sections as Array<{ id: string; title?: string; body?: string }>;
  const last = sections[sections.length - 1];
  const updated = (content as { dateModified?: string }).dateModified;
  const updatedLabel = updated
    ? new Date(`${updated}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    : null;
  const cta = content.ctas?.[0];
  return (
    <>
      <SiteHeader config={config} route={content.route} />
      <main id="main" className="tbp-reading">
        <HeroTool title={content.h1} intro={content.heroText}>
          <ToolFrame id="plan" label={t.timelineLabel} state="idle">
            <DayPlanner ui={t} />
          </ToolFrame>
        </HeroTool>
        {updatedLabel ? (
          <p className="ss-updated">Last updated {updatedLabel}</p>
        ) : null}
        <Sections showOpenGaps sections={sections.slice(0, -1)} faq={content.faq} faqSectionId="questions" />
        <Closing
          id="start"
          title={last?.title}
          line={last?.body}
          action={
            <a className="ss-primary" href="#plan">
              {cta?.label ?? t.addTask}
            </a>
          }
        />
      </main>
      <SiteFooter config={config} />
    </>
  );
}
