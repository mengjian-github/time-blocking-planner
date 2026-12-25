// The site's own checkout click tracking. The platform's lib/shipsite-events.ts
// is rewritten on every build, so the delegation lives here and only calls the
// kit's exported track(). No pricing copy, no new controls: on this free-first
// launch there are no checkout links yet; the listener is real but idle, and
// fires the moment the owner's checkout entry points exist.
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
 * One delegated capture listener for the document: reports checkout_started on
 * any click that would open /api/pay/checkout, and checkout_error if the page
 * is still here after a short wait (the checkout never opened). Returns a
 * detach function; never starts checkout itself.
 */
export function attachCheckoutTracking(doc: Document, send: (name: string, props?: Record<string, unknown>) => void = track): () => void {
  const view = doc.defaultView;
  let pending: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    if (pending !== undefined) {
      clearTimeout(pending);
      pending = undefined;
    }
  };
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const el = target.closest(CHECKOUT_SELECTOR);
    if (!el || el.closest("[disabled], [aria-disabled='true']")) return;
    const props = checkoutProps(el);
    if (!props) return;
    send("checkout_started", props);
    clear();
    pending = setTimeout(() => {
      pending = undefined;
      send("checkout_error", props);
    }, 8000);
  };
  const onLeave = () => clear();
  doc.addEventListener("click", onClick, true);
  view?.addEventListener("pagehide", onLeave);
  return () => {
    doc.removeEventListener("click", onClick, true);
    view?.removeEventListener("pagehide", onLeave);
    clear();
  };
}
