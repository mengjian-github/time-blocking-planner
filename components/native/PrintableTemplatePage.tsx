import { HeroTool, ToolFrame, Closing } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import { Sections } from "./sections";
import DayPlanner from "./DayPlanner";

// The printable-template page: the same planner, here for what comes off it —
// the blank sheet and the filled-in plan, both printed or saved as PDF from
// the tool's own print actions. Sections follow the draft's order.
export default function PrintableTemplatePage({ content, config }: { content: any; config: any }) {
  const t = uiStringsFor((config as { language?: string }).language ?? "en");
  const sections = content.sections as Array<{ id: string; title?: string; body?: string }>;
  const last = sections[sections.length - 1];
  const cta = content.ctas?.[0];
  return (
    <>
      <SiteHeader config={config} route={content.route} />
      <main id="main">
        <HeroTool title={content.h1} intro={content.heroText}>
          <ToolFrame id="plan" label={t.timelineLabel} state="idle">
            <DayPlanner ui={t} />
          </ToolFrame>
        </HeroTool>
        <Sections sections={sections.slice(0, -1)} faq={content.faq} faqSectionId="faq" />
        <Closing
          id="print"
          title={last?.title}
          line={last?.body}
          action={
            <a className="ss-primary" href="#plan">
              {cta?.label ?? "Print your day"}
            </a>
          }
        />
      </main>
      <SiteFooter config={config} />
    </>
  );
}
