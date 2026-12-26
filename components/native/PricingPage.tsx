import { Closing, Section, Plans, PlanCard, Faq, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";

// Pricing: the plans side by side, the comparison table the copy carries,
// the billing questions, and one way back to the free planner. The site's
// launch config keeps public sales off (publicSalesAllowed false), so no
// card carries a checkout control — the page states the prices the contract
// charges and shows the free planner as the one action.
type Item = { title: string; body: string };

function splitTitle(title: string): { name: string; price: string; period?: string } {
  const dash = title.indexOf("—");
  if (dash < 0) return { name: title, price: title };
  const name = title.slice(0, dash).trim();
  const rest = title.slice(dash + 1).trim();
  const m = rest.match(/^([^a-z]+)(a month|a year)$/i);
  if (m) return { name, price: m[1].trim(), period: m[2].toLowerCase() };
  return { name, price: rest };
}

// The checkout tier id for a plan: the ids the Worker's checkout (and the
// payment platform's products, tagged shipsite_tier_id) use. The yearly cards
// share their tier's name with "(yearly)" appended, so the id comes from the
// base name plus the card's billing period.
function tierIdFor(name: string, billing?: "month" | "year"): string | null {
  const base = name.replace(/\s*\((yearly|monthly)\)\s*$/i, "").trim();
  if (base === "Sync") return billing === "year" ? "sync-annual" : "sync";
  if (base === "Sync Plus") return billing === "year" ? "sync-plus-annual" : "sync-plus";
  return null;
}

function planFrom(item: Item, featured: boolean, billing?: "month" | "year") {
  const { name, price, period } = splitTitle(item.title);
  const sentences = item.body.split(/(?<=\.)\s+/).filter(Boolean);
  const tierId = tierIdFor(name, billing);
  return (
    <PlanCard
      key={item.title}
      name={name}
      price={price}
      period={period}
      featured={featured}
      billing={billing}
      features={sentences.slice(0, 3)}
      action={tierId
        ? <a className="ss-cta ss-plan-cta" href={`/api/pay/checkout?plan=${tierId}`} data-shipsite-checkout="true" data-product={tierId}>Get {name}</a>
        : <span className="plan-status">Included</span>}
    />
  );
}

export default function PricingPage({ content, config }: { content: any; config: any }) {
  const planItems: Item[] =
    (content.sections.find((s: any) => s.id === "plans")?.items as Item[] | undefined) ?? [];
  const free = planItems.find((i) => i.title.startsWith("Free"));
  const sync = planItems.find((i) => i.title.startsWith("Sync —"));
  const syncYear = planItems.find((i) => i.title.startsWith("Sync (yearly)"));
  const plus = planItems.find((i) => i.title.startsWith("Sync Plus —"));
  const plusYear = planItems.find((i) => i.title.startsWith("Sync Plus (yearly)"));
  const comparison = content.sections.find((s: any) => s.id === "comparison");
  const updated = content.dateModified ?? comparison?.table?.rows
    ?.map((row: { observedAt?: string }) => row.observedAt).filter(Boolean).sort().pop();
  const trust = content.sections.find((s: any) => s.id === "trust");
  const faqSection = content.sections.find((s: any) => s.id === "faq");
  const cta = content.ctas?.[0];
  const table = comparison?.table as
    | { caption?: string; columns: string[]; rows: { cells: string[] }[]; lastCheckedAt?: string }
    | undefined;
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
            {updated && (
              <p className="ss-smallprint">Last updated <time dateTime={updated}>
                {new Date(updated).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}
              </time></p>
            )}
          </div>
        </section>
        <Section id="plans" title={undefined as unknown as string} className="ss-wide">
          <Plans
            periods={{ month: "Monthly", year: "Yearly", label: "Billing period" }}
            defaultPeriod="month"
          >
            {free ? (
              <PlanCard
                name="Free"
                price="$0"
                features={(free.body ?? "").split(/(?<=\.)\s+/).slice(0, 3)}
                action={
                  <a className="ss-primary" href={cta?.href ?? "/"}>
                    {cta?.label ?? "Use the free planner"}
                  </a>
                }
              />
            ) : null}
            {sync ? planFrom(sync, true, "month") : null}
            {syncYear ? planFrom(syncYear, true, "year") : null}
            {plus ? planFrom(plus, false, "month") : null}
            {plusYear ? planFrom(plusYear, false, "year") : null}
          </Plans>
        </Section>
        {comparison ? (
          <Section id={comparison.id} title={comparison.title} lead={comparison.body}>
            {table ? (
              <>
                <div className="ss-scroll">
                  <table>
                    <caption>{table.caption}</caption>
                    <thead>
                      <tr>{table.columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr>
                    </thead>
                    <tbody>
                      {table.rows.map((row, i) => (
                        <tr key={i}>
                          {row.cells.map((cell, j) =>
                            j === 0 ? <th key={j} scope="row">{inline(cell)}</th> : <td key={j} data-column={table.columns[j]}>{inline(cell)}</td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {table.lastCheckedAt ? (
                  <p className="ss-smallprint">
                    Limits checked <time dateTime={table.lastCheckedAt}>{table.lastCheckedAt}</time>.
                  </p>
                ) : null}
              </>
            ) : null}
          </Section>
        ) : null}
        {trust ? (
          <Section id={trust.id} title={trust.title} className="ss-wide">
            <p>{inline(trust.body)}</p>
          </Section>
        ) : null}
        {faqSection && content.faq?.length ? (
          <Section id={faqSection.id} title={faqSection.title} className="ss-wide">
            <Faq
              items={content.faq.map((entry: any, i: number) => ({
                key: `faq-${i}`,
                question: entry.question,
                answer: entry.answer,
              }))}
            />
          </Section>
        ) : null}
        {cta ? (
          <Closing
            id="next"
            title="Start with the free planner"
            line="Everything on this page builds on the planner you can already use."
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
