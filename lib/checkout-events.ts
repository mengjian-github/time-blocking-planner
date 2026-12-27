// The site's own checkout click tracking. The platform's lib/shipsite-events.ts
// and lib/shipsite-funnel.js are rewritten on every build, so the delegation
// lives here and only calls the kit's exported track(). Since the selling-funnel
// repair, checkout_started and checkout_error are written server-side only (by
// the Worker's checkout route; the events route refuses these names from a
// browser) and the funnel kit reports cta_click on every buy press, so the
// browser sends nothing here. The marks and props stay for any future
// client-side event.
import { track } from "./shipsite-events";

/** Anchors that head to the Worker's checkout route, plus marked CTA/checkout elements. */
export const CHECKOUT_SELECTOR =
  "a[href*='/api/pay/checkout'], [data-shipsite-checkout], [data-shipsite-cta]";

export type CheckoutProps = Record<string, string>;

/** Labels from the existing data-* marks: moment/offer/plan, with the plan falling back to the href's ?plan= */
export function checkoutProps(el: Element): CheckoutProps | null {
  const props: CheckoutProps = {};
  const mark = (key: string, value: string | null | undefined) => {
    const v = (value ?? "").trim();
    if (v) props[key] = v.slice(0, 120);
  };
  mark("moment", el.getAttribute("data-shipsite-moment"));
  mark("offer", el.getAttribute("data-shipsite-offer"));
  mark("plan", el.getAttribute("data-product"));
  const anchor = el.closest("a[href]") ?? (el.matches("a[href]") ? el : null);
  const href = anchor?.getAttribute("href") ?? "";
  if (!href.includes("/api/pay/checkout") && !el.hasAttribute("data-shipsite-checkout") && !el.hasAttribute("data-shipsite-cta")) {
    return Object.keys(props).length ? props : null;
  }
  try {
    const url = new URL(href, location.href);
    mark("plan", props.plan ? null : url.searchParams.get("plan"));
    props.path = url.pathname;
  } catch {
    /* keep what the marks gave */
  }
  return Object.keys(props).length ? props : null;
}

/**
 * One delegated capture listener for the document. Since the selling-funnel
 * repair, checkout_started and checkout_error are written server-side only (by
 * the Worker's checkout route; the events route refuses these names from a
 * browser), and the funnel kit already reports cta_click on every buy press —
 * so the browser sends nothing here. The listener is kept as a no-op so the
 * mounts stay live for a future client-side event without changing either
 * mount. Returns a detach function; never starts checkout itself.
 */
export function attachCheckoutTracking(doc: Document, send: (name: string, props?: Record<string, unknown>) => void = track): () => void {
  void doc; void send;
  return () => {};
}
