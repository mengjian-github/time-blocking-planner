import { HeroTool, ToolFrame, Closing } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import { Sections } from "./sections";
import type { ReactNode } from "react";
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
  // Code-drawn visuals for the long reading stretch: each screen below the
  // tool gets something that shows what the text says, keeping its facts.
  // Prose-heavy sections take their figure beside the copy (Section's
  // aside), so no screen keeps an empty half.
  const asides: Record<string, ReactNode> = {
    "try-your-tasks": (
      <figure className="ss-diagram" aria-label="Example adjustment on the planner: moving the budget review later leaves lunch in place">
        <div className="ss-diagram-row">
          <span className="ss-diagram-tile ss-diagram-grow">Your tasks</span>
          <span className="ss-diagram-arrow" aria-hidden="true">→</span>
          <span className="ss-diagram-tile ss-diagram-block">
            Budget review
            <em>Start → 14:00, ends 15:00</em>
          </span>
          <span className="ss-diagram-arrow" aria-hidden="true">→</span>
          <span className="ss-diagram-tile ss-diagram-fixed">Lunch stays put</span>
        </div>
        <figcaption>Change the budget review&rsquo;s Start to 14:00, press Enter, and the rest of the day reflows around it.</figcaption>
      </figure>
    ),
    "time-blocking-online": (
      <figure className="ss-diagram" aria-label="Where your plan lives: in your browser's local storage, with no server and no account">
        <div className="ss-diagram-row">
          <span className="ss-diagram-tile">Your browser</span>
          <span className="ss-diagram-arrow" aria-hidden="true">→ saves to</span>
          <span className="ss-diagram-tile ss-diagram-block">Local storage on your device</span>
          <span className="ss-diagram-tile ss-diagram-no">No server · no account</span>
        </div>
        <figcaption>Close the tab and the plan is still on your machine the next time you open this page.</figcaption>
      </figure>
    ),
    "free-versus-paid": (
      <figure className="ss-diagram" aria-label="What the free planner and the paid sync include, side by side">
        <div className="ss-diagram-row">
          <span className="ss-diagram-tile ss-diagram-grow">
            Free planner
            <em>Save your day plans · offline · no account</em>
          </span>
          <span className="ss-diagram-tile ss-diagram-block">
            Sync add-on
            <em>Google Calendar sync · saved week · priority help</em>
          </span>
        </div>
        <figcaption>Everything you need to plan one day is free; sync across devices and saved weeks sit behind the paid add-on.</figcaption>
      </figure>
    ),
    "your-data": (
      <figure className="ss-diagram" aria-label="Your plan never leaves the device: browser storage only, cleared with one button">
        <div className="ss-diagram-row">
          <span className="ss-diagram-tile">Type a task</span>
          <span className="ss-diagram-arrow" aria-hidden="true">→</span>
          <span className="ss-diagram-tile ss-diagram-block">Saved on this device only</span>
          <span className="ss-diagram-tile ss-diagram-no">Nothing uploaded</span>
        </div>
        <figcaption>Clear the page&rsquo;s storage from your browser settings and the plan is gone for good — nothing was ever sent anywhere.</figcaption>
      </figure>
    ),
  };
  // Inline anchors for the sections whose copy runs long between figures:
  // a code-drawn picture of what the planner does, at the point the text says it.
  const visuals: Record<string, ReactNode> = {
    "tool-support": (
      <figure className="ss-diagram" aria-label="One day in the planner: a fixed meeting first, then estimated tasks fitted into the remaining hours, one per block">
        <div className="ss-diagram-row">
          <span className="ss-diagram-tile ss-diagram-fixed">
            Fixed 13:00–14:00
            <em>Team stand-up, stays put</em>
          </span>
          <span className="ss-diagram-arrow" aria-hidden="true">→</span>
          <span className="ss-diagram-tile ss-diagram-grow">
            Draft proposal 90&nbsp;min
            <em>High priority, fits first</em>
          </span>
          <span className="ss-diagram-tile ss-diagram-grow">
            Inbox sweep 45&nbsp;min
            <em>Medium, fitted after</em>
          </span>
        </div>
        <div className="ss-diagram-row">
          <span className="ss-diagram-tile ss-diagram-no">
            Overflow stays visible
            <em>Anything that cannot fit is never silently dropped</em>
          </span>
          <span className="ss-diagram-tile">
            Drag or keyboard edits
            <em>Times reflow, fixed blocks keep their hour</em>
          </span>
        </div>
        <figcaption>The fixed block anchors the day; estimated tasks fill the gaps in priority order and everything that does not fit stays on the list.</figcaption>
      </figure>
    ),
  };
  return (
    <>
      <SiteHeader config={config} route={content.route} />
      <main id="main" tabIndex={-1} className="tbp-reading">
        <HeroTool title={content.h1} intro={content.heroText}>
          <ToolFrame id="plan" label={t.timelineLabel} state="idle">
            <DayPlanner ui={t} />
          </ToolFrame>
        </HeroTool>
        {updatedLabel ? (
          <p className="ss-updated">Last updated {updatedLabel}</p>
        ) : null}
        <Sections showOpenGaps sectionVisuals={visuals} sectionAsides={asides} sections={sections.slice(0, -1)} faq={content.faq} faqSectionId="questions" />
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
