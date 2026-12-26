"use client";

import { useEffect } from "react";
import { attachCheckoutTracking } from "@/lib/checkout-events";

/**
 * Mounts the site's checkout click tracking once per page: reports
 * checkout_started on a click that would open the Worker's checkout, and
 * checkout_error when the checkout never opens. Renders nothing; idle while
 * the free-first launch has no checkout entry points, live the moment the
 * owner's buy buttons exist (lib/checkout-events.ts holds the delegation).
 */
export function CheckoutEvents() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const w = window as unknown as { __shipsiteCheckoutTracking?: boolean };
    if (w.__shipsiteCheckoutTracking) return;
    w.__shipsiteCheckoutTracking = true;
    const detach = attachCheckoutTracking(document);
    return () => {
      w.__shipsiteCheckoutTracking = false;
      detach();
    };
  }, []);
  return null;
}
